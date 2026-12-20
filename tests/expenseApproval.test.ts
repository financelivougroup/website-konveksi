import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import type * as ApprovalApi from '../src/services/expenseApprovals.ts';
import assert from 'node:assert/strict';
import { approvalStages, canAdvance, canReject, categoryFields, approvalTotal, validateAttachment } from '../src/lib/expenseApproval.ts';

test('only accountable actors can advance; terminal states cannot change', () => {
  assert.deepEqual(approvalStages, ['REVISION','REVIEW','PAYMENT','RECEIVE','FINANCE']);
  for (const role of ['owner', 'inventory', 'finance', 'staff', 'supervisor']) {
    for (const stage of [...approvalStages, 'POSTED', 'REJECTED'] as const) {
      const assigned = { REVISION: null, REVIEW: 'owner', PAYMENT: 'owner', RECEIVE: 'inventory', FINANCE: 'finance', POSTED: null, REJECTED: null }[stage];
      assert.equal(canReject(stage, role), role === assigned, `${role} reject ${stage}`);
      assert.equal(canAdvance(stage, role, false), role === assigned, `${role} advance ${stage}`);
      assert.equal(canAdvance(stage, role, true), role === assigned, `${role} own ${stage}`);
    }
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
  const row = {id: 'test', revision: 3, transactionType: 'Expense', paymentType: 'Transfer', stage: 'RECEIVE',
    payload: {quantity: 2, unit_price: 5000, vendor_name: 'Test'}} as ApprovalApi.ExpenseApproval;
  await assert.rejects(api.submitApproval(row, null), /network/);
  await api.submitApproval(row, null);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0][0], 'expense_approval_submit');
  assert.equal(calls[0][1].p_payload, row.payload);
  await api.stepApproval(row, null, null);
  assert.equal(calls[2][0], 'expense_approval_step_v2');
  assert.equal(calls[2][1].p_revision, 3);
  assert.equal(calls[2][1].p_stage, 'RECEIVE');
  await assert.rejects(api.stepApproval(row, '  ', null), /alasan/);
  await api.stepApproval(row, ' duplicate ', new File(['private'], 'ignore.pdf'));
  assert.equal(calls[3][1].p_attachment, null);
  assert.equal(calls[3][1].p_reject_reason, 'duplicate');
  await assert.rejects(api.stepApproval(row, null, null), /Tahap telah berubah/);
  await assert.rejects(api.sendBackApproval({...row,stage:'REVIEW'},'   '), /alasan/);
  await api.sendBackApproval({...row,stage:'REVIEW'},'  cek jumlah  ');
  assert.equal(calls[5][0], 'expense_approval_return');
  assert.equal(calls[5][1].p_reason,'cek jumlah');
  await api.reviseApproval({...row,stage:'REVISION'},row,null,null,false);
  assert.equal(calls[6][1].p_revision,3);
  assert.equal(calls[6][1].p_invoice,null);
  await api.reviseApproval({...row,stage:'FINANCE'},row,null,null,true);
  assert.equal(calls[7][0],'expense_approval_revise');
  assert.equal(calls[7][1].p_post,true);
});