import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import type * as ApprovalApi from '../src/services/expenseApprovals.ts';
import assert from 'node:assert/strict';
import { approvalStages, canAdvance, canReject, categoryFields, approvalTotal, isShopeeFlow, validateAttachment, validateReceivePhoto } from '../src/lib/expenseApproval.ts';

test('only accountable actors can advance; terminal states cannot change', () => {
  assert.deepEqual(approvalStages, ['REVISION','REVIEW','PAYMENT','RECEIVE','FINANCE']);
  const assigned: Record<string, string[]> = { REVISION: [], REVIEW: ['owner'], PAYMENT: ['owner'], RECEIVE: ['inventory', 'owner'], FINANCE: ['finance'], POSTED: [], REJECTED: [] };
  for (const role of ['owner', 'inventory', 'finance', 'staff', 'supervisor']) {
    for (const stage of [...approvalStages, 'POSTED', 'REJECTED'] as const) {
      const allowed = assigned[stage].includes(role);
      assert.equal(canReject(stage, role), allowed, `${role} reject ${stage}`);
      assert.equal(canAdvance(stage, role, false), allowed, `${role} advance ${stage}`);
      assert.equal(canAdvance(stage, role, true), allowed, `${role} own ${stage}`);
    }
  }
  assert.equal(canAdvance('RECEIVE', 'owner', false), true, 'owner dapat menerima barang');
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

test('Bukti Barang hanya foto JPG/PNG/WebP maks. 3 MB; SALDO SHOPEE dinormalisasi', () => {
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) assert.doesNotThrow(() => validateReceivePhoto({ type, size: 3145728 }));
  for (const file of [{ type: 'application/pdf', size: 1024 }, { type: 'text/html', size: 22 }, { type: 'image/jpeg', size: 0 }, { type: 'image/png', size: 3145729 }]) {
    assert.throws(() => validateReceivePhoto(file), /Bukti Barang harus foto JPG, PNG, atau WebP maks\. 3 MB\./);
  }
  assert.equal(isShopeeFlow('SALDO SHOPEE'), true);
  assert.equal(isShopeeFlow('  saldo shopee '), true);
  assert.equal(isShopeeFlow('REIMBURSEMENT'), false);
  assert.equal(isShopeeFlow(null), false);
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

test('receive sends date and proof, maps receive errors, and downloads the saved receive name', async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const downloads: Array<{ href: string; download: string }> = [];
  let failure: string | null = null;
  const api = {} as typeof ApprovalApi;
  const source = readFileSync(new URL('../src/services/expenseApprovals.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports: api,
    require: (name: string) => {
      if (name === '@/lib/supabase') return { supabase: { rpc: async (rpcName: string, args: Record<string, unknown>) => {
        calls.push([rpcName, args]);
        if (failure) return { data: null, error: { message: failure } };
        return { data: rpcName === 'expense_approval_file' ? 'data:image/png;base64,AAAA' : true };
      } } };
      if (name === '@/lib/expenseApproval') return { validateAttachment };
      throw new Error(name);
    },
    FileReader: class {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      readAsDataURL() { this.result = 'data:image/png;base64,AAAA'; this.onload?.(); }
    },
    document: { createElement: () => {
      const link = { href: '', download: '', click() { downloads.push({ href: link.href, download: link.download }); } };
      return link;
    } },
  });
  const row = { id: 'r', revision: 2, receiveName: 'terima.png', invoiceName: 'inv.pdf', paymentName: 'pay.pdf' } as ApprovalApi.ExpenseApproval;
  await api.downloadEvidence(row, 'receive');
  const fileCall = calls.at(-1)!;
  assert.equal(fileCall[0], 'expense_approval_file');
  assert.equal((fileCall[1] as { p_kind?: string }).p_kind, 'receive');
  assert.deepEqual(downloads, [{ href: 'data:image/png;base64,AAAA', download: 'terima.png' }]);

  failure = 'RECEIVE_PROOF_REQUIRED';
  await assert.rejects(api.stepApproval(row, null, null), /Lampirkan Bukti Barang\./);
  failure = 'RECEIVE_DATE_REQUIRED';
  await assert.rejects(api.stepApproval(row, null, null), /Isi Tanggal Diterima\./);

  failure = null;
  await api.stepApproval(row, null, new File(['x'], 'terima.png', { type: 'image/png' }), '2026-12-15');
  const received = calls.at(-1)!;
  assert.equal(received[0], 'expense_approval_step_v2');
  assert.equal(received[1].p_received_date, '2026-12-15');
  assert.equal((received[1].p_attachment as { name: string }).name, 'terima.png');
  await api.stepApproval(row, ' tolak ', null);
  assert.equal(calls.at(-1)![1].p_received_date, null);
  assert.equal(calls.at(-1)![1].p_reject_reason, 'tolak');
});