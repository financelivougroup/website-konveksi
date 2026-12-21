import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const source = readFileSync(new URL('../src/services/productionOrders.ts', import.meta.url), 'utf8');
const ACTION_KEY = 'ffffffff-ffff-4fff-bfff-ffffffffffff';

function harness(responses: { data: unknown; error: unknown }[]) {
  const calls: { name: string; args: unknown }[] = [];
  const exports = {} as typeof import('../src/services/productionOrders.ts');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, Error, Object, crypto: { getRandomValues: (bytes: Uint8Array) => bytes.fill(255) }, require: (name: string) => {
      if (name === 'zod') return { z };
      if (name === '@/services/productPhotos') return { productPhotoUrl: () => null };
      if (name === '@/lib/supabase') return { supabase: { rpc: async (name: string, args: unknown) => {
        calls.push({ name, args });
        assert.ok(responses.length, `unexpected RPC ${name}`);
        return responses.shift();
      } } };
      throw new Error(`Unexpected import ${name}`);
    },
  });
  return { service: exports, calls };
}
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test('stage map reads the deployed states RPC and returns the plain object verbatim', async () => {
  const h = harness([{ data: { 'order-1': 'PREPARE', 'order-2': 'REQUEST', 'order-3': 'DELIVERY', 'order-4': 'COMPLETED' }, error: null }]);
  assert.deepEqual(plain(await h.service.fetchLifecycleStages()), { data: { 'order-1': 'PREPARE', 'order-2': 'REQUEST', 'order-3': 'DELIVERY', 'order-4': 'COMPLETED' }, error: null });
  assert.deepEqual(plain(h.calls), [{ name: 'production_lifecycle_states' }]);
});

test('stage map rejects non-objects and unknown stages instead of silently emptying every lane', async () => {
  for (const data of [null, [], 'PREPARE', 7, true, { 'order-1': 'SHIPPED' }, { 'order-1': null }, { '  ': 'REQUEST' }, { 'order-1': 'prepare' }]) {
    const h = harness([{ data, error: null }]);
    const result = await h.service.fetchLifecycleStages();
    assert.equal(result.data, null, JSON.stringify(data));
    assert.match(result.error?.message ?? '', /Invalid production lifecycle states response/);
  }
});

test('stage map propagates the RPC error unchanged', async () => {
  const error = new Error('permission denied for function production_lifecycle_states');
  const result = await harness([{ data: null, error }]).service.fetchLifecycleStages();
  assert.equal(result.error, error);
  assert.equal(result.data, null);
});

test('advance forwards exact p_input with a getRandomValues UUID action key', async () => {
  const h = harness([{ data: { actionKey: ACTION_KEY, orderId: 'order-1', fromStage: 'REQUEST', stage: 'PREPARE' }, error: null }]);
  assert.deepEqual(plain(await h.service.advanceLifecycle({ orderId: 'order-1', target: 'PREPARE', expectedStage: 'REQUEST' })), {
    data: { stage: 'PREPARE' }, error: null,
  });
  assert.deepEqual(plain(h.calls), [{ name: 'production_lifecycle_advance', args: { p_input: {
    actionKey: ACTION_KEY, orderId: 'order-1', target: 'PREPARE', expectedStage: 'REQUEST',
  } } }]);
});

test('expectedStage is optional and never invented for a caller that omitted it', async () => {
  const h = harness([{ data: { stage: 'CUTTING' }, error: null }]);
  assert.equal((await h.service.advanceLifecycle({ orderId: 'order-1', target: 'CUTTING' })).data?.stage, 'CUTTING');
  assert.equal('expectedStage' in (h.calls[0].args as { p_input: Record<string, unknown> }).p_input, false);
});

test('malformed input stops before any RPC', async () => {
  const h = harness([]);
  for (const input of [
    { orderId: '', target: 'PREPARE' as const },
    { orderId: '   ', target: 'PREPARE' as const },
    { orderId: 'order-1', target: 'DELIVERY' as unknown as 'PREPARE' },
    { orderId: 'order-1', target: 'PROGRESS' as unknown as 'PREPARE' },
    { orderId: 'order-1', target: 'PREPARE' as const, expectedStage: 'SHIPPED' },
    { orderId: 'order-1', target: 'PREPARE' as const, expectedStage: 'DELIVERY' },
  ]) {
    const result = await h.service.advanceLifecycle(input);
    assert.equal(result.data, null, JSON.stringify(input));
    assert.ok(result.error, JSON.stringify(input));
  }
  assert.equal(h.calls.length, 0);
});

test('server refusal reaches the caller; a stage-less success is not treated as done', async () => {
  const refusal = new Error('INCOMPLETE_PLANS');
  const refused = await harness([{ data: null, error: refusal }]).service.advanceLifecycle({ orderId: 'order-1', target: 'PREPARE', expectedStage: 'REQUEST' });
  assert.equal(refused.error, refusal);
  assert.equal(refused.data, null);

  for (const data of [null, {}, { stage: 'SHIPPED' }, { stage: 'DELIVERY' }, { stage: null }, 'PREPARE']) {
    const result = await harness([{ data, error: null }]).service.advanceLifecycle({ orderId: 'order-1', target: 'PREPARE' });
    assert.equal(result.data, null, JSON.stringify(data));
    assert.match(result.error?.message ?? '', /outcome unverified/);
  }
});

test('the action key never relies on crypto.randomUUID', () => {
  assert.doesNotMatch(source, /crypto\.randomUUID\s*\(/);
  assert.match(source, /getRandomValues\(new Uint8Array\(16\)\)/);
});
