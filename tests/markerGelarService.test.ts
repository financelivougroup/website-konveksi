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

const saved = {
  orderId: 'PO-1',
  picId: 12,
  date: '2026-11-12',
  rows: [
    {
      color: 'Black', workCode: 'FP00013_BLK', panjangPerGelar: 2.78, jumlahGelar: 20, sisaKain: 0, notes: null,
      markerId: markerA, ownerOrderId: 'PO-1', isOwner: true, pcsPerGelar: 3, totalPcsPerGelar: 4, metresPerPiece: 0.695,
      members: [
        { orderId: 'PO-1', product: 'Dress', clientProductionCode: 'C1', pcsPerGelar: 3 },
        { orderId: 'PO-2', product: 'Blouse', clientProductionCode: 'C2', pcsPerGelar: 1 },
      ],
    },
    {
      color: ' Champagne ', workCode: null, panjangPerGelar: 2.78, jumlahGelar: 38, sisaKain: 1.07, notes: 'gelar pagi',
      markerId: markerB, ownerOrderId: 'PO-2', isOwner: false, pcsPerGelar: 2, totalPcsPerGelar: 5, metresPerPiece: 0.556,
      members: [
        { orderId: 'PO-2', product: 'Shirt', clientProductionCode: null, pcsPerGelar: 3 },
        { orderId: 'PO-1', product: 'Dress', clientProductionCode: 'C1', pcsPerGelar: 2 },
      ],
    },
  ],
  photos: { marker: 'marker/PO-1/marker-1-m.jpg', onFabric: null, cutResult: null },
};

const summary = {
  orderId: 'PO-1',
  hasReceipt: true,
  unknownUnits: false,
  receivedM: 120.5,
  consumedM: 80.25,
  remnantM: 10,
  returnedM: 6,
  keptM: 4,
  pendingM: 0,
  balanceM: 30.25,
  receipts: [{ material: ' Cotton ', qty: 100, unit: 'm', qtyM: 100 }],
  markers: [{ markerId: markerA, color: ' Black ', workCode: ' FP00013_BLK ', consumedM: 80.25, remnantM: 10, status: 'RETURNED' }],
};

interface TableQuery { table: string; select?: string; orderColumn?: string; ascending?: boolean }

function harness(
  reply: (name: string) => unknown = () => saved,
  rpcError: unknown = null,
  tableRows: unknown[] = [],
) {
  const calls: { name: string; args: unknown }[] = [];
  const tableQueries: TableQuery[] = [];
  const exports: Record<string, (...args: unknown[]) => unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    {
      exports,
      Error,
      require(name: string) {
        if (name === 'zod') return { z };
        if (name === '@/lib/supabase') {
          return {
            supabase: {
              rpc: async (rpcName: string, args: unknown) => { calls.push({ name: rpcName, args }); return { data: reply(rpcName), error: rpcError }; },
              from: (table: string) => {
                const query: TableQuery = { table };
                const builder = {
                  select(columns: string) { query.select = columns; return builder; },
                  order(column: string, options: { ascending: boolean }) {
                    query.orderColumn = column;
                    query.ascending = options.ascending;
                    tableQueries.push(query);
                    return Promise.resolve({ data: tableRows, error: null });
                  },
                };
                return builder;
              },
            },
          };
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
  return { service: exports, calls, tableQueries };
}

const validRow = {
  color: 'Black', workCode: ' FP00013_BLK ', panjangPerGelar: 2.78, jumlahGelar: 20, notes: null, markerId: markerA,
};

test('fetch reads gelar by order id and keeps shared marker metadata', async () => {
  const { service, calls } = harness();
  const result = await service.fetchMarkerGelar('PO-1') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    orderId: 'PO-1',
    picId: '12',
    date: '2026-11-12',
    rows: [
      {
        color: 'Black', workCode: 'FP00013_BLK', panjangPerGelar: 2.78, jumlahGelar: 20, sisaKain: 0, notes: null,
        markerId: markerA, ownerOrderId: 'PO-1', isOwner: true, pcsPerGelar: 3, totalPcsPerGelar: 4, metresPerPiece: 0.695,
        members: [
          { orderId: 'PO-1', product: 'Dress', clientProductionCode: 'C1', pcsPerGelar: 3 },
          { orderId: 'PO-2', product: 'Blouse', clientProductionCode: 'C2', pcsPerGelar: 1 },
        ],
      },
      {
        color: 'Champagne', workCode: null, panjangPerGelar: 2.78, jumlahGelar: 38, sisaKain: 1.07, notes: 'gelar pagi',
        markerId: markerB, ownerOrderId: 'PO-2', isOwner: false, pcsPerGelar: 2, totalPcsPerGelar: 5, metresPerPiece: 0.556,
        members: [
          { orderId: 'PO-2', product: 'Shirt', clientProductionCode: null, pcsPerGelar: 3 },
          { orderId: 'PO-1', product: 'Dress', clientProductionCode: 'C1', pcsPerGelar: 2 },
        ],
      },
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

test('save sends markerId for own rows and pcsPerGelar/sharedWith only for shared rows', async () => {
  const { service, calls } = harness();
  const result = await service.saveMarkerGelar({
    orderId: 'PO-1',
    picId: '12',
    date: '2026-11-12',
    rows: [
      validRow,
      {
        color: 'Champagne', workCode: '', panjangPerGelar: 2.78, jumlahGelar: 38, notes: ' ', markerId: null,
        pcsPerGelar: 3, sharedWith: [{ orderId: ' PO-2 ', pcsPerGelar: 1.5 }],
      },
    ],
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
        { color: 'Black', workCode: 'FP00013_BLK', panjangPerGelar: 2.78, jumlahGelar: 20, notes: null, markerId: markerA },
        {
          color: 'Champagne', workCode: null, panjangPerGelar: 2.78, jumlahGelar: 38, notes: null, markerId: null,
          pcsPerGelar: 3, sharedWith: [{ orderId: 'PO-2', pcsPerGelar: 1.5 }],
        },
      ],
      photos: { marker: 'marker/PO-1/marker-1-m.jpg', onFabric: 'marker/PO-1/onFabric-1-m.jpg', cutResult: null },
    },
  });
});

test('missing optional fields become nulls; non-shared rows omit pcsPerGelar/sharedWith/sisaKain', async () => {
  const { service, calls } = harness();
  await service.saveMarkerGelar({ orderId: 'PO-1', rows: [validRow] });
  const input = (calls[0].args as { p_input: Record<string, unknown> }).p_input;
  assert.equal(input.picId, null);
  assert.equal(input.date, null);
  assert.deepEqual(JSON.parse(JSON.stringify(input.photos)), { marker: null, onFabric: null, cutResult: null });
  const rows = input.rows as Record<string, unknown>[];
  assert.deepEqual(JSON.parse(JSON.stringify(Object.keys(rows[0]))), ['color', 'workCode', 'panjangPerGelar', 'jumlahGelar', 'notes', 'markerId']);
  assert.equal(rows[0].markerId, markerA);
});

test('invalid numbers, duplicate colors, bad dates, unsafe photo paths and shared rules never reach the RPC', async () => {
  const cases = [
    { rows: [{ ...validRow, panjangPerGelar: 0 }] },
    { rows: [{ ...validRow, panjangPerGelar: -1 }] },
    { rows: [{ ...validRow, jumlahGelar: 0 }] },
    { rows: [{ ...validRow, color: '  ' }] },
    { rows: [validRow, { ...validRow, color: ' black ' }] },
    { rows: [{ ...validRow, sisaKain: 1 }] },
    { rows: [{ ...validRow, markerId: 'bukan-uuid' }] },
    { rows: [{ ...validRow, pcsPerGelar: 3, sharedWith: [{ orderId: 'PO-2', pcsPerGelar: 0 }] }] },
    { rows: [{ ...validRow, pcsPerGelar: 3, sharedWith: [{ orderId: ' PO-1 ', pcsPerGelar: 1 }] }] },
    { rows: [{ ...validRow, sharedWith: [{ orderId: 'PO-2', pcsPerGelar: 1 }] }] },
    { rows: [{ ...validRow, pcsPerGelar: 0, sharedWith: [{ orderId: 'PO-2', pcsPerGelar: 1 }] }] },
    { rows: [{ ...validRow, pcsPerGelar: 3, sharedWith: [{ orderId: 'PO-2', pcsPerGelar: 1 }, { orderId: ' PO-2 ', pcsPerGelar: 2 }] }] },
    { rows: [{ ...validRow, pcsPerGelar: 3, sharedWith: [{ orderId: '', pcsPerGelar: 1 }] }] },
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
  assert.deepEqual(JSON.parse(JSON.stringify((ok.data as { rows: unknown[] }).rows)), []);

  const foreign = harness(() => saved);
  const wrong = await foreign.service.fetchMarkerGelar('PO-2') as { data: unknown; error: Error | null };
  assert.equal(wrong.data, null);
  assert.match(wrong.error?.message ?? '', /orderId/);
});

test('summary reads production_material_client_summary and trims colors/notes strictly', async () => {
  const { service, calls } = harness(() => summary);
  const result = await service.fetchMaterialClientSummary('PO-1') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    orderId: 'PO-1',
    hasReceipt: true,
    unknownUnits: false,
    receivedM: 120.5,
    consumedM: 80.25,
    remnantM: 10,
    returnedM: 6,
    keptM: 4,
    pendingM: 0,
    balanceM: 30.25,
    receipts: [{ material: 'Cotton', qty: 100, unit: 'm', qtyM: 100 }],
    markers: [{ markerId: markerA, color: 'Black', workCode: 'FP00013_BLK', consumedM: 80.25, remnantM: 10, status: 'RETURNED' }],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ name: 'production_material_client_summary', args: { p_order_id: 'PO-1' } }]);

  for (const bad of [
    { ...summary, orderId: 'PO-2' },
    { ...summary, extra: true },
    { ...summary, receipts: [{ material: 'Cotton', qty: 1, unit: 'm' }] },
    { ...summary, hasReceipt: 'yes' },
    { ...summary, markers: [{ markerId: markerA, color: 'Black', workCode: null, consumedM: 1, remnantM: 1, status: 'BOGUS' }] },
  ]) {
    const harnessed = harness(() => bad);
    const outcome = await harnessed.service.fetchMaterialClientSummary('PO-1') as { data: unknown; error: Error | null };
    assert.equal(outcome.data, null);
    assert.ok(outcome.error instanceof Error);
  }

  const noReceipt = harness(() => ({ ...summary, hasReceipt: false, receivedM: null, balanceM: null, receipts: [] }));
  const noReceiptResult = await noReceipt.service.fetchMaterialClientSummary('PO-1') as { data: unknown; error: Error | null };
  assert.equal(noReceiptResult.error, null);
  assert.equal((noReceiptResult.data as { balanceM: number | null }).balanceM, null);
});

test('shareable orders query is light, newest first, and mapped to camelCase', async () => {
  const rows = [
    { id: 'PO-2', product: ' Blouse ', client_production_code: ' C2 ', status: 'PLANNING', lifecycle_stage: 'REQUEST' },
    { id: 'PO-3', product: null, client_production_code: null, status: null, lifecycle_stage: null },
  ];
  const { service, tableQueries } = harness(() => saved, null, rows);
  const result = await service.fetchShareableOrders() as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), [
    { id: 'PO-2', product: 'Blouse', clientProductionCode: 'C2', status: 'PLANNING', lifecycleStage: 'REQUEST' },
    { id: 'PO-3', product: null, clientProductionCode: null, status: null, lifecycleStage: null },
  ]);
  assert.deepEqual(tableQueries, [{
    table: 'production_orders',
    select: 'id, product, client_production_code, status, lifecycle_stage',
    orderColumn: 'created_at',
    ascending: false,
  }]);
});

test('the three Prepare photos upload under marker/<orderId>/', () => {
  assert.match(photoSource, /export async function uploadMarkerGelarPhoto/);
  assert.match(photoSource, /`marker\/\$\{id\}\/\$\{kind\}-\$\{Date\.now\(\)\}-\$\{safeName\}`/);
  assert.match(photoSource, /logicalBucket: 'product-photos'/);
  assert.match(photoSource, /'marker' \| 'onFabric' \| 'cutResult'/);
});
