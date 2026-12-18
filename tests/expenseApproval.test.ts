import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import type * as ApprovalApi from '../src/services/expenseApprovals.ts';
import assert from 'node:assert/strict';
import { approvalStages, canAdvance, canReject, categoryFields, approvalTotal, validateAttachment } from '../src/lib/expenseApproval.ts';

test('only accountable actors can advance; terminal states cannot change', () => {
  assert.deepEqual(approvalStages, ['REVIEW','PAYMENT','RECEIVE','FINANCE']);
  for (const stage of approvalStages) {
    assert.ok(canAdvance(stage, 'owner', false));
    assert.equal(canAdvance(stage, 'finance', false), stage === 'PAYMENT' || stage === 'FINANCE');
    assert.equal(canAdvance(stage, 'staff', true), stage === 'RECEIVE');
    assert.equal(canAdvance(stage, 'staff', false), false);
    assert.ok(canReject(stage, 'finance'));
    assert.ok(!canReject(stage, 'staff'));
  }
  for (const stage of ['POSTED', 'REJECTED'] as const) {
    assert.ok(!canAdvance(stage, 'owner', true));
    assert.ok(!canReject(stage, 'owner'));
  }
});

test('legacy category suggestions are distinct, scoped and never fabricate IDs', () => {
  const row = {typeName:'A',mainCategoryName:'B',subCategoryName:'C',itemName:'D'};
  const fields = categoryFields([], [row,row,{...row,typeName:'E',mainCategoryName:'F'}], ['A','B','C','']);
  assert.deepEqual(fields.map(f => f.options), [['A','E'],['B'],['C'],['D']]);
  assert.ok(fields.every(f => f.id === null));
  const master = ['type','main','sub','item'].map((level,i) => ({level, id:i+1,parentId:i||null,name:'ABCD'[i],sortOrder:i,isActive:true})) as Parameters<typeof categoryFields>[0];
  assert.deepEqual(categoryFields(master, [], ['A','B','C','D']).map(f => f.id), [1,2,3,4]);
  assert.deepEqual(categoryFields(master, [], ['X','B','C','D']).map(f => f.id), [null,null,null,null]);
});

test('approval total includes charges and discounts; files are private images/PDF up to 3 MiB', () => {
  assert.equal(approvalTotal({quantity:2,unit_price:5000,shipping_admin:300,discount_cashback:100}),10200);
  assert.doesNotThrow(() => validateAttachment({type:'application/pdf',size:3145728}));
  for (const file of [{type:'image/png',size:3145729},{type:'text/html',size:22},{type:'image/jpeg',size:0}]) assert.throws(() => validateAttachment(file));
});

test('submit retries use the same ID, stages pass expected state, rejection cannot carry evidence', async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const source = readFileSync(new URL('../src/services/expenseApprovals.ts', import.meta.url), 'utf8');
  const api = {} as typeof ApprovalApi;
  const supabase = { rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push([name, args]);
    if (calls.length === 1) return {data: null, error: {message: 'network'}};
    if (calls.length === 5) return {data: null, error: {message: 'STALE_STAGE'}};
    return {data: true};
  } };
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
  }).outputText, {exports: api, require: (name: string) => {
    if (name === '@/lib/supabase') return {supabase};
    if (name === '@/lib/expenseApproval') return {validateAttachment};
    throw new Error(name);
  }});
  const row = {id: 'test', transactionType: 'Expense', paymentType: 'Transfer', stage: 'RECEIVE',
    payload: {quantity: 2, unit_price: 5000, vendor_name: 'Test'}} as ApprovalApi.ExpenseApproval;
  await assert.rejects(api.submitApproval(row, null), /network/);
  await api.submitApproval(row, null);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0][0], 'expense_approval_submit');
  assert.equal(calls[0][1].p_payload, row.payload);
  await api.stepApproval(row, null, null);
  assert.equal(calls[2][0], 'expense_approval_step');
  assert.equal(calls[2][1].p_stage, 'RECEIVE');
  await assert.rejects(api.stepApproval(row, '  ', null), /alasan/);
  await api.stepApproval(row, ' duplicate ', new File(['private'], 'ignore.pdf'));
  assert.equal(calls[3][1].p_attachment, null);
  assert.equal(calls[3][1].p_reject_reason, 'duplicate');
  await assert.rejects(api.stepApproval(row, null, null), /Tahap telah berubah/);
});
