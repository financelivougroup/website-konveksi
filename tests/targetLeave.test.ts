import test from 'node:test';
import { dashboard } from '../src/lib/targetDashboard.ts';
import { debtHistory } from '../src/components/TargetJahit/debtHistory.ts';
import assert from 'node:assert/strict';
import { applyTargetLeave, targetLeaveIndex } from '../src/lib/targetLeave.ts';
import { bonusLedger } from '../src/components/TargetJahit/bonusTarget.ts';
import { countWorkdays, guardSettlementMonth } from '../src/lib/targetCompute.ts';

const holidays = ['2026-01-02'];
const totalHariKerja = countWorkdays('2026-01', holidays);
const salaryAmount = totalHariKerja * 100000;
const row = { nama: 'A', posisi: 'Penjahit', bulan_tahun: 'Januari 2026', totalHariKerja,
  salaryAmount, target_cost_posisi: salaryAmount, target_monthly: 400, targetDaily: 100000,
  realisasiMonthly: 320, realisasiCostPosisi: salaryAmount - 50000, benefitAmount: 10000 };
const person = { id: 7, picPenjahit: 'A', posisi: 'Penjahit' };
const salary = { staffId: 7, entryDate: '2026-01-31', amount: salaryAmount };
const leaves = [1,2,3,3,4,5].map(day => ({ staff_id: 7, date: `2026-01-0${day}`, days: day === 5 ? 0.5 as const : 1 as const }));
const index = targetLeaveIndex(leaves, [person], [salary], holidays);

test('approved days reduce the settled target once, excluding Sunday and both holiday sources', () => {
  const [result] = applyTargetLeave([row], index);
  assert.equal(result.target_cost_posisi, salaryAmount - 150000);
  assert.equal(result.selisihCostPosisi, -100000);
  assert.equal(result.salaryAmount, salaryAmount);
  assert.equal(result.target_monthly, 400);
  assert.equal(result.targetDaily, 100000);
  assert.equal(result.realisasiMonthly, 320);
  assert.equal(result.benefitAmount, 110000);
  assert.deepEqual(applyTargetLeave([result], index), [result]);
});
test('weekly uses only dated leave; monthly and cumulative use the net target once', () => {
  const adjusted = applyTargetLeave([row], index);
  const report = (period: 'Weekly' | 'Monthly' | 'Akumulasi', key: string) =>
    dashboard(adjusted, [], holidays, period, key, new Map()).money;
  assert.equal(report('Weekly', '2026-01-03')?.target, 0);
  assert.equal(report('Weekly', '2026-01-05')?.target, 550000);
  assert.equal(report('Monthly', '2026-01')?.target, salaryAmount - 150000);
  assert.equal(report('Akumulasi', '2026-01')?.gap, 100000);
});

test('recap compares against target but actual debt and salary remain unchanged', () => {
  const adjusted = applyTargetLeave([row], index);
  const rpc = [{ month: '2026-01', salary: salaryAmount, salaryMissing: false, actual: 320, cost: row.realisasiCostPosisi }];
  assert.equal(debtHistory(rpc, adjusted).total.difference, -50000);
  const recap = debtHistory(rpc, adjusted, '2026-01');
  assert.equal(recap.total.salary, salaryAmount);
  assert.equal(recap.months[0].difference, 100000);
  assert.equal(recap.total.difference, 100000);
});
test('only a unique Penjahit with matching salary ID and month receives a reduction', () => {
  for (const lookup of [
    targetLeaveIndex(leaves, [person, { ...person, id: 8 }], [salary], holidays),
    targetLeaveIndex(leaves, [{ ...person, posisi: 'Leader' }], [salary], holidays),
    targetLeaveIndex(leaves, [person], [{ ...salary, staffId: 8 }], holidays),
    targetLeaveIndex(leaves, [person], [{ ...salary, entryDate: '2025-12-31' }], holidays),
  ]) assert.equal(applyTargetLeave([row], lookup)[0].target_cost_posisi, salaryAmount);
  for (const other of [{ posisi: 'Finishing' }, { nama: 'Alias' }, { totalHariKerja: 0 }]) {
    assert.equal(applyTargetLeave([{ ...row, ...other }], index)[0].leaveAdjustment, undefined);
  }
  assert.equal(applyTargetLeave([{ ...row, salaryAmount: null }], index)[0].selisihCostPosisi, null);
});

test('bonus uses settled actual and base benefit, with no new payout or duplicate surplus', () => {
  const source = { ...row, extraProduction: 4 };
  const overlay = guardSettlementMonth(source, { cost: salaryAmount + 40000, benefit: 25000, actual: 404 });
  const [adjusted] = applyTargetLeave([{ ...source, ...overlay }], index);
  assert.equal(adjusted.benefitAmount, 175000);
  assert.equal(adjusted.realisasiMonthly, 404);
  const [staff] = bonusLedger([{ staffId: 7, name: 'A', month: '2026-01', amount: adjusted.benefitAmount }],
    [{ staffId: 7, date: '2026-02-01', ref: 'P', amount: 20000 }]);
  assert.equal(staff.paid, 20000);
  assert.equal(staff.left, 155000);
  assert.equal(applyTargetLeave([{ ...row, realisasiCostPosisi: 0 }], index)[0].benefitAmount, 10000);
});

test('fractional daily rate is not rounded before applying half days', () => {
  const amount = salaryAmount + 1;
  const lookup = targetLeaveIndex(leaves, [person], [{ ...salary, amount }], holidays);
  const [adjusted] = applyTargetLeave([{ ...row, salaryAmount: amount }], lookup);
  assert.equal(adjusted.leaveAdjustment?.deduction, amount / totalHariKerja * 1.5);
});
