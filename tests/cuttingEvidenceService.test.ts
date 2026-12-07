import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
// Transport fixtures exercise client persistence contracts only, not authentication or RLS.
const input = { workOrderId: 'WO-1', totalCutting: 22, sisaCutting: 2, inputBy: 'Recorder', executionPic: 'Cutting operator', inputAt: '2026-11-08', locked: true, evidencePath: 'PO-1/cutting/WO-1/photo.png', executionDate: '2026-11-08', plannedQuantity: 20 };
function harness(options: { existing?: boolean; mismatch?: boolean; insertError?: boolean; readbackError?: boolean; readback?: Record<string, unknown> } = {}) {
  let reads = 0;
  let inserted: Record<string, unknown> | null = null;
  const exports: Record<string, (...args: unknown[]) => Promise<{ data: Record<string, unknown> | null; error: Error | null }>> = {};
  const row = () => ({ id: 'CR-1', work_order_id: 'WO-1', total_cutting: options.mismatch ? 99 : 22, sisa_cutting: 2, input_by: 'Recorder', execution_pic: input.executionPic, input_at: '2026-11-08', locked: true, evidence_path: input.evidencePath, execution_date: input.executionDate, planned_quantity: 20, ...(reads > 1 ? options.readback : {}) });
  const query = {
    select: () => query, eq: () => query,
    maybeSingle: async () => {
      const first = reads++ === 0;
      return { data: first && !options.existing ? null : row(), error: !first && options.readbackError ? new Error('network unavailable') : null };
    },
    single: async () => ({ data: row(), error: options.insertError ? new Error('denied') : null }),
    insert: (value: Record<string, unknown>) => { inserted = value; return query; },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/cuttingRecords.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, Error, require(name: string) {
    if (name === '@/lib/supabase') return { supabase: { from: () => query } };
    if (name === '@/lib/utils') return { generateId: async () => 'CR-1' };
    throw new Error(name);
  } });
  return { service: exports, inserted: () => inserted };
}
test('cutting persists evidence/date/plan on existing table and reads exact result', async () => {
  const h = harness();
  const result = await h.service.create(input);
  assert.equal(result.error, null);
  assert.equal(result.data?.evidencePath, input.evidencePath);
  assert.equal(result.data?.executionPic, 'Cutting operator');
  assert.equal(result.data?.inputBy, 'Recorder');
  assert.equal(h.inserted()?.execution_pic, 'Cutting operator');
  assert.equal(h.inserted()?.input_by, 'Recorder');
  assert.equal(h.inserted()?.execution_date, input.executionDate);
  assert.equal(h.inserted()?.planned_quantity, 20);
});
for (const totalCutting of [0, -1, 1.2, NaN, Infinity]) test('rejects nonpositive/noninteger actual ' + totalCutting, async () => {
  const h = harness();
  assert.ok((await h.service.create({ ...input, totalCutting })).error);
  assert.equal(h.inserted(), null);
});
test('readback transport failure warns that cutting may already be saved', async () => {
  const h = harness({ readbackError: true });
  const result = await h.service.create(input);
  assert.match(result.error?.message ?? '', /mungkin tersimpan.*muat ulang/i);
  assert.equal(result.data, null);
  assert.ok(h.inserted());
});

test('legacy cutting without execution evidence preserves recorder and omits new payload fields', async () => {
  const { executionPic, evidencePath, executionDate, plannedQuantity, ...legacy } = input;
  void executionPic; void evidencePath; void executionDate; void plannedQuantity;
  const h = harness({ readback: { execution_pic: null, evidence_path: null, execution_date: null, planned_quantity: null } });
  const result = await h.service.create(legacy);
  assert.equal(result.error, null);
  assert.equal(result.data?.executionPic, null);
  assert.equal(result.data?.inputBy, 'Recorder');
  for (const field of ['execution_pic', 'execution_date', 'planned_quantity', 'evidence_path']) assert.equal(field in h.inserted()!, false);
});

test('duplicate result is not reinserted', async () => {
  const h = harness({ existing: true });
  assert.ok((await h.service.create(input)).error);
  assert.equal(h.inserted(), null);
});
for (const options of [{ mismatch: true }, { insertError: true }, { readback: { execution_pic: 'Different operator' } }, { readback: { execution_pic: null } }, { readback: { execution_date: '2026-11-07' } }, { readback: { evidence_path: 'different.png' } }, { readback: { planned_quantity: 99 } }]) test('insert/readback failure is not success ' + JSON.stringify(options), async () => {
  const h = harness(options);
  assert.ok((await h.service.create(input)).error);
});
