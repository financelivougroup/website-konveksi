import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const source = readFileSync(new URL('../src/services/productionOrders.ts', import.meta.url), 'utf8');
const dialogSource = readFileSync(new URL('../src/components/OrderEntry/OrderEntryDialog.tsx', import.meta.url), 'utf8')
  + readFileSync(new URL('../src/lib/materialSourcingDraft.ts', import.meta.url), 'utf8').replace(/^export /gm, '')
  + readFileSync(new URL('../src/components/OrderEntry/MaterialSourcingEditor.tsx', import.meta.url), 'utf8');

const sourcing = {
  orderId: 'PO-1',
  rows: [
    { materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: 1.75, providedBy: 'CLIENT', unitPrice: null },
    { materialId: 'BENANG-01', category: 'accessories', unit: 'pcs', qtyPerPiece: 4, providedBy: 'KONVEKSI', unitPrice: 750 },
  ],
  saved: false,
};

function harness(reply: (name: string) => unknown = () => sourcing, rpcError: unknown = null) {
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

test('fetch reads production_material_sourcing_get and keeps server defaults', async () => {
  const { service, calls } = harness();
  const result = await service.fetchMaterialSourcing(' PO-1 ') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), sourcing);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ name: 'production_material_sourcing_get', args: { p_order_id: 'PO-1' } }]);
});

test('malformed sourcing payloads are rejected instead of rendered', async () => {
  const invalid = [
    { ...sourcing, orderId: 'PO-other' },
    null,
    { ...sourcing, rows: 'KAIN-01' },
    { ...sourcing, rows: [{ ...sourcing.rows[0], providedBy: 'CLIENTISH' }] },
    { ...sourcing, rows: [{ ...sourcing.rows[0], qtyPerPiece: 0 }] },
    { ...sourcing, rows: [{ ...sourcing.rows[0], unit: ' ' }] },
    { ...sourcing, rows: [{ ...sourcing.rows[0], unitPrice: -1 }] },
    { ...sourcing, rows: [{ ...sourcing.rows[0], materialId: ' ' }] },
    { ...sourcing, rows: [{ ...sourcing.rows[0], extra: true }] },
    { orderId: 'PO-1', rows: sourcing.rows },
  ];
  for (const payload of invalid) {
    const { service } = harness(() => payload);
    const result = await service.fetchMaterialSourcing('PO-1') as { data: unknown; error: Error | null };
    assert.equal(result.data, null, JSON.stringify(payload));
    assert.match(result.error!.message, /Invalid production material sourcing response/);
  }
});

test('unsaved Request sourcing accepts null rate and supplier', async () => {
  const payload = { orderId: 'PO-1', saved: false, rows: [{ materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: null, providedBy: null, unitPrice: null }] };
  const { service } = harness(() => payload);
  const result = await service.fetchMaterialSourcing('PO-1') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), payload);
});

test('saved sourcing rows reject null rate or supplier', async () => {
  for (const row of [
    { materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: null, providedBy: 'CLIENT', unitPrice: null },
    { materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: 1.5, providedBy: null, unitPrice: null },
  ]) {
    const { service } = harness(() => ({ orderId: 'PO-1', saved: true, rows: [row] }));
    const result = await service.fetchMaterialSourcing('PO-1') as { data: unknown; error: Error | null };
    assert.equal(result.data, null);
    assert.match(result.error!.message, /Invalid production material sourcing response/);
  }
});

test('save rejects null rate/supplier and an empty row list before the RPC', async () => {
  const { service, calls } = harness();
  for (const rows of [
    [],
    [{ materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: null, providedBy: 'CLIENT', unitPrice: null }],
    [{ materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: 1.5, providedBy: null, unitPrice: null }],
  ]) {
    const result = await service.saveMaterialSourcing({ orderId: 'PO-1', rows }) as { data: unknown; error: Error | null };
    assert.equal(result.data, null);
    assert.ok(result.error);
  }
  assert.equal(calls.length, 0);
});

test('save sends exactly {orderId, rows} with client prices nulled and normalized text', async () => {
  const { service, calls } = harness();
  const result = await service.saveMaterialSourcing({
    orderId: ' PO-1 ',
    rows: [
      { materialId: ' KAIN-01 ', category: ' fabric ', unit: ' m ', qtyPerPiece: 1.75, providedBy: 'CLIENT', unitPrice: null },
      { materialId: 'BENANG-01', category: 'accessories', unit: 'pcs', qtyPerPiece: 4, providedBy: 'KONVEKSI', unitPrice: 750 },
    ],
  }) as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'production_material_sourcing_save');
  const input = (calls[0].args as { p_input: Record<string, unknown> }).p_input;
  assert.deepEqual(Object.keys(input).sort(), ['orderId', 'rows']);
  assert.deepEqual(JSON.parse(JSON.stringify(input)), { orderId: sourcing.orderId, rows: sourcing.rows });
});

test('save rejects duplicates and invalid rows locally without calling the RPC', async () => {
  const { service, calls } = harness();
  const base = { materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: 1, providedBy: 'CLIENT', unitPrice: null };
  const cases = [
    { rows: [base, base], pattern: /duplikat: KAIN-01/i },
    { rows: [{ ...base, materialId: ' ' }], pattern: /Material wajib diisi/ },
    { rows: [{ ...base, qtyPerPiece: 0 }], pattern: /Qty per potong/ },
    { rows: [{ ...base, unit: ' ' }], pattern: /Satuan material wajib diisi/ },
    { rows: [{ ...base, unitPrice: -5 }], pattern: /Harga satuan/ },
  ];
  for (const entry of cases) {
    const result = await service.saveMaterialSourcing({ orderId: 'PO-1', rows: entry.rows }) as { data: unknown; error: Error | null };
    assert.equal(result.data, null);
    assert.match(result.error!.message, entry.pattern);
  }
  assert.equal(calls.length, 0);
});

test('server refusals are propagated unchanged and a minimal ack is accepted', async () => {
  const refusal = Object.assign(new Error('INVALID_INPUT: material not provided by client'), { code: 'P0001' });
  const refused = harness(() => null, refusal);
  const rejected = await refused.service.saveMaterialSourcing({
    orderId: 'PO-1', rows: [{ materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: 1, providedBy: 'CLIENT', unitPrice: null }],
  }) as { data: unknown; error: unknown };
  assert.equal(rejected.data, null);
  assert.equal(rejected.error, refusal);

  const ack = harness(() => ({ orderId: 'PO-1' }));
  const accepted = await ack.service.saveMaterialSourcing({
    orderId: 'PO-1', rows: [{ materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: 1, providedBy: 'CLIENT', unitPrice: null }],
  }) as { data: { saved: boolean }; error: unknown };
  assert.equal(accepted.error, null);
  assert.equal(accepted.data.saved, true);
});

function dialogFns() {
  const ast = ts.createSourceFile('dialog.tsx', dialogSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = ['updateSourcingRow', 'newSourcingRow', 'positiveRate', 'sourcingRowsFromBom', 'sourcingRowsFromServer', 'rateForSize', 'materialSourcingPayload'];
  const declarations: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)) declarations.push(node.getText(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.equal(declarations.length, names.length);
  const context = vm.createContext({ Error, Number, String, Map, Set, Array });
  vm.runInContext(
    ts.transpileModule(`let sourcingRowSequence = 0;\n${declarations.join('\n')}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
    context,
  );
  return context;
}

test('replacing a saved production material preserves rates but not the old catalog price', () => {
  const f = dialogFns();
  const original = { key: 'x', manual: false, materialId: 'KAIN-A', unit: 'm', category: 'FABRIC', providedBy: 'KONVEKSI', qtyPerPiece: '1.4', unitPrice: '1000', shippedQty: '', shippedUnit: '' };
  const rows = f.updateSourcingRow([original], 'x', { materialId: 'KAIN-B' });
  const result = f.materialSourcingPayload(rows, [], new Map([['kain-b', 2500]]));
  assert.equal(result.error, null);
  assert.equal(result.rows[0].materialId, 'KAIN-B');
  assert.equal(result.rows[0].unitPrice, 2500);
  assert.equal(result.rows[0].qtyPerPiece, 1.4);
  assert.equal(original.materialId, 'KAIN-A');
});

test('BOM lines preload names only with blank rate and supplier', () => {
  const fns = dialogFns();
  const rows = fns.sourcingRowsFromBom([
    { id: '1', materialId: 'KAIN-01', category: 'fabric', quantity: null, unit: 'm' },
    { id: '2', materialId: 'BENANG-01', category: 'Accessories', unit: 'pcs' },
    { id: '3', materialId: 'LABEL-01', unit: 'pcs' },
  ]) as Array<Record<string, unknown>>;
  assert.deepEqual(rows.map(row => row.providedBy), ['', '', '']);
  assert.deepEqual(rows.map(row => row.qtyPerPiece), ['', '', '']);
  assert.equal(rows[0].manual, false);
  assert.equal(rows[0].unit, 'm');
  assert.equal(rows[1].category, 'Accessories');
});

test('unsaved Request rows keep null rate/supplier as blank inputs', () => {
  const fns = dialogFns();
  const rows = fns.sourcingRowsFromServer([
    { materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: null, providedBy: null, unitPrice: null },
  ]) as Array<Record<string, unknown>>;
  assert.equal(rows[0].qtyPerPiece, '');
  assert.equal(rows[0].providedBy, '');
});

test('Request payload requires a positive rate and an explicit supplier', () => {
  const fns = dialogFns();
  const base = { key: 'a', materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: '1.5', shippedQty: '', shippedUnit: '', providedBy: 'CLIENT', unitPrice: '', manual: false };
  const blankRate = fns.materialSourcingPayload([{ ...base, qtyPerPiece: '' }]) as { error: string | null };
  assert.match(blankRate.error!, /Qty\/pcs baris 1/);
  const blankSupplier = fns.materialSourcingPayload([{ ...base, providedBy: '' }]) as { error: string | null };
  assert.match(blankSupplier.error!, /Pilih penyedia material baris 1/);
  const empty = fns.materialSourcingPayload([]) as { error: string | null };
  assert.match(empty.error!, /minimal satu material/);
  const saved = fns.materialSourcingPayload([base]) as { rows: unknown[]; error: string | null };
  assert.equal(saved.error, null);
  assert.equal(saved.rows.length, 1);
});

test('saved sourcing rows keep their provider, price and per-piece quantity', () => {
  const fns = dialogFns();
  const rows = fns.sourcingRowsFromServer([
    { materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: 1.75, providedBy: 'CLIENT', unitPrice: null },
    { materialId: 'BENANG-01', category: 'accessories', unit: 'pcs', qtyPerPiece: 4, providedBy: 'KONVEKSI', unitPrice: 750 },
  ]) as Array<Record<string, unknown>>;
  assert.deepEqual(rows.map(row => row.providedBy), ['CLIENT', 'KONVEKSI']);
  assert.deepEqual(rows.map(row => row.unitPrice), ['', '750']);
  assert.equal(rows[0].qtyPerPiece, '1.75');
  // Received quantity belongs to the Receive step, not this draft row.
  assert.equal('receivedQty' in rows[0], false);
});

test('the Request table exposes provide-by without prices or receipt', () => {
  assert.match(dialogSource, /\{!isNewOrder && \(\s*<MaterialSourcingEditor\s+title="Sumber material"/);
  assert.match(dialogSource, />Penyedia</);
  assert.doesNotMatch(dialogSource, />Harga</);
  assert.doesNotMatch(dialogSource, />Qty diterima</);
  assert.match(dialogSource, /<SelectItem value="CLIENT">Client<\/SelectItem>/);
  assert.match(dialogSource, /<SelectItem value="KONVEKSI">Konveksi<\/SelectItem>/);
  assert.match(dialogSource, /aria-label={`Disediakan oleh material \$\{rowLabel\}`}/);
  assert.doesNotMatch(dialogSource, /Harga satuan material/);
  assert.match(dialogSource, /fetchMaterialSourcing\(data\.id\)/);
  assert.doesNotMatch(dialogSource, /fetchMaterialReceipt/);
  assert.doesNotMatch(dialogSource, /saveMaterialReceipt/);
});

test('shipping quantity and unit survive sourcing save and reload independently of the BOM', async () => {
  const row = { ...sourcing.rows[0], shippedQty: 2.5, shippedUnit: 'roll' };
  const { service, calls } = harness(() => ({ ...sourcing, saved: true, rows: [row] }));
  const input = { orderId: sourcing.orderId, rows: [row] };
  const saved = await service.saveMaterialSourcing(input) as { error: unknown };
  assert.equal(saved.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].args)), { p_input: input });
  const result = await service.fetchMaterialSourcing(input.orderId) as { data: typeof input };
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.rows)), [row]);
  for (const fields of [{ shippedQty: 1 }, { shippedUnit: 'pax' }, { shippedQty: -1, shippedUnit: 'm' }, { shippedQty: 1, shippedUnit: ' ' }]) {
    const bad = await service.saveMaterialSourcing({ ...input, rows: [{ ...sourcing.rows[0], ...fields }] }) as { error: Error };
    assert.ok(bad.error);
  }
  assert.equal(calls.length, 2);
});

test('three rates round-trip on one material; duplicate and invalid sizes fail before RPC', async () => {
  const sizeRates = ['S','M','L'].map((size,i) => ({ size, qtyPerPiece: 1.5 + i / 4 }));
  const row = { ...sourcing.rows[0], sizeRates };
  const input = { orderId: sourcing.orderId, rows: [row] };
  const { service, calls } = harness(() => ({ ...input, saved:true }));
  await service.saveMaterialSourcing(input);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].args)), { p_input: input });
  const result = await service.fetchMaterialSourcing(input.orderId) as { data: typeof input };
  assert.deepEqual(JSON.parse(JSON.stringify(result.data.rows)), [row]);
  for (const invalid of [[], [...sizeRates, {size:' m ',qtyPerPiece:1}], [{size:' ',qtyPerPiece:1}], [{size:'S',qtyPerPiece:0}]]) {
    const bad = await service.saveMaterialSourcing({ ...input, rows:[{...row,sizeRates:invalid}] }) as {error:Error};
    assert.ok(bad.error);
  }
  assert.equal(calls.length,2);
});
