import { monthKey } from '../../lib/monthYear.ts';

export interface BonusEntry {
  staffId: number;
  name: string;
  /** Bulan bonus earned, format YYYY-MM. */
  month: string;
  amount: number;
}

export interface BonusPayment {
  staffId: number;
  /** Tanggal bayar ISO day, format YYYY-MM-DD. */
  date: string;
  amount: number;
  ref: string;
}

export interface BonusMonthRow {
  month: string;
  amount: number;
  paid: number;
  left: number;
}

export interface BonusPaymentPart {
  month: string;
  amount: number;
}

export interface BonusPaymentRow {
  staffId: number;
  date: string;
  month: string;
  amount: number;
  ref: string;
  allocated: number;
  unallocated: number;
  parts: BonusPaymentPart[];
}

export interface BonusPeriods {
  earned: string;
  paid: string;
  left: string;
}

export interface BonusStaff {
  staffId: number;
  name: string;
  months: BonusMonthRow[];
  /** Riwayat pembayaran terbaru lebih dulu, untuk ditampilkan di detail. */
  payments: BonusPaymentRow[];
  earned: number;
  paid: number;
  left: number;
  /** Kelebihan bayar yang tidak bisa dialokasikan ke bulan bonus mana pun. */
  overpaid: number;
  latestDate: string;
  latest: string;
  periods: BonusPeriods;
}

export interface BonusTotals {
  earned: number;
  paid: number;
  left: number;
  overpaid: number;
  periods: BonusPeriods;
}

export type BonusStatus = 'all' | 'unpaid' | 'paid';

const EPSILON = 1e-9;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function monthIndex(month: string): number {
  const [year, value] = month.split('-').map(Number);
  return year * 12 + (value - 1);
}

function monthParts(month: string): [number, number] | null {
  const key = monthKey(month);
  if (!key) return null;
  const [year, value] = key.split('-').map(Number);
  return [year, value];
}

export function formatBonusMonth(month: string): string {
  const parts = monthParts(month);
  if (!parts) return '—';
  return `${SHORT_MONTHS[parts[1] - 1]} ${parts[0]}`;
}

export function formatBonusDate(date: string): string {
  if (!ISO_DAY.test(date)) return date || '—';
  const [year, month, day] = date.split('-').map(Number);
  return `${day} ${SHORT_MONTHS[month - 1]} ${year}`;
}

/** Rentang bulan ringkas: "Jul–Des 2026", "Sep, Nov 2026", "—" bila kosong. */
export function formatBonusPeriodRange(months: Iterable<string>): string {
  const keys = [...new Set([...months].map(monthKey).filter(Boolean))].sort();
  if (!keys.length) return '—';
  const groups: string[][] = [];
  for (const key of keys) {
    const last = groups[groups.length - 1];
    if (last && monthIndex(key) === monthIndex(last[last.length - 1]) + 1) last.push(key);
    else groups.push([key]);
  }
  const years = new Set(keys.map(key => key.slice(0, 4)));
  if (years.size === 1) {
    const year = keys[0].slice(0, 4);
    return groups.map((group) => {
      const start = group[0];
      const end = group[group.length - 1];
      const startMonth = Number(start.slice(5, 7));
      const endMonth = Number(end.slice(5, 7));
      if (start === end) return SHORT_MONTHS[startMonth - 1];
      return `${SHORT_MONTHS[startMonth - 1]}–${SHORT_MONTHS[endMonth - 1]}`;
    }).join(', ') + ` ${year}`;
  }
  return groups.map((group) => {
    const start = group[0];
    const end = group[group.length - 1];
    const [startYear, startMonth] = start.split('-').map(Number);
    const [endYear, endMonth] = end.split('-').map(Number);
    if (start === end) return `${SHORT_MONTHS[startMonth - 1]} ${startYear}`;
    if (startYear === endYear) {
      return `${SHORT_MONTHS[startMonth - 1]}–${SHORT_MONTHS[endMonth - 1]} ${startYear}`;
    }
    return `${SHORT_MONTHS[startMonth - 1]} ${startYear}–${SHORT_MONTHS[endMonth - 1]} ${endYear}`;
  }).join(', ');
}

export function bonusPaymentRef(ref: string): string {
  const value = ref.trim();
  if (!value) return 'EXP-2026-';
  return /^EXP-/i.test(value) ? value : `EXP-2026-${value}`;
}

/**
 * Hitung bonus per penjahit dan alokasikan pembayaran dari bulan bonus tertua.
 *
 * Aturan:
 * - Pembayaran hanya untuk staffId yang sama dan tidak pernah menyeberang ke
 *   bulan bonus setelah bulan tanggal bayar (dana tidak bocor ke masa depan).
 * - `throughMonth` memotong baik bonus maupun pembayaran; detail dan total
 *   memakai potongan yang sama.
 * - Kelebihan bayar tidak membuat sisa negatif, tidak dipindah ke bulan/staf
 *   lain; sisanya dicatat sebagai `unallocated` per pembayaran dan `overpaid`.
 */
export function bonusLedger(
  entries: readonly BonusEntry[],
  payments: readonly BonusPayment[],
  throughMonth?: string,
): BonusStaff[] {
  const cutoff = throughMonth ? monthKey(throughMonth) : '';
  if (throughMonth && !cutoff) return [];

  interface Accumulator {
    staffId: number;
    name: string;
    order: number;
    months: Map<string, number>;
  }

  const staff = new Map<number, Accumulator>();
  entries.forEach((entry, index) => {
    const month = monthKey(entry.month);
    if (!month || !Number.isFinite(entry.amount) || entry.amount <= 0) return;
    if (cutoff && month > cutoff) return;
    let current = staff.get(entry.staffId);
    if (!current) {
      current = { staffId: entry.staffId, name: entry.name?.trim() ?? '', order: index, months: new Map() };
      staff.set(entry.staffId, current);
    }
    if (!current.name && entry.name?.trim()) current.name = entry.name.trim();
    current.months.set(month, (current.months.get(month) ?? 0) + entry.amount);
  });

  const paymentsByStaff = new Map<number, { payment: BonusPayment; month: string; order: number }[]>();
  payments.forEach((payment, index) => {
    if (!staff.has(payment.staffId)) return;
    if (!Number.isFinite(payment.amount) || payment.amount <= 0) return;
    const date = payment.date?.trim() ?? '';
    if (!ISO_DAY.test(date)) return;
    const month = monthKey(date);
    if (!month) return;
    if (cutoff && month > cutoff) return;
    const list = paymentsByStaff.get(payment.staffId) ?? [];
    list.push({ payment: { ...payment, date, ref: payment.ref ?? '' }, month, order: index });
    paymentsByStaff.set(payment.staffId, list);
  });

  const result: BonusStaff[] = [];
  for (const current of staff.values()) {
    const months: BonusMonthRow[] = [...current.months]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, amount]) => ({ month, amount, paid: 0, left: amount }));

    const ordered = (paymentsByStaff.get(current.staffId) ?? [])
      .sort((a, b) => a.payment.date.localeCompare(b.payment.date) || a.order - b.order);

    const paymentRows: BonusPaymentRow[] = [];
    for (const { payment, month } of ordered) {
      let cash = payment.amount;
      const parts: BonusPaymentPart[] = [];
      for (const row of months) {
        // Bulan bonus setelah tanggal bayar belum boleh dibayar oleh dana ini.
        if (row.month > month) break;
        if (row.left <= EPSILON) continue;
        const take = Math.min(row.left, cash);
        if (take > EPSILON) {
          row.left -= take;
          row.paid += take;
          cash -= take;
          parts.push({ month: row.month, amount: take });
        }
        if (cash <= EPSILON) break;
      }
      if (cash <= EPSILON) cash = 0;
      for (const row of months) {
        if (row.left <= EPSILON) row.left = 0;
        if (row.paid <= EPSILON) row.paid = 0;
      }
      paymentRows.push({
        staffId: payment.staffId,
        date: payment.date,
        month,
        amount: payment.amount,
        ref: payment.ref,
        allocated: payment.amount - cash,
        unallocated: cash,
        parts,
      });
    }

    const earned = months.reduce((sum, row) => sum + row.amount, 0);
    const paid = months.reduce((sum, row) => sum + row.paid, 0);
    const left = months.reduce((sum, row) => sum + row.left, 0);
    const overpaid = paymentRows.reduce((sum, row) => sum + row.unallocated, 0);
    const latestDate = ordered.length ? ordered[ordered.length - 1].payment.date : '';

    result.push({
      staffId: current.staffId,
      name: current.name || `Karyawan ${current.staffId}`,
      months,
      payments: [...paymentRows].reverse(),
      earned,
      paid,
      left,
      overpaid,
      latestDate,
      latest: latestDate ? formatBonusDate(latestDate) : '—',
      periods: {
        earned: formatBonusPeriodRange(months.filter(row => row.amount > EPSILON).map(row => row.month)),
        paid: formatBonusPeriodRange(months.filter(row => row.paid > EPSILON).map(row => row.month)),
        left: formatBonusPeriodRange(months.filter(row => row.left > EPSILON).map(row => row.month)),
      },
    });
  }

  // Sort stabil: yang belum pernah dibayar tetap dalam urutan masukan.
  return result.sort((a, b) => b.latestDate.localeCompare(a.latestDate));
}

export function filterBonusStaff(
  staff: readonly BonusStaff[],
  filters: { query?: string; status?: BonusStatus } = {},
): BonusStaff[] {
  const query = (filters.query ?? '').trim().toLowerCase();
  return staff.filter((person) => {
    if (query && !person.name.toLowerCase().includes(query)) return false;
    if (filters.status === 'unpaid') return person.left > EPSILON;
    if (filters.status === 'paid') return person.left <= EPSILON;
    return true;
  });
}

export function bonusTotals(staff: readonly BonusStaff[]): BonusTotals {
  return {
    earned: staff.reduce((sum, person) => sum + person.earned, 0),
    paid: staff.reduce((sum, person) => sum + person.paid, 0),
    left: staff.reduce((sum, person) => sum + person.left, 0),
    overpaid: staff.reduce((sum, person) => sum + person.overpaid, 0),
    periods: {
      earned: formatBonusPeriodRange(staff.flatMap(person => person.months.filter(row => row.amount > EPSILON).map(row => row.month))),
      paid: formatBonusPeriodRange(staff.flatMap(person => person.months.filter(row => row.paid > EPSILON).map(row => row.month))),
      left: formatBonusPeriodRange(staff.flatMap(person => person.months.filter(row => row.left > EPSILON).map(row => row.month))),
    },
  };
}
