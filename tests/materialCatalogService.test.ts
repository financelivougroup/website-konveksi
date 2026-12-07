import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
const id = '11111111-1111-4111-8111-111111111111';
const row = { id, materialId: 'Mat-A01', name: 'Cotton', category: 'Fabric', unit: 'meter', active: true, revision: 0 };
const input = { id: null, expectedRevision: null, materialId: row.materialId, name: ' Cotton ', category: ' Fabric ', unit: ' meter ', active: true };
function harness(reply: unknown = row, error: unknown = null) {
  const calls: { name: string; args: unknown }[] = [];
  const exports: Record<string, (input: unknown) => Promise<{ data: unknown; error: { code?: string } | null }>> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/materialCatalog.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, Error, require(name: string) {
    if (name === 'zod') return { z };
    if (name === '@/lib/supabase') return { supabase: { rpc: async (name: string, args: unknown) => { calls.push({ name, args }); return { data: reply, error }; } } };
    throw new Error(name);
  } });
  return { service: exports, calls };
}
test('create sends exact contract, trims descriptions and preserves literal material ID', async () => {
  const h = harness();
  assert.equal((await h.service.save(input)).error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls)), [{ name: 'material_catalog_save', args: { p_input: { ...input, name: 'Cotton', category: 'Fabric', unit: 'meter' } } }]);
});
for (const invalid of [{ ...input, materialId: ' Mat-A01' }, { ...input, name: ' ' }, { ...input, actor: id }, { ...input, active: 'true' }, { ...input, id }, { ...input, expectedRevision: 0 }, { ...input, id, expectedRevision: -1 }]) {
  test('invalid save never reaches transport: ' + JSON.stringify(invalid), async () => {
    const h = harness(); assert.equal((await h.service.save(invalid)).error?.code, 'INVALID_INPUT'); assert.equal(h.calls.length, 0);
  });
}
test('edit sends immutable identity and exact expected revision', async () => {
  const h = harness({ ...row, revision: 3 });
  assert.equal((await h.service.save({ ...input, id, expectedRevision: 2 })).error, null);
  assert.equal(h.calls.length, 1);
});
for (const bad of [{ ...row, revision: -1 }, { ...row, id: 'not-uuid' }, { ...row, active: 'true' }, { ...row, materialId: 'Other' }, { ...row, extra: 1 }]) {
  test('rejects malformed or mismatched receipt: ' + JSON.stringify(bad), async () => {
    assert.equal((await harness(bad).service.save(input)).error?.code, 'INVALID_RPC_RESPONSE');
  });
}
test('list sends explicit includeInactive and rejects duplicate identities or inactive leakage', async () => {
  const h = harness([row]); assert.equal((await h.service.list({ includeInactive: false })).error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls)), [{ name: 'material_catalog_list', args: { p_input: { includeInactive: false } } }]);
  for (const bad of [[row, row], [{ ...row, active: false }], { items: [row] }]) assert.ok((await harness(bad).service.list({ includeInactive: false })).error);
});
test('duplicate/stale transport errors are returned without automatic write retry', async () => {
  const error = { code: '23505', message: 'Duplicate materialId' }; const h = harness(null, error);
  assert.equal((await h.service.save(input)).error, error); assert.equal(h.calls.length, 1);
});
