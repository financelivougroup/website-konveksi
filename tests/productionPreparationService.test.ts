import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
const id = '11111111-1111-4111-8111-111111111111';
const blank = { ready: false, picId: null, date: null, evidenceRef: null };
const readiness = { fabric: blank, material: blank, marker: blank };
const record = { orderId: 'PO-1', revision: 1, snapshot: null, readiness, marker: null, plans: [{ variationId: id, color: 'Black', size: 'M', plannedQuantity: 20 }] };
function harness(reply: (name: string) => unknown = () => record, rpcError: unknown = null) {
  const calls: { name: string; args: unknown }[] = [];
  const exports: Record<string, (...args: unknown[]) => unknown> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/productionPreparation.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, Error, Date, require(name: string) {
    if (name === 'zod') return { z };
    if (name === '@/lib/supabase') return { supabase: { rpc: async (name: string, args: unknown) => { calls.push({ name, args }); return { data: reply(name), error: rpcError }; } } };
    throw new Error(name);
  } });
  return { service: exports, calls };
}
const input = { orderId: 'PO-1', expectedRevision: 0, readiness, marker: null };
test('save validates exact target/revision and reads back with p_input', async () => {
  const { service, calls } = harness();
  assert.deepEqual(JSON.parse(JSON.stringify(await service.save(input))), record);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    { name: 'production_preparation_save', args: { p_input: input } },
    { name: 'production_preparation_get', args: { p_input: { orderId: 'PO-1' } } },
  ]);
});
test('editor allowance maps explicitly to backend and round trips', () => {
  const { service } = harness();
  const editor = { lengthMetres: 10, widthMetres: 1.5, layers: 2, allowanceMetresPerLayer: 0.2, wastePercent: 5, composition: [{ variationId: id, piecesPerLayer: 10 }] };
  const payload = service.markerToPayload(editor) as Record<string, unknown>;
  assert.equal(payload.allowanceMetres, 0.2);
  assert.equal('allowanceMetresPerLayer' in payload, false);
  assert.deepEqual(JSON.parse(JSON.stringify(service.markerToEditor(payload))), editor);
});
for (const change of [{ ...record, orderId: 'other' }, { ...record, revision: 2 }, { ...record, unknown: true }]) test('mismatched receipt fails closed ' + JSON.stringify(change), async () => {
  const { service } = harness(() => change);
  await assert.rejects(async () => service.save(input));
});
test('changed readback is not success', async () => {
  const { service } = harness(name => name.endsWith('_get') ? { ...record, revision: 2 } : record);
  await assert.rejects(async () => service.save(input), /readback/);
});
test('ready without accountable metadata never calls transport', async () => {
  const { service, calls } = harness();
  await assert.rejects(async () => service.save({ ...input, readiness: { ...readiness, fabric: { ...blank, ready: true } } }));
  assert.equal(calls.length, 0);
});
test('wrong marker field is rejected rather than silently stripped', async () => {
  const { service, calls } = harness();
  await assert.rejects(async () => service.save({ ...input, marker: { allowanceMetresPerLayer: 1 } }));
  assert.equal(calls.length, 0);
});
test('names-only sampling snapshot lines accept null or omitted quantity', async () => {
  const snapshot = {
    source: { clientId: '1', requestId: id, attemptId: id, bomRevision: 1 },
    sampleCode: 'SMP-1', requestRevision: 1, materialSource: 'CLIENT',
    lines: [
      { id: 'a', materialId: 'Katun', quantity: null, unit: 'm' },
      { id: 'b', materialId: 'Label', unit: 'pcs' },
    ],
    confirmation: { recordedBy: id, recordedAt: '2026-01-01T00:00:00+00:00', clientReportedDate: '2026-01-01', note: 'ok', evidenceRef: null },
  };
  const { service } = harness(() => ({ ...record, snapshot }));
  const result = await service.get('PO-1') as { snapshot: { lines: unknown[] } };
  assert.equal(result.snapshot.lines.length, 2);
});

test('backend unavailable remains an error, not fixture fallback', async () => {
  const failure = { code: 'PGRST202', message: 'RPC not deployed' };
  const { service } = harness(() => null, failure);
  await assert.rejects(async () => service.get('PO-1'), error => error === failure);
});
test('detail integrates Preparation in New and Progress without fake result', () => {
  const detail = readFileSync(new URL('../src/components/Production/KanbanCardDetail.tsx', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
  assert.match(detail, /preparationContent/);
  assert.match(page, /<PreparationPanel/);
  assert.match(page, /<CuttingEvidenceDialog/);
  assert.match(page, /item\.variationId === wo\.sourceVariationId/);
  assert.doesNotMatch(page, /evidencePath:\s*['"]https?:/);
});
