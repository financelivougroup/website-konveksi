import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const batchId = '11111111-1111-4111-8111-111111111111';
const otherBatchId = '22222222-2222-4222-8222-222222222222';
const final = { kind: 'final' };
const testing = { kind: 'testing', batchId };
const row = { id: 1, brand: 'Brand', product_id: ' P-01 ', product: 'Shirt', category: null, status_product: null, warning_stock: null };
const page = (rows: unknown[] = [row], nextCursor: unknown = null, scope: unknown = final) => ({ scope, rows, nextCursor });
type Result = { data: unknown; error: (Error & { code?: string }) | null };
function harness(replies: { data?: unknown; error?: unknown; throws?: unknown }[] = [{ data: page() }]) {
  const calls: { name: string; args: unknown }[] = [];
  const exports: Record<string, (...args: unknown[]) => Promise<Result>> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/masterProducts.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Error, require(name: string) {
    if (name === 'zod') return { z };
    if (name === '@/lib/supabase') return { supabase: {
      from() { throw new Error('Direct table access forbidden'); },
      async rpc(name: string, args: unknown) {
        calls.push({ name, args });
        const reply = replies[calls.length - 1];
        assert.ok(reply, 'Unexpected extra RPC');
        if (reply.throws) throw reply.throws;
        return { data: reply.data ?? null, error: reply.error ?? null };
      },
    } };
    throw new Error(name);
  } });
  return { service: exports, calls };
}
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test('omitted scope explicitly requests final and preserves business field values/nulls', async () => {
  const h = harness();
  assert.deepEqual(plain(await h.service.fetchPage()), { data: page(), error: null });
  assert.deepEqual(plain(h.calls), [{ name: 'master_products_read', args: { p_scope: 'final', p_batch_id: null, p_after_id: null, p_limit: 200 } }]);
  assert.deepEqual(plain((await harness().service.fetchAll()).data), [row]);
});
test('testing scope and cursor are sent literally and scope is checked', async () => {
  const h = harness([{ data: page([{ ...row, id: 9 }], null, testing) }]);
  assert.equal((await h.service.fetchPage(testing, 8)).error, null);
  assert.deepEqual(plain(h.calls[0]), { name: 'master_products_read', args: { p_scope: 'testing', p_batch_id: batchId, p_after_id: 8, p_limit: 200 } });
});
for (const scope of [null, 'testing', {}, { kind: 'unknown' }, { kind: 'testing' }, { kind: 'testing', batchId: ' '+batchId }, { kind: 'testing', batchId: 'bad' }, { kind: 'final', batchId }, { kind: 'final', actor: 'owner' }]) {
  test('malformed scope fails before RPC: '+JSON.stringify(scope), async () => {
    const h = harness();
    for (const method of ['fetchPage', 'fetchAll']) {
      const result = await h.service[method](scope);
      assert.equal(result.data, null); assert.equal(result.error?.code, 'INVALID_INPUT');
    }
    assert.equal(h.calls.length, 0);
  });
}
for (const cursor of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '1', {}]) {
  test('malformed cursor fails before RPC: '+String(cursor), async () => {
    const h = harness(); assert.equal((await h.service.fetchPage(final, cursor)).error?.code, 'INVALID_INPUT'); assert.equal(h.calls.length, 0);
  });
}
const malformed = [null, [], {}, { ...page(), extra: true }, { rows: [], nextCursor: null }, page([], null, { kind: 'final', batchId }), page([], null, testing), page([row, row]), page([{ ...row, id: 0 }]), page([{ ...row, id: Number.MAX_SAFE_INTEGER + 1 }]), page([{ ...row, id: '1' }]), page([{ ...row, brand: null }]), page([{ ...row, product_id: null }]), page([{ ...row, product: null }]), page([{ ...row, category: 4 }]), page([{ ...row, status_product: false }]), page([{ ...row, warning_stock: {} }]), page([{ ...row, extra: 'leak' }]), page([{ id: 1 }]), page([row], 2), page([], 1), page([row], 0), page([row], '1'), page([{ ...row, id: 2 }, row])];
for (const [index, bad] of malformed.entries()) {
  test('rejects malformed, mismatched or non-increasing page '+index, async () => {
    const result = await harness([{ data: bad }]).service.fetchPage();
    assert.equal(result.data, null); assert.equal(result.error?.code, 'INVALID_RPC_RESPONSE');
  });
}
test('rejects wrong testing batch and final fallback', async () => {
  for (const scope of [final, { kind: 'testing', batchId: otherBatchId }]) {
    assert.equal((await harness([{ data: page([], null, scope) }]).service.fetchPage(testing)).error?.code, 'INVALID_RPC_RESPONSE');
  }
});
test('rejects page beyond limit and rows at/before requested cursor', async () => {
  for (const reply of [page(Array.from({ length: 201 }, (_, i) => ({ ...row, id: i + 1 }))), page([row])]) {
    assert.equal((await harness([{ data: reply }]).service.fetchPage(final, 1)).error?.code, 'INVALID_RPC_RESPONSE');
  }
});
test('fetchAll sequentially walks cursors and retains testing scope on every page', async () => {
  const h = harness([{ data: page([row], 1, testing) }, { data: page([{ ...row, id: 3 }], 3, testing) }, { data: page([], null, testing) }]);
  const result = await h.service.fetchAll(testing);
  assert.equal(result.error, null); assert.deepEqual(plain(result.data), [row, { ...row, id: 3 }]);
  assert.deepEqual(plain(h.calls.map(call => call.args)), [null, 1, 3].map(cursor => ({ p_scope: 'testing', p_batch_id: batchId, p_after_id: cursor, p_limit: 200 })));
});
test('fetchAll rejects repeated cursor/duplicate rows without returning accumulated data', async () => {
  for (const reply of [page([row], 1), page([{ ...row, id: 2 }], 1), page([{ ...row, id: 2 }, row])]) {
    const h = harness([{ data: page([row], 1) }, { data: reply }]);
    const result = await h.service.fetchAll(); assert.equal(result.data, null); assert.equal(result.error?.code, 'INVALID_RPC_RESPONSE'); assert.equal(h.calls.length, 2);
  }
});
test('empty terminal page is successful', async () => {
  assert.deepEqual(plain(await harness([{ data: page([]) }]).service.fetchAll()), { data: [], error: null });
});
test('unknown, unauthorized and reset errors are preserved with no retry or fallback', async () => {
  for (const code of ['42501', 'UNKNOWN_BATCH', 'BATCH_RESET', 'PGRST202']) {
    const error = Object.assign(new Error(code), { code });
    for (const method of ['fetchPage', 'fetchAll']) {
      const h = harness([{ error }]); const result = await h.service[method](testing);
      assert.equal(result.data, null); assert.equal(result.error, error); assert.equal(h.calls.length, 1);
    }
    const h = harness([{ data: page([row], 1) }, { error }]);
    const result = await h.service.fetchAll(); assert.equal(result.data, null); assert.equal(result.error, error); assert.equal(h.calls.length, 2);
  }
});
test('thrown transport error returns no partial data and is not retried', async () => {
  const error = new Error('network failed');
  const h = harness([{ data: page([row], 1) }, { throws: error }]);
  const result = await h.service.fetchAll(); assert.equal(result.data, null); assert.equal(result.error, error); assert.equal(h.calls.length, 2);
});
