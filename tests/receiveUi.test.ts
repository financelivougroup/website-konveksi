import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as warehouseNumber from '../src/lib/warehouseNumber.ts';
import ts from 'typescript';

function compile(path: string) {
  return ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
}
const source = compile('../src/services/receiveForm.ts');

function harness(results: unknown[], browser = {}) {
  const calls: [string, Record<string, unknown>][] = [];
  const exports = {} as typeof import('../src/services/receiveForm.ts');
  vm.runInNewContext(source, { ...browser, exports, URL, Blob, Uint8Array, atob, btoa, require(name: string) {
    if (name === '@/lib/warehouseNumber') return warehouseNumber;
    if (name === '@/lib/utils') return { randomUuid: () => '11111111-1111-4111-8111-111111111111' };
    if (name === '@/services/localProductionMedia') return {
      localProductionMediaEnabled: () => false,
      isLocalProductionMedia: () => false,
      loadLocalProductionMedia: async () => '',
      uploadLocalProductionMedia: async () => '',
    };
    if (name === '@/lib/supabase') return { supabase: { async rpc(method: string, args: Record<string, unknown>) {
      calls.push([method, { ...args }]);
      const data = results.shift();
      return data instanceof Error ? { error: data } : { data };
    } } };
    throw new Error(name);
  } });
  return { ...exports, calls };
}

test('Inbound keeps receipt materials in RPC order while sorting global serials across clients', async () => {
  const high = { receiptNo: 'IN/01-LVU/011226/1000', date: '2026-12-01' };
  const service = harness([[
    { receiptNo: null, material: 'Legacy' },
    { receiptNo: 'IN/02-CSC/261226/999', date: '2026-12-26', material: 'Kain' },
    { ...high, material: 'Resleting' },
    { receiptNo: 'IN/01-LVU/261226/001', material: 'Pita' },
    { ...high, material: 'Benang' },
  ]]);
  const rows = await service.fetchReceiptHistory();
  assert.deepEqual(rows.map(row => row.material), ['Resleting', 'Benang', 'Kain', 'Pita', 'Legacy']);
  assert.equal(rows[0].receiptNo, high.receiptNo);
});

const input = {
  orderId: 'order-1', revision: 2, actionKey: '11111111-1111-4111-8111-111111111111',
  final: true, lines: [], picId: '7', date: '2026-12-23',
};

test('warehouse form loads fresh employees, PIC and date through receive_stage_get', async () => {
  const data = { order: { id: 'order-1' }, materials: [], revision: 2, complete: false, final: false, employees: [{ id: 7, name: 'Budi' }], picId: '7', date: '2026-12-22' };
  const { calls, fetchReceiveStage, fetchReceiveProgress } = harness([data, data]);
  assert.deepEqual(await fetchReceiveStage('order-1'), data);
  await fetchReceiveProgress('order-1');
  assert.deepEqual(calls.map(([name]) => name), ['receive_stage_get', 'receive_progress_get']);
  assert.deepEqual(calls[0][1], { p_order_id: 'order-1' });
  await assert.rejects(fetchReceiveStage('order-2'), /tidak dapat dimuat/);
});

test('queue and history dates render as dd/mm/yyyy', () => {
  const { formatReceiveDate } = harness([]);
  assert.equal(formatReceiveDate('2026-12-23'), '23/12/2026');
  assert.equal(formatReceiveDate('2026-12-23T10:11:12Z'), '23/12/2026');
  assert.equal(formatReceiveDate(null), '—');
});

test('full receipt must land in PREPARE; partial and errors stay visible', async () => {
  const ok = harness([{ orderId: 'order-1', revision: '3', final: true, complete: true, stage: 'PREPARE' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(await ok.saveReceiveForm(undefined, input))),
    { orderId: 'order-1', revision: '3', final: true, complete: true, stage: 'PREPARE' });
  assert.deepEqual(ok.calls, [['receive_form_public_save', { p_token: null, p_input: input }]]);

  const stuck = harness([{ orderId: 'order-1', revision: '3', final: true, complete: true, stage: 'RECEIVE' }]);
  await assert.rejects(stuck.saveReceiveForm(undefined, input), /belum dipindahkan ke Prepare/);

  const partial = harness([{ orderId: 'order-1', revision: '3', final: false, complete: false, stage: 'RECEIVE' }]);
  assert.equal((await partial.saveReceiveForm(undefined, { ...input, final: false })).stage, 'RECEIVE');

  const missing = harness([new Error('MATERIAL_NOT_RECEIVED')]);
  await assert.rejects(missing.saveReceiveForm(undefined, input), /Material client belum lengkap/);
});

test('receive form shows Kebutuhan, Qty Kirim and Satuan Kirim with an active-employee dropdown', () => {
  const form = readFileSync(new URL('../src/pages/PublicReceiveForm.tsx', import.meta.url), 'utf8');
  assert.match(form, />Kebutuhan</);
  assert.match(form, />Qty Kirim</);
  assert.match(form, />Satuan Kirim</);
  assert.match(form, /data\?\.employees \?\? \[\]/);
  assert.match(form, /<Select value=\{pic\} onValueChange=\{setPic\}>/);
  assert.match(form, /employees\.map\(employee => <SelectItem/);
  assert.doesNotMatch(form, /placeholder="Nama penerima"/);
  assert.match(form, /'MATERIAL BERHASIL DITERIMA LENGKAP'/);
  assert.match(form, /'Penerimaan tersimpan\.'/);
  assert.match(form, /final: complete/);
  assert.match(form, /setCompleted\(result\.complete\)/);
});

test('queue opens the fresh stage form and formats stored dates', () => {
  const page = readFileSync(new URL('../src/pages/ReceiveBarangPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /fetchReceiveStage\(orderId\)/);
  assert.match(page, /formatReceiveDate\(entry\.lastReceivedDate\)/);
  assert.match(page, /formatReceiveDate\(line\.date/);
  assert.doesNotMatch(page, /setEntry\(item\)/);
  assert.doesNotMatch(page, /setEntry\(row as unknown as ReceiveFormData\)/);
});

test('card summary reads receive_progress_get and keeps the three shipment columns', () => {
  const panel = readFileSync(new URL('../src/components/Production/ReceivePanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /fetchReceiveProgress\(orderId\)/);
  assert.match(panel, />Kebutuhan</);
  assert.match(panel, />Qty Kirim</);
  assert.match(panel, />Satuan Kirim</);
});

test('SQL proposal gates on the exact completion message, employee list and direct PREPARE', () => {
  const sql = readFileSync(new URL('../../flow18/receive.sql', import.meta.url), 'utf8');
  assert.match(sql, /'MATERIAL_NOT_RECEIVED'/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.receive_active_employees\(\)/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.receive_stage_get\(p_order_id text\)/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.receive_progress_get\(p_order_id text\)/);
  assert.match(sql, /SET lifecycle_stage = 'PREPARE'/);
  assert.match(sql, /app\.receive_completion/);
});

test('nama penerima tampil, bukan ID karyawan yang disimpan form gudang', () => {
  const page = readFileSync(new URL('../src/pages/ReceiveBarangPage.tsx', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../src/components/Production/ReceivePanel.tsx', import.meta.url), 'utf8');
  const sql = readFileSync(new URL('../supabase/migrations/20261225104103_receive_pic_name.sql', import.meta.url), 'utf8');
  assert.match(page, /\{line\.picName \|\| line\.picId \|\| '—'\}/);
  assert.match(panel, /\{progress\.picName \|\| progress\.picId\}/);
  for (const name of ['receive_warehouse_history()', 'receive_progress_get(text)']) assert.ok(sql.includes(name), name);
});

test('only a verified warehouse save notifies this window and another tab, with order ID only', async () => {
  const window = new EventTarget();
  const local: string[] = [];
  const remote: string[] = [];
  window.addEventListener('konveksi:receive-changed', event => local.push((event as CustomEvent).detail));
  class BroadcastChannel {
    constructor(name: string) { assert.equal(name, 'konveksi:receive-changed'); }
    postMessage(id: string) { remote.push(id); }
    close() {}
  }
  const receipt = { orderId: input.orderId, revision: '3', final: true, complete: true, stage: 'PREPARE' };
  const service = harness([{ ...receipt, stage: 'RECEIVE' }, receipt], { window, CustomEvent, BroadcastChannel });
  await assert.rejects(service.saveReceiveForm(undefined, input));
  await service.saveReceiveForm(undefined, input);
  assert.deepEqual(local, [input.orderId]);
  assert.deepEqual(remote, [input.orderId]);
});

function mountSummary(active = true) {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { hidden: false });
  const timers = new Set<() => void>();
  const progress = { order: { id: input.orderId, stage: 'RECEIVE' }, complete: false,
    materials: [{ received: 310, target: 310 }, { received: 249, target: 250 }] };
  let reads = 0;
  let stage = 'RECEIVE';
  let cleanup: () => void = () => {};
  const exports = {} as typeof import('../src/components/Production/ReceivePanel.tsx');
  vm.runInNewContext(compile('../src/components/Production/ReceivePanel.tsx'), {
    exports, window, document, require(name: string) {
      if (name === 'react') return {
        useState: (initial: unknown) => [initial, () => {}],
        useEffect: (effect: () => () => void) => { cleanup = effect(); },
      };
      if (name === 'react/jsx-runtime') return { jsx: () => null };
      if (name === '@/services/receiveForm') return {
        fetchReceiveProgress: async () => { reads++; return progress; },
        watchReceipts: harness([], { window, document }).watchReceipts,
      };
      if (name === '@/services/productionOrders') return {};
      return {};
    },
  });
  Object.assign(window, { setInterval: (fn: () => void) => { timers.add(fn); return fn; }, clearInterval: (fn: () => void) => timers.delete(fn) });
  exports.ReceiveSummary({ orderId: input.orderId, onReconcile: active ? async () => { stage = 'PREPARE'; } : undefined });
  return { progress, document, window, timers, cleanup, reads: () => reads, stage: () => stage };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('open Receive reconciles saved 310/310 and 250/250 without a submit or a second mount', async () => {
  const view = mountSummary();
  await settle();
  assert.equal(view.stage(), 'RECEIVE'); // both rows saved but still short
  view.progress.materials[1].received = 250;
  view.progress.complete = true;
  view.progress.order.stage = 'PREPARE';
  view.timers.forEach(tick => tick());
  await settle();
  assert.equal(view.stage(), 'PREPARE');
  view.cleanup();
  assert.equal(view.timers.size, 0);
});

test('history reads once; hidden, unrelated and unmounted summaries do not refresh', async () => {
  for (const active of [false, true]) {
    const view = mountSummary(active);
    await settle();
    view.document.hidden = true;
    view.timers.forEach(tick => tick());
    view.document.hidden = false;
    const notify = (detail: string) => view.window.dispatchEvent(new CustomEvent('konveksi:receive-changed', { detail }));
    notify('different');
    assert.equal(view.reads(), 1);
    notify(input.orderId);
    await settle();
    view.cleanup();
    view.window.dispatchEvent(new Event('focus'));
    assert.equal(view.reads(), active ? 2 : 1);
  }
});
