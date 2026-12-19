import test from 'node:test';
import assert from 'node:assert/strict';
import { previousMonth, comparisonSeries } from '../src/lib/targetComparison.ts';
import { debtHistory } from '../src/components/TargetJahit/debtHistory.ts';

test('Monthly compares adjacent calendar months, not previous available record', () => {
  assert.equal(previousMonth('2026-01'), '2025-12');
  assert.equal(previousMonth('2026-08'), '2026-07');
  const series = comparisonSeries(Array(28).fill({actual:0}), Array(31).fill({actual:5}));
  assert.equal(series[27].current, 0);
  assert.deepEqual(series[30], {day:31,current:null, previous:5});
});
test('Akumulasi through August excludes later targets and settlement records', () => {
  const records = ['2026-08','2026-09','2026-12'].map(month=>({month, salary:100,salaryMissing:false,actual:10,cost:80}));
  const history = debtHistory(records,[{bulan_tahun:'November 2026',salaryAmount:200,realisasiCostPosisi:250,realisasiMonthly:12}], '2026-08');
  assert.deepEqual(history.months.map(m=>m.month), ['2026-08']);
  assert.equal(history.total.difference,-20);
});
