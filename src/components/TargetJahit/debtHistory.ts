import { monthKey } from '../../lib/monthYear.ts';
import type { EnrichedTargetRow } from '../../lib/targetCompute';
import type { SettlementMonth } from '../../services/staffSettlement';

// Filter only the merged Utang Staff cards, never shared settlement or salary data.
export function visibleDebtCards<T extends { nama: string }>(rows: readonly T[]): T[] {
  return rows.filter(row => row.nama.trim() !== 'Ince');
}

type Target = Pick<EnrichedTargetRow, 'bulan_tahun' | 'leaveAdjustment' | 'salaryAmount' | 'realisasiCostPosisi' | 'realisasiMonthly'>;
type Month = Pick<SettlementMonth, 'month' | 'salary' | 'salaryMissing' | 'actual' | 'cost'>;

function amounts(salary: number | null, earnings: number | null, pcs: number | null) {
  return { salary, earnings, pcs, difference: salary == null || earnings == null ? null : earnings - salary };
}

// Selisih produksi bukan sisa utang. Potongan benefit dan pembayaran tetap milik RPC.
export function debtHistory(settlements: Month[], targets: Target[], throughMonth?: string) {
  const byMonth = new Map<string, ReturnType<typeof amounts>>();
  for (const row of settlements) {
    byMonth.set(monthKey(row.month) || row.month, amounts(row.salaryMissing ? null : row.salary, row.cost, row.actual));
  }
  // allEnriched sudah memakai guard overlay untuk cost dan pcs. Jangan hitung dua kali.
  for (const row of targets) {
    const key = monthKey(row.bulan_tahun) || row.bulan_tahun;
    const rpc = byMonth.get(key);
    const earnings = rpc?.earnings === null && !row.realisasiCostPosisi ? null : row.realisasiCostPosisi;
    const values = amounts(rpc?.salary ?? row.salaryAmount, earnings, row.realisasiMonthly);
    // Only the report supplies a cutoff. Keep the debt view and gross salary intact.
    if (throughMonth && row.leaveAdjustment && row.salaryAmount != null && earnings != null) {
      values.difference = earnings - (row.salaryAmount - row.leaveAdjustment.deduction);
    }
    byMonth.set(key, values);
  }
  const months = Array.from(byMonth, ([month, values]) => ({ month, ...values }))
    .filter(({ month }) => !throughMonth || month <= throughMonth)
    .sort((a, b) => a.month.localeCompare(b.month));
  // Compare the same months on both sides; never turn an unknown salary into zero.
  const complete = months.filter(m => m.salary != null && m.earnings != null);
  function sum(key: 'salary' | 'earnings' | 'pcs') {
    if (!complete.length) return null;
    let total = 0;
    for (const row of complete) {
      const value = row[key];
      if (value == null) return null;
      total += value;
    }
    return total;
  }
  const total = amounts(sum('salary'), sum('earnings'), sum('pcs'));
  if (throughMonth && complete.length) total.difference = complete.reduce((n, row) => n + (row.difference ?? 0), 0);
  return { months, total };
}