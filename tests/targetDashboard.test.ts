import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboard, weekDates, reportCsv, dailyCosts, periodOptions } from '../src/lib/targetDashboard.ts';
import { countWorkdays } from '../src/lib/targetCompute.ts';
const targets = ['December 2025', 'Januari 2026'].map((bulan_tahun) => ({
  nama: 'A',
  bulan_tahun,
  target_monthly: countWorkdays(bulan_tahun, ['2026-01-02']) * 10,
}));
const records = ['2025-12-28', '2025-12-29', '2026-01-04', '2026-01-05'].map((tanggalLaporan) => ({
  tanggalLaporan,
  qtySelesai: 3,
  picPenjahit: 'A',
}));
test('Sunday belongs to prior Monday, prorate across year including holidays, count Sunday output', () => {
  const days = weekDates('2026-01-04');
  assert.equal(days[0], '2025-12-29');
  assert.equal(days[6], '2026-01-04');
  const data = dashboard(
    targets,
    [...records, { ...records[1], picPenjahit: 'AA' }],
    ['2026-01-02'],
    'Weekly',
    '2026-01-04',
  );
  assert.equal(data.actual, 6);
  assert.equal(data.points.length, 7);
  assert.equal(data.target, 40);
  assert.equal(data.points[4].target, 0);
  assert.ok(reportCsv(data).includes('2026-01-04'));
  assert.equal(data.people[0].actual, 6);
});
test('week labels write the year once, unless the week crosses New Year', () => {
  const labels = periodOptions(targets, true).map(({ label }) => label);
  assert.ok(labels.includes('22 Des – 28 Des 2025'));
  assert.ok(labels.includes('29 Des 2025 – 4 Jan 2026'));
  assert.ok(labels.includes('26 Jan – 1 Feb 2026'));
});
test('monthly and cumulative never sum prefixes, exclude people outside target scope', () => {
  const m = dashboard(targets, records, [], 'Monthly', '2026-01');
  assert.equal(m.actual, 6);
  assert.equal(m.points.length, 31);
  const a = dashboard(targets, records, [], 'Akumulasi', '2026-01');
  assert.equal(a.actual, 12);
  assert.equal(a.points.length, 2);
  assert.equal(a.target, targets[0].target_monthly + targets[1].target_monthly);
  assert.equal(dashboard(targets, records, [], 'Weekly', '2026-02-18').people.length, 0);
});
test('CSV escapes untrusted names and only includes selected period', () => {
  const d = dashboard([{ ...targets[1], nama: '=1,2' }], records, [], 'Weekly', '2026-01-10');
  assert.ok(reportCsv(d).includes(`"'=1,2"`));
  assert.equal(d.actual, 0);
});

const priced = targets.map((t, i) => ({
  ...t,
  salaryAmount: t.target_monthly * (i + 1) * 100,
  realisasiCostPosisi: i ? 7200 : 6000,
  targetDaily: (i + 1) * 1000,
}));
const costs = new Map([
  ['A', new Map(records.map((s, i) => [s.tanggalLaporan, [3000, 3000, 4200, 3000][i]]))],
]);
test('costs: cross-month workday pace, Sunday output and signed Realisasi minus Target', () => {
  const d = dashboard(priced, records, ['2026-01-02'], 'Weekly', '2026-01-04', costs);
  assert.deepEqual(d.money, { target: 5000, actual: 7200, gap: 2200, coverage: { total: 2, target: 2, actual: 2, gap: 2 } });
  assert.deepEqual(d.people[0].money, d.money);
  assert.match(reportCsv(d), /5000,7200,2200/);
  const restricted = dashboard(priced, records, [], 'Monthly', '2026-01');
  assert.equal(restricted.money, undefined);
  assert.doesNotMatch(reportCsv(restricted), /Rp|7200/);
});
test('use monthly enriched costs once, never sum running balances or rounded daily targets', () => {
  const plans = priced.map((t) => ({ ...t, salaryAmount: 5001 }));
  assert.deepEqual(dashboard(plans, records, [], 'Monthly', '2026-01', costs).money, {
    target: 5001,
    actual: 7200,
    gap: 2199,
    coverage: { total: 1, target: 1, actual: 1, gap: 1 },
  });
  assert.deepEqual(dashboard(plans, records, [], 'Akumulasi', '2026-01', costs).money, {
    target: 10002,
    actual: 13200,
    gap: 3198,
    coverage: { total: 2, target: 2, actual: 2, gap: 2 },
  });
});
test('available amounts survive missing salaries and weekly rates; preserve genuine zeros', () => {
  const plans = [priced[1], { ...priced[1], nama: 'B', salaryAmount: null, realisasiCostPosisi: 0 }];
  const data = dashboard(plans, records, [], 'Monthly', '2026-01', costs);
  assert.deepEqual(data.money, { target: priced[1].salaryAmount, actual: 7200, gap: 7200 - priced[1].salaryAmount,
    coverage: { total: 2, target: 1, actual: 2, gap: 1 } });
  assert.equal(data.people[1].money?.actual, 0);
  assert.equal(data.people[1].money?.gap, null);
  const partial = new Map([['A', new Map([['2026-01-04', 4200]])]]);
  assert.equal(dashboard(priced, records, [], 'Weekly', '2026-01-04', partial).money?.actual, 4200);
  assert.equal(dashboard(plans, records, [], 'Monthly', '2026-01', partial).money?.actual, 7200);
  assert.equal(dashboard(plans, records, [], 'Akumulasi', '2026-01', partial).money?.actual, 7200);
});
test('daily rate resolves order, fallback price, missing and detail without double count', () => {
  const sewing = records.map((s, i) => ({
    ...s,
    workOrderId: String(i),
    id: String(i),
    workCode: '',
    inputAt: '',
    inputBy: '',
  }));
  const result = dailyCosts(
    priced.map((t, id) => ({ ...t, id, posisi: 'Penjahit' })),
    sewing,
    new Map([['1', { productNote: ' ABC ', product: 'Dress', warna: null }]]),
    { abc: { jahit: 700, obras: 100 } },
    [],
    new Map([['0', 1000]]),
    [],
  );
  assert.deepEqual([...(result.get('A')?.values() ?? [])], [3000, 2400, null, null]);
  const design = { productNote: 'PO', product: 'Dress', warna: null };
  const details = [
    { ...design, id: 1, targetJahitId: 1, qtyTarget: 4, qtyRealisasi: 0, hargaJahit: 800, hargaObras: 300 },
  ];
  const daily = dailyCosts(
    [{ ...priced[0], id: 1, posisi: 'Penjahit' }],
    sewing,
    new Map([['0', design]]),
    {},
    details,
    new Map([['0', 9000]]),
    [],
  );
  assert.equal(daily.get('A')?.get('2025-12-28'), 3300);
});
test('team gap pairs only the same person and month; unknown inputs never become zero', () => {
  const rows = [
    { ...priced[0], salaryAmount: null },
    { ...priced[1], realisasiCostPosisi: NaN },
    { ...priced[1], nama: 'B', salaryAmount: 500, realisasiCostPosisi: 0 },
  ];
  const data = dashboard(rows, records, [], 'Akumulasi', '2026-01', new Map());
  assert.equal(data.people[0].money?.gap, null);
  assert.equal(data.money?.gap, -500);
  assert.equal(data.money?.actual, 6000);
  assert.deepEqual(data.money?.coverage, { total: 3, target: 2, actual: 2, gap: 1 });
  assert.match(reportCsv(data), /Sebagian/);
});

test('mixed rates on one day keep the priced subtotal and flag incomplete months', () => {
  const rows = [{ ...priced[1], id: 1, posisi: 'Penjahit', realisasiCostPosisi: 3000 }];
  const sewing = ['known', 'unknown'].map((id) => ({
    ...records[3], id, workOrderId: id, workCode: '', inputAt: '', inputBy: '',
  }));
  const daily = dailyCosts(rows, sewing, new Map(), {}, [], new Map([['known', 1000]]), []);
  for (const period of ['Weekly', 'Monthly', 'Akumulasi'] as const) {
    const data = dashboard(rows, sewing, [], period, period === 'Weekly' ? '2026-01-05' : '2026-01', daily);
    assert.equal(data.money?.actual, 3000);
    assert.equal(data.money?.coverage.actual, period === 'Weekly' ? 0 : 1);
    assert.equal(data.money?.gap, period === 'Weekly' ? null : 3000 - rows[0].salaryAmount);
    const fallback = dashboard([{ ...rows[0], realisasiCostPosisi: NaN }], sewing, [], period, period === 'Weekly' ? '2026-01-05' : '2026-01', daily);
    assert.equal(fallback.money?.coverage.actual, 0);
    assert.equal(fallback.money?.gap, null);
  }
});

test('monthly fallback prefers the table, then priced output; no rate is not a genuine zero', () => {
  const row = { ...priced[1], realisasiCostPosisi: 0 };
  const output = [records[3]];
  const missing = new Map([['A', new Map([[records[3].tanggalLaporan, null]])]]);
  assert.equal(dashboard([row], output, [], 'Monthly', '2026-01', missing).money?.actual, null);
  assert.equal(dashboard([row], [], [], 'Monthly', '2026-01', missing).money?.actual, 0);
  assert.equal(dashboard([priced[1]], output, [], 'Monthly', '2026-01', missing).money?.actual, 7200);
  assert.equal(dashboard([targets[1]], output, [], 'Monthly', '2026-01', costs).money?.actual, 3000);
});