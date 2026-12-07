import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const source = readFileSync(new URL('../src/services/productionOrders.ts', import.meta.url), 'utf8');
const photoSource = readFileSync(new URL('../src/services/productPhotos.ts', import.meta.url), 'utf8');

const saved = {
  orderId: 'PO-1',
  rows: [
    { color: 'Black', yards: 0, photoPath: null },
    { color: ' Champagne ', yards: 1.17, photoPath: 'marker-remnants/PO-1/Champagne-1-kain.jpg' },
  ],
};

function harness(reply: (name: string) => unknown = () => saved, rpcError: unknown = null) {
  const calls: { name: string; args: unknown }[] = [];
  const exports: Record<string, (...args: unknown[]) => unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    {
      exports,
      Error,
      require(name: string) {
        if (name === 'zod') return { z };
        if (name === '@/lib/supabase') {
          return { supabase: { rpc: async (rpcName: string, args: unknown) => { calls.push({ name: rpcName, args }); return { data: reply(rpcName), error: rpcError }; } } };
        }
        if (name === '@/services/productPhotos') {
          return {
            productPhotoUrl: (path: string | null) => (path ? `url:${path}` : null),
            removeProductPhotoByPath: async () => ({ error: null }),
            uploadVariationPhoto: async () => ({ filePath: 'unused', error: null }),
          };
        }
        throw new Error(name);
      },
    },
  );
  return { service: exports, calls };
}

test('fetch reads remnants by order id and trims the returned colors', async () => {
  const { service, calls } = harness();
  const result = await service.fetchMarkerRemnants('PO-1') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    orderId: 'PO-1',
    rows: [
      { color: 'Black', yards: 0, photoPath: null },
      { color: 'Champagne', yards: 1.17, photoPath: 'marker-remnants/PO-1/Champagne-1-kain.jpg' },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ name: 'production_marker_remnants_get', args: { p_order_id: 'PO-1' } }]);
});

test('no remnants yet is empty rows, not a fabricated row', async () => {
  const { service } = harness(() => null);
  const result = await service.fetchMarkerRemnants('PO-1') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { orderId: 'PO-1', rows: [] });
});

test('save sends exactly {orderId, rows} to production_marker_remnants_save', async () => {
  const { service, calls } = harness();
  const result = await service.saveMarkerRemnants({
    orderId: 'PO-1',
    rows: [
      { color: ' Black ', yards: 0, photoPath: null },
      { color: 'Champagne', yards: 1.17, photoPath: 'marker-remnants/PO-1/Champagne-1-kain.jpg' },
    ],
  }) as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'production_marker_remnants_save');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].args)), {
    p_input: {
      orderId: 'PO-1',
      rows: [
        { color: 'Black', yards: 0, photoPath: null },
        { color: 'Champagne', yards: 1.17, photoPath: 'marker-remnants/PO-1/Champagne-1-kain.jpg' },
      ],
    },
  });
  assert.deepEqual(Object.keys((calls[0].args as { p_input: object }).p_input), ['orderId', 'rows']);
});

test('negative yards, blank colors, duplicates and unsafe paths are rejected locally', async () => {
  for (const rows of [
    [{ color: 'Black', yards: -0.01, photoPath: null }],
    [{ color: '  ', yards: 1, photoPath: null }],
    [{ color: 'Black', yards: 1, photoPath: null }, { color: ' black ', yards: 2, photoPath: null }],
    [{ color: 'Black', yards: 1, photoPath: '../etc/passwd' }],
    [{ color: 'Black', yards: 1, photoPath: '/absolute/kain.jpg' }],
    [{ color: 'Black', yards: 1, photoPath: 'a\\\\b.jpg' }],
    [{ color: 'Black', yards: Number.NaN, photoPath: null }],
  ]) {
    const { service, calls } = harness();
    const result = await service.saveMarkerRemnants({ orderId: 'PO-1', rows }) as { data: unknown; error: Error | null };
    assert.equal(result.data, null);
    assert.ok(result.error instanceof Error);
    assert.equal(calls.length, 0, 'invalid rows must never reach the RPC');
  }
});

test('server refusal is propagated verbatim, not replaced with a generic error', async () => {
  const failure = new Error('INVALID_STATE: marker locked');
  const { service } = harness(() => null, failure);
  const result = await service.saveMarkerRemnants({
    orderId: 'PO-1', rows: [{ color: 'Black', yards: 1, photoPath: null }],
  }) as { data: unknown; error: Error | null };
  assert.equal(result.data, null);
  assert.equal(result.error?.message, 'INVALID_STATE: marker locked');
});

test('minimal {orderId} acknowledgement is accepted; a foreign order is not', async () => {
  const ack = harness(() => ({ orderId: 'PO-1' }));
  const ok = await ack.service.saveMarkerRemnants({ orderId: 'PO-1', rows: [{ color: 'Black', yards: 1, photoPath: null }] }) as { data: unknown; error: unknown };
  assert.equal(ok.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify((ok.data as { rows: unknown[] }).rows)), [{ color: 'Black', yards: 1, photoPath: null }]);

  const foreign = harness(() => ({ orderId: 'PO-1', rows: [...saved.rows] }));
  const wrong = await foreign.service.fetchMarkerRemnants('PO-2') as { data: unknown; error: Error | null };
  assert.equal(wrong.data, null);
  assert.match(wrong.error?.message ?? '', /orderId/);
});

test('remnant photo upload stays under marker-remnants/<orderId>/', () => {
  assert.match(photoSource, /export async function uploadMarkerRemnantPhoto/);
  assert.match(photoSource, /`marker-remnants\/\$\{orderId\.trim\(\)\}\//);
  assert.match(photoSource, /logicalBucket: 'product-photos'/);
});
