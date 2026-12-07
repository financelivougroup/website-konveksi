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
  picId: 12,
  date: '2026-11-12',
  rows: [
    { color: 'Black', workCode: 'FP00013_BLK', panjangPerGelar: 2.78, jumlahGelar: 20, sisaKain: 0, notes: null },
    { color: ' Champagne ', workCode: null, panjangPerGelar: 2.78, jumlahGelar: 38, sisaKain: 1.07, notes: 'gelar pagi' },
  ],
  photos: { marker: 'marker/PO-1/marker-1-m.jpg', onFabric: null, cutResult: null },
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

const validRow = { color: 'Black', workCode: ' FP00013_BLK ', panjangPerGelar: 2.78, jumlahGelar: 20, sisaKain: 0, notes: null };

test('fetch reads gelar by order id and normalises pic id + trimmed colors', async () => {
  const { service, calls } = harness();
  const result = await service.fetchMarkerGelar('PO-1') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    orderId: 'PO-1',
    picId: '12',
    date: '2026-11-12',
    rows: [
      { color: 'Black', workCode: 'FP00013_BLK', panjangPerGelar: 2.78, jumlahGelar: 20, sisaKain: 0, notes: null },
      { color: 'Champagne', workCode: null, panjangPerGelar: 2.78, jumlahGelar: 38, sisaKain: 1.07, notes: 'gelar pagi' },
    ],
    photos: { marker: 'marker/PO-1/marker-1-m.jpg', onFabric: null, cutResult: null },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ name: 'production_marker_gelar_get', args: { p_order_id: 'PO-1' } }]);
});

test('no gelar yet is an empty record, not a fabricated row', async () => {
  const { service } = harness(() => null);
  const result = await service.fetchMarkerGelar('PO-1') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    orderId: 'PO-1', picId: null, date: null, rows: [],
    photos: { marker: null, onFabric: null, cutResult: null },
  });
});

test('save sends exactly {orderId, picId, date, rows, photos} to production_marker_gelar_save', async () => {
  const { service, calls } = harness();
  const result = await service.saveMarkerGelar({
    orderId: 'PO-1',
    picId: '12',
    date: '2026-11-12',
    rows: [validRow, { color: 'Champagne', workCode: '', panjangPerGelar: 2.78, jumlahGelar: 38, sisaKain: 1.07, notes: ' ' }],
    photos: { marker: 'marker/PO-1/marker-1-m.jpg', onFabric: 'marker/PO-1/onFabric-1-m.jpg', cutResult: null },
  }) as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'production_marker_gelar_save');
  assert.deepEqual(JSON.parse(JSON.stringify(Object.keys((calls[0].args as { p_input: object }).p_input))), ['orderId', 'picId', 'date', 'rows', 'photos']);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].args)), {
    p_input: {
      orderId: 'PO-1',
      picId: '12',
      date: '2026-11-12',
      rows: [
        { color: 'Black', workCode: 'FP00013_BLK', panjangPerGelar: 2.78, jumlahGelar: 20, sisaKain: 0, notes: null },
        { color: 'Champagne', workCode: null, panjangPerGelar: 2.78, jumlahGelar: 38, sisaKain: 1.07, notes: null },
      ],
      photos: { marker: 'marker/PO-1/marker-1-m.jpg', onFabric: 'marker/PO-1/onFabric-1-m.jpg', cutResult: null },
    },
  });
});

test('missing optional fields become nulls so the payload keys stay complete', async () => {
  const { service, calls } = harness();
  await service.saveMarkerGelar({ orderId: 'PO-1', rows: [validRow] });
  const input = (calls[0].args as { p_input: Record<string, unknown> }).p_input;
  assert.equal(input.picId, null);
  assert.equal(input.date, null);
  assert.deepEqual(JSON.parse(JSON.stringify(input.photos)), { marker: null, onFabric: null, cutResult: null });
  assert.deepEqual(JSON.parse(JSON.stringify(Object.keys(input.rows[0] as object))), ['color', 'workCode', 'panjangPerGelar', 'jumlahGelar', 'sisaKain', 'notes']);
});

test('invalid numbers, duplicate colors, bad dates and unsafe photo paths never reach the RPC', async () => {
  const cases = [
    { rows: [{ ...validRow, panjangPerGelar: 0 }] },
    { rows: [{ ...validRow, panjangPerGelar: -1 }] },
    { rows: [{ ...validRow, jumlahGelar: 0 }] },
    { rows: [{ ...validRow, sisaKain: -0.1 }] },
    { rows: [{ ...validRow, color: '  ' }] },
    { rows: [validRow, { ...validRow, color: ' black ' }] },
    { rows: [validRow], date: '12-11-2026' },
    { rows: [validRow], photos: { marker: '../etc/passwd' } },
    { rows: [validRow], photos: { onFabric: '/absolute/kain.jpg' } },
  ];
  for (const entry of cases) {
    const { service, calls } = harness();
    const result = await service.saveMarkerGelar({ orderId: 'PO-1', ...entry } as never) as { data: unknown; error: Error | null };
    assert.equal(result.data, null);
    assert.ok(result.error instanceof Error);
    assert.equal(calls.length, 0, 'invalid input must never reach the RPC');
  }
});

test('server refusal is propagated verbatim, not replaced with a generic error', async () => {
  const failure = new Error('INVALID_STATE: marker locked');
  const { service } = harness(() => null, failure);
  const result = await service.saveMarkerGelar({ orderId: 'PO-1', picId: '12', date: '2026-11-12', rows: [validRow] }) as { data: unknown; error: Error | null };
  assert.equal(result.data, null);
  assert.equal(result.error?.message, 'INVALID_STATE: marker locked');
});

test('minimal {orderId} acknowledgement is accepted; a foreign order is rejected', async () => {
  const ack = harness(() => ({ orderId: 'PO-1' }));
  const ok = await ack.service.saveMarkerGelar({ orderId: 'PO-1', picId: '12', date: '2026-11-12', rows: [validRow] }) as { data: unknown; error: unknown };
  assert.equal(ok.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify((ok.data as { rows: unknown[] }).rows)), [{
    color: 'Black', workCode: 'FP00013_BLK', panjangPerGelar: 2.78, jumlahGelar: 20, sisaKain: 0, notes: null,
  }]);

  const foreign = harness(() => saved);
  const wrong = await foreign.service.fetchMarkerGelar('PO-2') as { data: unknown; error: Error | null };
  assert.equal(wrong.data, null);
  assert.match(wrong.error?.message ?? '', /orderId/);
});

test('the three Prepare photos upload under marker/<orderId>/', () => {
  assert.match(photoSource, /export async function uploadMarkerGelarPhoto/);
  assert.match(photoSource, /`marker\/\$\{id\}\/\$\{kind\}-\$\{Date\.now\(\)\}-\$\{safeName\}`/);
  assert.match(photoSource, /logicalBucket: 'product-photos'/);
  assert.match(photoSource, /'marker' \| 'onFabric' \| 'cutResult'/);
});
