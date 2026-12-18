import assert from 'node:assert/strict';
import test from 'node:test';
import { debtHistory, visibleDebtCards } from '../src/components/TargetJahit/debtHistory.ts';

test('Utang Staff excludes only the standalone Ince card before counting either source', () => {
  const fullName = { nama: 'Deslince Bui', person: { staffId: 11, salary: 100 }, targets: [target] };
  const other = { nama: 'Ince Putri' };
  const cards = visibleDebtCards([
    { nama: 'Ince', person: { staffId: 5, salary: 0 } }, fullName, { nama: ' Ince ' }, other,
  ]);
  assert.deepEqual(cards, [fullName, other]);
  assert.equal(cards[0], fullName);
});

const target = { bulan_tahun: 'Desember 2025', salaryAmount: 100, realisasiCostPosisi: 120, realisasiMonthly: 4 };
const month = { month: '2025-12-01', salary: 100, salaryMissing: false, actual: 0, cost: 0 };

test('chronological union uses enriched actuals once, including previous years and settlement-only months', () => {
  const history = debtHistory([{ ...month, month: '2026-01', cost: 40, actual: 1 }, month], [target]);
  assert.deepEqual(history.months.map(m => [m.month, m.difference]), [['2025-12', 20], ['2026-01', -60]]);
  assert.deepEqual(history.total, { salary: 200, earnings: 160, pcs: 5, difference: -40 });
});

test('personal settlement alone; missing money is not zero; target-only salary and actual zero remain valid', () => {
  assert.equal(debtHistory([month], []).total.difference, -100);
  assert.equal(debtHistory([{ ...month, salaryMissing: true }], []).total.difference, null);
  assert.equal(debtHistory([{ ...month, cost: null }], []).total.earnings, null);
  assert.equal(debtHistory([], [{ ...target, salaryAmount: 0 }]).total.difference, 120);
  assert.equal(debtHistory([], []).total.difference, null);
  const partial = debtHistory([{ ...month, month: '2026-01', salaryMissing: true, cost: 400 }], [target]);
  assert.equal(partial.months[1].difference, null);
  assert.deepEqual(partial.total, { salary: 100, earnings: 120, pcs: 4, difference: 20 });
});
