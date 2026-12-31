import { monthKey, formatMonthYearFromYm } from './monthYear.ts';
import { getNationalHolidaysInMonth } from '../data/nationalHolidays.ts';
import type { SewingRecord } from '../types/pipeline';
import { enrichDetails, sewingDirectRealisasiCost, type EnrichedTargetRow } from './targetCompute.ts';
import { effectiveDetailRate, type PriceMap } from './targetBenefit.ts';
import type { WorkOrderDesignIdentity } from './targetDetailIdentity';
import type { TargetJahitDetailRow } from '../services/targetJahitDetail';
import type { StaffSettlement } from '../services/staffSettlement';

export type Period = 'Weekly' | 'Monthly' | 'Akumulasi';
type Plan = Pick<EnrichedTargetRow, 'nama' | 'bulan_tahun' | 'target_monthly'> &
  Partial<
    Pick<EnrichedTargetRow, 'salaryAmount' | 'leaveAdjustment' | 'target_cost_posisi' | 'targetDaily' | 'realisasiCostPosisi' | 'realisasiMonthly'>
  >;
type DayCost = number | null | { subtotal: number };
export type DailyCosts = Map<string, Map<string, DayCost>>;

// Use the same source precedence as the monthly table. Never infer a daily rate
// by dividing monthly earnings by pieces (designs have different rates).
export function dailyCosts(
  rows: Pick<EnrichedTargetRow, 'id' | 'nama' | 'posisi' | 'bulan_tahun'>[],
  sewing: SewingRecord[],
  design: Map<string, WorkOrderDesignIdentity>,
  prices: PriceMap,
  details: TargetJahitDetailRow[],
  rates: Map<string, number>,
  settlements: StaffSettlement[],
): DailyCosts {
  const result: DailyCosts = new Map();
  for (const row of rows) {
    if (row.posisi?.trim().toLowerCase() !== 'penjahit') continue;
    const month = monthKey(row.bulan_tahun);
    const days = result.get(row.nama) ?? new Map<string, DayCost>();
    result.set(row.nama, days);
    const people = settlements.filter((p) => p.nama === row.nama);
    const overlay =
      people.length === 1 ? people[0].months.find((m) => monthKey(m.month) === month) : undefined;
    const byDay = new Map<string, SewingRecord[]>();
    for (const s of sewing) {
      if (s.picPenjahit !== row.nama || !s.tanggalLaporan?.startsWith(month) || !(s.qtySelesai > 0)) continue;
      const date = s.tanggalLaporan.slice(0, 10);
      const records = byDay.get(date) ?? [];
      records.push(s);
      byDay.set(date, records);
    }
    const planned = details.filter((d) => d.targetJahitId === row.id);
    for (const [date, records] of byDay) {
      const qty = records.reduce((n, s) => n + Number(s.qtySelesai), 0);
      if (overlay && overlay.cost != null && Number.isFinite(overlay.cost) && overlay.cost > 0) {
        const entries = overlay.entries.filter((e) => e.date === date);
        const matched = entries.reduce((n, e) => n + e.pcs, 0);
        days.set(date, dayCost(entries.map((e) => e.cost), matched, qty));
      } else if (planned.length) {
        const allocation = enrichDetails(planned, records, row.nama, month, design);
        const matched = allocation.reduce((n, e) => n + e.qtyRealisasi, 0);
        const amounts = allocation.flatMap(({ qtyRealisasi }, i) => {
          if (!qtyRealisasi) return [];
          const rate = effectiveDetailRate(planned[i], prices);
          return [rate > 0 ? qtyRealisasi * rate : null];
        });
        days.set(date, dayCost(amounts, matched, qty));
      } else {
        const amounts = records.map((s) => {
          const cost = sewingDirectRealisasiCost([s], row.nama, month, design, prices, rates);
          return cost > 0 ? cost : null;
        });
        days.set(date, dayCost(amounts, qty, qty));
      }
    }
  }
  return result;
}

const known = (value: number | null | undefined): value is number => Number.isFinite(value);
function availableSum(values: (number | null | undefined)[]) {
  const amounts = values.filter(known);
  return amounts.length ? amounts.reduce((a, b) => a + b, 0) : null;
}
function dayCost(values: (number | null)[], matched: number, qty: number): DayCost {
  // More allocated pieces than output is ambiguous, not an additive subtotal.
  if (matched > qty) return null;
  const subtotal = availableSum(values);
  if (subtotal == null || (matched === qty && values.every(known))) return subtotal;
  return { subtotal };
}

type MoneyRow = { target: number | null; actual: number | null; complete: boolean };
function totals(items: MoneyRow[]) {
  // Coverage counts complete person-months (the overlapping slice for Weekly).
  // Sum available amounts independently, but never subtract mismatched scopes.
  const pairs = items.flatMap(({ target, actual, complete }) =>
    complete && known(target) && known(actual) ? [actual - target] : [],
  );
  return {
    target: availableSum(items.map((i) => i.target)),
    actual: availableSum(items.map((i) => i.actual)),
    gap: availableSum(pairs),
    coverage: {
      total: items.length,
      target: items.filter((i) => known(i.target)).length,
      actual: items.filter((i) => i.complete && known(i.actual)).length,
      gap: pairs.length,
    },
  };
}
export function coverageLabel(money: ReturnType<typeof totals>, field: 'target' | 'actual' | 'gap') {
  const { coverage } = money;
  if (coverage[field] === coverage.total || money[field] == null) return '';
  return `Sebagian · ${coverage[field]}/${coverage.total} periode tercatat`;
}
export type Output = Pick<SewingRecord, 'picPenjahit' | 'tanggalLaporan' | 'qtySelesai'>;
const iso = (date: Date) => date.toISOString().slice(0, 10);
const utc = (day: string) => new Date(day + 'T00:00:00Z');
function dates(start: string, length: number) {
  const d = utc(start);
  return Array.from({ length }, () => {
    const day = iso(d);
    d.setUTCDate(d.getUTCDate() + 1);
    return day;
  });
}
export function weekDates(day: string) {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return dates(iso(d), 7);
}
function monthDates(ym: string) {
  return dates(ym + '-01', 31).filter((d) => d.startsWith(ym));
}
export function periodOptions(rows: Plan[], weekly: boolean) {
  const months = [...new Set(rows.map((row) => monthKey(row.bulan_tahun)).filter(Boolean))].sort().reverse();
  if (!weekly) return months.map((value) => ({ value, label: formatMonthYearFromYm(value) }));
  const weeks = new Set(months.flatMap(monthDates).map((day) => weekDates(day)[0]));
  return [...weeks]
    .sort()
    .reverse()
    .map((value) => ({ value, label: weekLabel(value, weekDates(value)[6]) }));
}
/** Tahun ditulis sekali ("30 Nov – 6 Des 2026"), kecuali minggunya melewati pergantian tahun. */
function weekLabel(first: string, last: string) {
  const format = (day: string, year: boolean) =>
    utc(day).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: year ? 'numeric' : undefined, timeZone: 'UTC' });
  return `${format(first, first.slice(0, 4) !== last.slice(0, 4))} – ${format(last, true)}`;
}
const sum = (rows: { actual: number; target: number }[]) =>
  rows.reduce((s, r) => ({ target: s.target + r.target, actual: s.actual + r.actual }), {
    target: 0,
    actual: 0,
  });
export function dashboard(
  rows: Plan[],
  records: Output[],
  holidays: string[],
  period: Period,
  key: string,
  costs?: DailyCosts,
) {
  const months = periodOptions(rows, false)
    .map((o) => o.value)
    .filter((m) => m <= key)
    .reverse();
  const keys = period === 'Weekly' ? weekDates(key) : period === 'Monthly' ? monthDates(key) : months;
  const range = new Set(keys.map(monthKey));
  const scoped = rows.filter((r) => range.has(monthKey(r.bulan_tahun)));
  const daily = new Map<string, Map<string, number>>();
  for (const s of records) {
    const day = s.tanggalLaporan?.slice(0, 10);
    if (!day || !range.has(monthKey(day))) continue;
    const byDay = daily.get(s.picPenjahit) ?? new Map<string, number>();
    byDay.set(day, (byDay.get(day) ?? 0) + Number(s.qtySelesai));
    if (period === 'Akumulasi') {
      const month = monthKey(day);
      byDay.set(month, (byDay.get(month) ?? 0) + Number(s.qtySelesai));
    }
    daily.set(s.picPenjahit, byDay);
  }
  const workdays = new Map(
    [...range].map((m) => {
      const off = new Set([...holidays, ...getNationalHolidaysInMonth(m)]);
      return [m, monthDates(m).filter((d) => utc(d).getUTCDay() !== 0 && !off.has(d))];
    }),
  );
  const teamMoney: MoneyRow[] = [];
  const people = [...new Set(scoped.map((r) => r.nama))]
    .map((name) => {
      const plans = new Map<string, number>();
      const personRows = scoped.filter((r) => r.nama === name);
      const amounts = costs && personRows.map((row): MoneyRow => {
        const month = monthKey(row.bulan_tahun);
        const days = period === 'Weekly' ? keys.filter((k) => monthKey(k) === month) : monthDates(month);
        const dayCosts = costs.get(name);
        const output = days.filter((d) => (daily.get(name)?.get(d) ?? 0) > 0);
        const values = output.map((d) => dayCosts?.get(d));
        const complete = values.every((value) => typeof value === 'number' && known(value));
        const subtotal = output.length
          ? availableSum(values.map((v) => typeof v === 'object' ? v?.subtotal : v))
          : 0;
        const salary = row.salaryAmount;
        if (period === 'Weekly') {
          const effective = workdays.get(month) ?? [];
          const count = days.reduce((n, day) => effective.includes(day)
            ? n + (1 - (row.leaveAdjustment?.dates.get(day) ?? 0)) : n, 0);
          // Use the original unrounded daily rate, not a prorated net month.
          const rate = row.leaveAdjustment && known(salary) && effective.length
            ? salary / effective.length : row.targetDaily;
          const target = known(salary) && known(rate) ? count * rate : null;
          return { target, actual: subtotal, complete };
        }
        // Monthly coverage is the number of Target Jahit rows with an amount,
        // not the availability of a breakdown by day (used only for Weekly).
        const target = row.leaveAdjustment ? row.target_cost_posisi ?? null : salary ?? null;
        const recorded = row.realisasiCostPosisi;
        if (known(recorded) && recorded > 0) return { target, actual: recorded, complete: true };
        const actual = known(recorded) ? recorded : output.length ? subtotal : null;
        const missingRates = values.some((value) => value === null);
        const partial = !complete && (subtotal === actual || (missingRates && actual === 0));
        return {
          target,
          actual: partial && subtotal == null ? null : actual,
          complete: !partial,
        };
      });
      if (amounts) teamMoney.push(...amounts);
      const money = amounts && totals(amounts);
      for (const r of personRows) {
        const m = monthKey(r.bulan_tahun);
        plans.set(m, (plans.get(m) ?? 0) + Number(r.target_monthly));
      }
      const points = keys.map((key) => {
        const m = monthKey(key);
        const plan = plans.get(m);
        const days = workdays.get(m)!;
        const i = days.indexOf(key);
        // Selisih dua batas kumulatif: pcs bulat, semua minggu tetap menjumlah ke rencana bulanan.
        const portion = (n: number) => Math.round((n * (plan ?? 0)) / days.length);
        const target = period === 'Akumulasi' ? (plan ?? 0) : i < 0 ? 0 : portion(i + 1) - portion(i);
        return {
          key,
          target,
          actual: plan === undefined ? 0 : (daily.get(name)?.get(key) ?? 0),
          covered: plan !== undefined,
        };
      });
      return { name, points, money, ...sum(points) };
    })
    .sort((a, b) => b.actual - a.actual || a.name.localeCompare(b.name));
  const points = keys.map((key, i) => ({
    key,
    label:
      period === 'Akumulasi'
        ? formatMonthYearFromYm(key)
        : utc(key).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }),
    ...sum(people.map((p) => p.points[i])),
  }));
  return {
    period,
    people,
    points,
    money: costs && totals(teamMoney),
    ...sum(people),
  };
}
export type DashboardData = ReturnType<typeof dashboard>;

export type TailorStatus = 'done' | 'busy' | 'idle' | 'none';
/** Tanpa target tidak pernah dianggap tercapai maupun belum mulai. */
export function tailorStatus({ target, actual }: { target: number; actual: number }): TailorStatus {
  if (!target) return 'none';
  if (actual >= target) return 'done';
  return actual > 0 ? 'busy' : 'idle';
}
export function reportCsv(data: DashboardData) {
  const cell = (v: string | number) =>
    typeof v === 'number'
      ? String(v)
      : '"' + (/^[\s]*[=+@-]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"';
  return (
    '\uFEFF' +
    [
      [
        'Penjahit',
        ...data.points.map((p) => p.key),
        data.period === 'Weekly' ? 'Target prorata (pcs)' : 'Target (pcs)',
        'Realisasi (pcs)',
        'Sisa (pcs)',
        ...(data.money ? ['Target (Rp)', 'Realisasi (Rp)', 'Selisih (Rp)', 'Cakupan Target', 'Cakupan Realisasi', 'Cakupan Selisih'] : []),
      ],
      ...data.people.map((p) => [
        p.name,
        ...p.points.map((d) => (d.covered ? d.actual : '')),
        p.target,
        p.actual,
        Math.max(p.target - p.actual, 0),
        ...(p.money ? [p.money.target ?? '', p.money.actual ?? '', p.money.gap ?? '', coverageLabel(p.money, 'target'), coverageLabel(p.money, 'actual'), coverageLabel(p.money, 'gap')] : []),
      ]),
    ]
      .map((row) => row.map(cell).join(','))
      .join('\r\n')
  );
}