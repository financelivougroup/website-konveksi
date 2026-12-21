import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const source = readFileSync(new URL('../src/services/productionOrders.ts', import.meta.url), 'utf8');
const photoSource = readFileSync(new URL('../src/services/productPhotos.ts', import.meta.url), 'utf8');

const markerA = '11111111-1111-4111-8111-111111111111';
const markerB = '22222222-2222-4222-8222-222222222222';
const markerC = '33333333-3333-4333-8333-333333333333';

const saved = {
  orderId: 'PO-1',
  rows: [
    {
      markerId: markerA, color: 'Black', workCode: ' FP1 ', ownerOrderId: 'PO-1', isOwner: true,
      quantityM: 0, status: 'RETURNED', photoPath: null, picId: 12, date: '2026-11-12', notes: ' ok ',
    },
    {
      markerId: markerB, color: ' Champagne ', workCode: null, ownerOrderId: 'PO-2', isOwner: false,
      quantityM: 1.17, status: 'KEPT', photoPath: 'marker-remnants/PO-1/Champagne-1-kain.jpg',
      picId: null, date: null, notes: null,
    },
    {
      markerId: markerC, color: 'Ivory', workCode: null, ownerOrderId: 'PO-1', isOwner: true,
      quantityM: 0, status: null, photoPath: null, picId: null, date: null, notes: null,
    },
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

test('fetch reads remnants for every followed marker, including shared read-only rows', async () => {
  const { service, calls } = harness();
  const result = await service.fetchMarkerRemnants('PO-1') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    orderId: 'PO-1',
    rows: [
      {
        markerId: markerA, color: 'Black', workCode: 'FP1', ownerOrderId: 'PO-1', isOwner: true,
        quantityM: 0, status: 'RETURNED', photoPath: null, picId: '12', date: '2026-11-12', notes: 'ok',
      },
      {
        markerId: markerB, color: 'Champagne', workCode: null, ownerOrderId: 'PO-2', isOwner: false,
        quantityM: 1.17, status: 'KEPT', photoPath: 'marker-remnants/PO-1/Champagne-1-kain.jpg',
        picId: null, date: null, notes: null,
      },
      {
        markerId: markerC, color: 'Ivory', workCode: null, ownerOrderId: 'PO-1', isOwner: true,
        quantityM: 0, status: null, photoPath: null, picId: null, date: null, notes: null,
      },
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

test('save sends {orderId, rows} with markerId, quantityM, status and normalized metadata', async () => {
  const { service, calls } = harness();
  const result = await service.saveMarkerRemnants({
    orderId: 'PO-1',
    rows: [
      { markerId: markerA, quantityM: 0, status: 'RETURNED', photoPath: null },
      {
        markerId: markerB, quantityM: 1.17, status: 'KEPT',
        photoPath: ' marker-remnants/PO-1/Champagne-1-kain.jpg ',
        picId: 12, date: '2026-11-12', notes: ' sisa ',
      },
    ],
  }) as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'production_marker_remnants_save');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].args)), {
    p_input: {
      orderId: 'PO-1',
      rows: [
        { markerId: markerA, quantityM: 0, status: 'RETURNED', photoPath: null, picId: null, date: null, notes: null },
        {
          markerId: markerB, quantityM: 1.17, status: 'KEPT',
          photoPath: 'marker-remnants/PO-1/Champagne-1-kain.jpg',
          picId: '12', date: '2026-11-12', notes: 'sisa',
        },
      ],
    },
  });
  assert.deepEqual(Object.keys((calls[0].args as { p_input: object }).p_input), ['orderId', 'rows']);
  assert.deepEqual(Object.keys(((calls[0].args as { p_input: { rows: object[] } }).p_input.rows[0])), [
    'markerId', 'quantityM', 'status', 'photoPath', 'picId', 'date', 'notes',
  ]);
});

test('PENDING status, invalid marker ids, negative quantity, duplicates and unsafe paths are rejected locally', async () => {
  const cases: unknown[][] = [
    [{ markerId: markerA, quantityM: 1, status: 'PENDING' }],
    [{ markerId: markerA, quantityM: 1, status: 'BLAH' }],
    [{ markerId: markerA, quantityM: -0.01, status: 'RETURNED' }],
    [{ markerId: markerA, quantityM: Number.NaN, status: 'RETURNED' }],
    [{ markerId: '', quantityM: 1, status: 'RETURNED' }],
    [{ markerId: 'bukan-uuid', quantityM: 1, status: 'RETURNED' }],
    [{ markerId: markerA, quantityM: 1, status: 'RETURNED' }, { markerId: markerA, quantityM: 2, status: 'KEPT' }],
    [{ markerId: markerA, quantityM: 1, status: 'RETURNED', photoPath: '../etc/passwd' }],
    [{ markerId: markerA, quantityM: 1, status: 'RETURNED', photoPath: '/absolute/kain.jpg' }],
    [{ markerId: markerA, quantityM: 1, status: 'RETURNED', photoPath: 'a\\b.jpg' }],
    [{ markerId: markerA, color: 'Black', yards: 1, status: 'RETURNED' }],
  ];
  for (const rows of cases) {
    const { service, calls } = harness();
    const result = await service.saveMarkerRemnants({ orderId: 'PO-1', rows } as never) as { data: unknown; error: Error | null };
    assert.equal(result.data, null);
    assert.ok(result.error instanceof Error);
    assert.equal(calls.length, 0, 'invalid rows must never reach the RPC');
  }
});

test('duplicate marker ids in the response are rejected', async () => {
  const duplicate = { orderId: 'PO-1', rows: [saved.rows[0], { ...saved.rows[0], color: 'Duplicate' }] };
  const { service } = harness(() => duplicate);
  const result = await service.fetchMarkerRemnants('PO-1') as { data: unknown; error: Error | null };
  assert.equal(result.data, null);
  assert.ok(result.error instanceof Error);
});

test('server refusal is propagated verbatim, not replaced with a generic error', async () => {
  const failure = new Error('INVALID_STATE: marker locked');
  const { service } = harness(() => null, failure);
  const result = await service.saveMarkerRemnants({
    orderId: 'PO-1', rows: [{ markerId: markerA, quantityM: 1, status: 'RETURNED' }],
  }) as { data: unknown; error: Error | null };
  assert.equal(result.data, null);
  assert.equal(result.error?.message, 'INVALID_STATE: marker locked');
});

test('minimal {orderId} acknowledgement is accepted; a foreign order is not', async () => {
  const ack = harness(() => ({ orderId: 'PO-1' }));
  const ok = await ack.service.saveMarkerRemnants({
    orderId: 'PO-1', rows: [{ markerId: markerA, quantityM: 1, status: 'RETURNED' }],
  }) as { data: unknown; error: unknown };
  assert.equal(ok.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(ok.data)), { orderId: 'PO-1', rows: [] });

  const foreign = harness(() => saved);
  const wrong = await foreign.service.fetchMarkerRemnants('PO-2') as { data: unknown; error: Error | null };
  assert.equal(wrong.data, null);
  assert.match(wrong.error?.message ?? '', /orderId/);
});

test('remnant photo upload stays under marker-remnants/<orderId>/', () => {
  assert.match(photoSource, /export async function uploadMarkerRemnantPhoto/);
  assert.match(photoSource, /`marker-remnants\/\$\{orderId\.trim\(\)\}\//);
  assert.match(photoSource, /logicalBucket: 'product-photos'/);
});
