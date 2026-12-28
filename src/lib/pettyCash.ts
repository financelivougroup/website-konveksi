import type { CashOverview, CashTopup, TopupStatus } from '../services/pettyCash.ts';
import { formatMonthYearFromYm } from './monthYear.ts';

export type { TopupStatus };
export const topupColumns = ['SUBMITTED', 'APPROVED', 'PAID', 'RECEIVED', 'VALIDATED'] as const;
export const topupStages = {
  SUBMITTED: { label: 'Review Approval', next: 'APPROVED', proof: null },
  APPROVED: { label: 'Awaiting Payment', next: 'PAID', proof: 'payment' },
  PAID: { label: 'Receive Confirmation', next: 'RECEIVED', proof: 'receipt' },
  RECEIVED: { label: 'Data Verification', next: 'VALIDATED', proof: null },
  VALIDATED: { label: 'Selesai', next: null, proof: null },
  REJECTED: { label: 'Ditolak', next: null, proof: null },
} as const satisfies Record<TopupStatus, { label: string; next: TopupStatus | null; proof: 'payment' | 'receipt' | null }>;

type Request = Pick<CashTopup, 'status' | 'submittedById'>;
type Viewer = { id: string; role: string };
export function canAdvanceTopup(row: Request, viewer: Viewer) {
  switch (row.status) {
    case 'SUBMITTED': case 'APPROVED': return viewer.role === 'owner';
    case 'PAID': return viewer.role === 'finance' || (viewer.role === 'owner' && viewer.id === row.submittedById);
    case 'RECEIVED': return viewer.role === 'finance';
    default: return false;
  }
}
export function canRejectTopup(row: Request, viewer: Viewer) {
  return (row.status === 'PAID' && viewer.role === 'owner') || canAdvanceTopup(row, viewer);
}

export function currentPeriod(now = new Date()) {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }).slice(0, 7);
}
function previous(period: string) {
  const [year, month] = period.split('-').map(Number);
  return month === 1 ? `${String(year - 1).padStart(4, '0')}-12` : `${period.slice(0, 4)}-${String(month - 1).padStart(2, '0')}`;
}

export function monthRows(data: Pick<CashOverview, 'balances' | 'topups' | 'spend'>, accountId: string, current = currentPeriod()) {
  const belongs = (row: { accountId: string }) => row.accountId === accountId;
  const balances = new Map(data.balances.filter(belongs).map(row => [row.period, row]));
  const spend = new Map(data.spend.filter(belongs).map(row => [row.period, row]));
  const paid = new Map<string, number>();
  for (const row of data.topups) {
    if (belongs(row) && ['PAID', 'RECEIVED', 'VALIDATED'].includes(row.status)) {
      paid.set(row.period, (paid.get(row.period) ?? 0) + row.amount);
    }
  }
  const periods = new Set([current, ...balances.keys(), ...spend.keys(), ...paid.keys()]);
  const sorted = [...periods].sort();
  // Isi jeda hingga sepuluh tahun, tanpa membuang data asli yang lebih lama.
  let cursor = sorted[sorted.length - 1];
  for (let i = 0; i < 120 && cursor > sorted[0]; i++) {
    cursor = previous(cursor);
    periods.add(cursor);
  }
  return [...periods].sort().reverse().map(period => {
    const balance = balances.get(period) ?? null;
    const opening = balances.get(previous(period))?.endingBalance ?? null;
    const topup = paid.get(period) ?? 0;
    const spent = spend.get(period)?.total ?? 0;
    const count = spend.get(period)?.count ?? 0;
    const expected = opening === null ? null : Math.round((opening + topup - spent) * 100) / 100;
    const recorded = balance?.endingBalance ?? null;
    const difference = recorded === null || expected === null ? null : Math.round((recorded - expected) * 100) / 100;
    return { period, label: formatMonthYearFromYm(period), balance, opening, topup, spent, count, expected, recorded, difference };
  });
}
export type MonthRow = ReturnType<typeof monthRows>[number];
export function walletBalance(rows: MonthRow[]) {
  const latest = rows.find(row => row.recorded !== null || row.topup || row.count || row.spent);
  return latest?.recorded ?? latest?.expected ?? null;
}
