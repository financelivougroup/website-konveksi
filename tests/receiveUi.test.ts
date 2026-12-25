import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function compile(path: string) {
  return ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
}
const source = compile('../src/services/receiveForm.ts');

function harness(results: unknown[]) {
  const calls: [string, Record<string, unknown>][] = [];
  const exports = {} as typeof import('../src/services/receiveForm.ts');
  vm.runInNewContext(source, { exports, URL, Blob, Uint8Array, atob, btoa, require(name: string) {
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
