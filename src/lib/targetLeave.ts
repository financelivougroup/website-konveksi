import { getNationalHolidaysInMonth } from '../data/nationalHolidays.ts';
import { monthKey } from './monthYear.ts';
import { isPenjahitPosisi } from './staffSettlement.ts';
import type { EnrichedTargetRow } from './targetCompute';
import type { SalaryRow } from '../services/expenseEntries';
import type { RegisterPenjahitRow } from '../services/registerPenjahit';

export type TargetLeaveDay = { staff_id: number; date: string; days: 0.5 | 1 };
export type LeaveAdjustment = {
  staffId: number;
  dates: ReadonlyMap<string, number>;
  days: number;
  deduction: number;
  baseBenefit: number;
};

type LeaveMonth = { salary: number; dates: Map<string, number> };
export type LeaveIndex = {
  staff: Map<string, number | null>;
  months: Map<string, LeaveMonth>;
};

// Legacy targets only carry a name. Require a unique register identity and an
// independent staff-month salary match; vendor names/aliases cannot grant leave.
export function targetLeaveIndex(
  leaves: readonly TargetLeaveDay[],
  register: readonly Pick<RegisterPenjahitRow, 'id' | 'picPenjahit' | 'posisi'>[],
  salaries: readonly Pick<SalaryRow, 'staffId' | 'entryDate' | 'amount'>[],
  holidays: readonly string[],
): LeaveIndex {
  const staff = new Map<string, number | null>();
  for (const contact of register) {
    const name = contact.picPenjahit?.trim();
    if (name) staff.set(name, staff.has(name) || !isPenjahitPosisi(contact.posisi) ? null : Number(contact.id));
  }
  const months = new Map<string, LeaveMonth>();
  for (const salary of salaries) {
    if (salary.staffId == null) continue;
    const key = `${salary.staffId}:${monthKey(salary.entryDate)}`;
    months.set(key, { salary: salary.amount, dates: new Map() });
  }
  const off = new Set(holidays);
  for (const { staff_id, date, days } of leaves) {
    const month = monthKey(date);
    const entry = months.get(`${staff_id}:${month}`);
    if (!entry || off.has(date) || new Date(date).getUTCDay() === 0 || getNationalHolidaysInMonth(month).includes(date)) continue;
    entry.dates.set(date, Math.max(days, entry.dates.get(date) ?? 0));
  }
  return { staff, months };
}

type Target = Pick<EnrichedTargetRow, 'nama' | 'posisi' | 'bulan_tahun' | 'salaryAmount' | 'totalHariKerja' |
  'realisasiCostPosisi' | 'benefitAmount' | 'leaveAdjustment'>;

/** Run after settlement. Only the incremental positive surplus is new bonus;
 * never re-award existing surplus, change design quantities or write payroll. */
export function applyTargetLeave<T extends Target>(rows: readonly T[], index: LeaveIndex) {
  return rows.map(row => {
    const { salaryAmount: salary, realisasiCostPosisi: actual, totalHariKerja: divisor } = row;
    const staffId = index.staff.get(row.nama.trim());
    const entry = index.months.get(`${staffId}:${monthKey(row.bulan_tahun)}`);
    const baseBenefit = row.leaveAdjustment?.baseBenefit ?? row.benefitAmount;
    let leaveAdjustment: LeaveAdjustment | undefined;
    if (staffId && isPenjahitPosisi(row.posisi) && entry?.dates.size && salary != null &&
        salary === entry.salary && salary >= 0 && divisor > 0) {
      const days = [...entry.dates.values()].reduce((sum, value) => sum + value, 0);
      const deduction = days >= divisor ? salary : salary / divisor * days;
      leaveAdjustment = { staffId, dates: entry.dates, days, deduction, baseBenefit };
    }
    const target = (salary ?? 0) - (leaveAdjustment?.deduction ?? 0);
    const extra = leaveAdjustment && salary != null && Number.isFinite(actual)
      ? Math.max(0, actual - target) - Math.max(0, actual - salary) : 0;
    return { ...row, leaveAdjustment, target_cost_posisi: target,
      selisihCostPosisi: salary == null ? null : target - actual,
      benefitAmount: baseBenefit + extra };
  });
}
