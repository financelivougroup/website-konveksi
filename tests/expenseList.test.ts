import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expenseList, visibleExpenses } from '../src/lib/expenseList.ts';
import { expensesToCsv, filterExpenses, summarizeExpenses, type ExpenseEntry } from '../src/lib/expenseEntries.ts';
import type { ExpenseApproval } from '../src/services/expenseApprovals.ts';

const history = Array.from({ length: 346 }, (_, i) => ({
  id: i + 1, entryDate: '2026-11-01', staffId: null, totalPayment: 10,
  approvalId: i === 0 ? 'posted' : null,
} as ExpenseEntry));
const approval = (id: string, stage: ExpenseApproval['stage']) => ({
  id, stage, creatorId: 'self', createdAt: '2026-12-01',
  payload: { entry_date: '2026-12-01', quantity: 2, unit_price: 50, shipping_admin: 5, discount_cashback: 1,
    main_category_name: 'FABRIC', vendor_name: 'Store', staff_id: null },
} as ExpenseApproval);
const approvals = [approval('posted', 'POSTED'), approval('1', 'REVIEW'), approval('2', 'REJECTED')];

test('one chronological grid, stable distinct identities, no double-post or unposted ledger totals', () => {
  const rows = expenseList(history, approvals);
  assert.equal(rows.length, 348);
  assert.equal(new Set(rows.map(row => String(row.id))).size, 348);
  assert.deepEqual(rows.slice(0, 2).map(row => row.stageLabel), ['Review Approval', 'Rejected']);
  assert.equal(rows.filter(row => row.stageLabel === 'Posted').length, 346);
  assert.equal(rows.find(row => row.id === 1)?.approvalId, 'posted');
  assert.equal(summarizeExpenses(history).total, 3460);
  const filtered = filterExpenses(rows, {month: '2026-12', mainCategory: 'FABRIC', query: 'rejected'});
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].totalPayment, 104);
  const csv = expensesToCsv(filtered, true).split('\n');
  assert.equal(csv[1].split(',')[11], '');
  assert.match(csv[1], /Rejected,104$/);
  assert.equal(expenseList(history, [{ ...approvals[1], id: 'posted' }]).length, 346);
});

test('non-manager receives only own requests and no other staff salary or salary inferred by category', () => {
  const entries = [history[0], {...history[1], staffId: 55}, {...history[2], subCategoryName: 'SALARY'}, {...history[3], staffId: 7}];
  const all = [...approvals, {...approvals[1], creatorId: 'other'}, {...approvals[1], payload: {...approvals[1].payload, staff_id: 55}}];
  const own = visibleExpenses(entries, all, { id: 'self', orangId: 7, role: 'inventory' });
  assert.deepEqual(own.entries.map(e => e.id), [1, 4]);
  assert.deepEqual(own.approvals, approvals);
  assert.equal(visibleExpenses(entries, all, {id:'manager', orangId:null, role:'owner'}).entries.length, 4);
});
