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
test('inventory sees third-party receipt amounts without gaining access to other stages', () => {
  const profile = { id: 'self', orangId: 7, role: 'inventory' as const };
  const receipt = { ...approval('receive', 'RECEIVE'), creatorId: 'other', receiptOnly: true };
  const salary = { ...receipt, id: 'salary', payload: { ...receipt.payload, staff_id: null, sub_category_name: '—' } };
  const rows = [...approvals, receipt, salary, { ...receipt, receiptOnly: false },
    ...(['REVIEW', 'PAYMENT', 'FINANCE', 'REJECTED', 'POSTED'] as const).map(stage => ({ ...receipt, stage }))];
  const legacy = { ...history[1], proofUrl: 'private', proofPaymentUrl: 'private' };
  const scoped = visibleExpenses([legacy, { ...history[0], approvalId: 'other-posted' }], rows, profile);
  assert.deepEqual(scoped.approvals, [...approvals, receipt, salary]);
  const tasks = expenseList([], scoped.approvals).filter(row => row.approval?.receiptOnly);
  assert.deepEqual(tasks.map(row => row.totalPayment), [104, 104]);
  assert.deepEqual(expenseList([], scoped.approvals, 'self'), expenseList([], approvals));
  assert.deepEqual(scoped.entries.map(row => row.id), [legacy.id]);
  assert.equal(scoped.entries[0].proofUrl, null);
  assert.equal(scoped.entries[0].proofPaymentUrl, null);
  assert.deepEqual(visibleExpenses([], rows, { ...profile, role: 'staff' }).approvals, approvals);
});
test('returned rows keep the saved business identifiers and invoice when editing from the list', () => {
  const row = approval('rev', 'REVISION');
  Object.assign(row.payload, { vendor_id: 4, category_id: 10, item_id: 22, invoice_number: 'N-1' });
  const [result] = expenseList([], [row], 'self');
  assert.equal(result.stageLabel, 'Perlu Revisi');
  assert.equal(result.invoiceNumber, 'N-1');
  assert.equal(result.vendorId, 4);
  assert.equal(result.categoryId, 10);
  assert.equal(result.itemId, 22);
});

test('penanda impor Excel tidak tampil sebagai nama PIC', () => {
  const [imported, typed] = expenseList([{ ...history[0], id: 1, pic: 'excel-import' }, { ...history[0], id: 2, pic: 'PIC Contoh' }], []);
  assert.deepEqual([imported.pic, typed.pic].sort(), ['', 'PIC Contoh']);
});
