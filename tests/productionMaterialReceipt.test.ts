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

const receipt = {
  orderId: 'PO-1',
  lines: [{ material: '  Kain rayon  ', qty: 2.5, unit: ' m ' }],
  photoPath: 'PO-1/1700000000000-kain.jpg',
  picId: '12',
  date: '2026-11-23',
  updatedBy: 'actor-1',
  updatedAt: '2026-11-22T01:02:03+07:00',
};

function harness(reply: (name: string) => unknown = () => receipt, rpcError: unknown = null) {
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

test('fetch reads production_material_receipt_get by order id and trims its lines', async () => {
  const { service, calls } = harness();
  const result = await service.fetchMaterialReceipt('PO-1') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    orderId: 'PO-1',
    lines: [{ material: 'Kain rayon', qty: 2.5, unit: 'm' }],
    photoPath: 'PO-1/1700000000000-kain.jpg',
    picId: '12',
    date: '2026-11-23',
    updatedBy: 'actor-1',
    updatedAt: '2026-11-22T01:02:03+07:00',
  });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ name: 'production_material_receipt_get', args: { p_order_id: 'PO-1' } }]);
});

test('no receipt yet is an empty receipt, not a fabricated row', async () => {
  const { service } = harness(() => null);
  const result = await service.fetchMaterialReceipt('PO-1') as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    orderId: 'PO-1', lines: [], photoPath: null, picId: null, date: null, updatedBy: null, updatedAt: null,
  });
});

test('malformed receipt payloads are rejected instead of rendered', async () => {
  const invalid = [
    { ...receipt, orderId: 'PO-other' },
    { ...receipt, lines: 'Kain' },
    { ...receipt, lines: [{ material: '  ', qty: 1, unit: 'm' }] },
    { ...receipt, lines: [{ material: 'Kain', qty: 0, unit: 'm' }] },
    { ...receipt, lines: [{ material: 'Kain', qty: -1, unit: 'm' }] },
    { ...receipt, lines: [{ material: 'Kain', qty: Number.NaN, unit: 'm' }] },
    { ...receipt, lines: [{ material: 'Kain', qty: '1', unit: 'm' }] },
    { ...receipt, lines: [{ material: 'Kain', qty: 1, unit: '' }] },
    { ...receipt, photoPath: '/absolute/path.jpg' },
    { ...receipt, photoPath: 'PO-1/../secret.jpg' },
    { orderId: 'PO-1', lines: [], updatedBy: null, updatedAt: null },
    { ...receipt, updatedBy: 7 },
  ];
  for (const payload of invalid) {
    const { service } = harness(() => payload);
    const result = await service.fetchMaterialReceipt('PO-1') as { data: unknown; error: Error | null };
    assert.equal(result.data, null, JSON.stringify(payload));
    assert.match(result.error!.message, /Invalid production material receipt response/);
  }
});

test('save sends exactly {orderId, lines, photoPath, picId, date} and allows an empty receipt', async () => {
  const { service, calls } = harness(() => receipt);
  const result = await service.saveMaterialReceipt({
    orderId: 'PO-1',
    lines: [{ material: ' Kain ', qty: 2, unit: ' m ' }],
    photoPath: null,
  }) as { data: unknown; error: unknown };
  assert.equal(result.error, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'production_material_receipt_save');
  const input = (calls[0].args as { p_input: Record<string, unknown> }).p_input;
  assert.deepEqual(Object.keys(input).sort(), ['date', 'lines', 'orderId', 'photoPath', 'picId']);
  assert.deepEqual(JSON.parse(JSON.stringify(input)), {
    orderId: 'PO-1',
    lines: [{ material: 'Kain', qty: 2, unit: 'm' }],
    photoPath: null,
    picId: null,
    date: null,
  });

  const empty = await service.saveMaterialReceipt({ orderId: ' PO-1 ', lines: [], photoPath: null }) as { data: unknown; error: unknown };
  assert.equal(empty.error, null);
  const emptyInput = (calls[1].args as { p_input: Record<string, unknown> }).p_input;
  assert.deepEqual(JSON.parse(JSON.stringify(emptyInput)), { orderId: 'PO-1', lines: [], photoPath: null, picId: null, date: null });
});

test('save rejects invalid qty/material/unit locally without calling the RPC', async () => {
  const { service, calls } = harness();
  const invalid = [
    { lines: [{ material: 'Kain', qty: 0, unit: 'm' }], pattern: /Qty baris 1 harus angka lebih dari 0/ },
    { lines: [{ material: 'Kain', qty: -2, unit: 'm' }], pattern: /Qty baris 1/ },
    { lines: [{ material: 'Kain', qty: Number.NaN, unit: 'm' }], pattern: /Qty baris 1/ },
    { lines: [{ material: 'Kain', qty: Number.POSITIVE_INFINITY, unit: 'm' }], pattern: /Qty baris 1/ },
    { lines: [{ material: ' ', qty: 1, unit: 'm' }], pattern: /Material baris 1 wajib diisi/ },
    { lines: [{ material: 'Kain', qty: 1, unit: '  ' }], pattern: /Satuan baris 1 wajib diisi/ },
    { lines: [{ material: 'Kain', qty: 1, unit: 'm' }, { material: 'Benang', qty: 0, unit: 'pcs' }], pattern: /Qty baris 2/ },
  ];
  for (const entry of invalid) {
    const result = await service.saveMaterialReceipt({ orderId: 'PO-1', lines: entry.lines, photoPath: null }) as { data: unknown; error: Error | null };
    assert.equal(result.data, null);
    assert.match(result.error!.message, entry.pattern);
  }
  assert.equal(calls.length, 0);
});

test('server refusals are propagated unchanged', async () => {
  const refusal = Object.assign(new Error('FORBIDDEN: hanya owner/inventory/finance'), { code: '42501' });
  const { service } = harness(() => receipt, refusal);
  const result = await service.saveMaterialReceipt({ orderId: 'PO-1', lines: [], photoPath: null }) as { data: unknown; error: unknown };
  assert.equal(result.data, null);
  assert.equal(result.error, refusal);
});

test('save rejects a malformed response and accepts a minimal order acknowledgement', async () => {
  const bad = harness(() => ({ orderId: 'PO-1', lines: [{ material: '', qty: 1, unit: 'm' }], photoPath: null, picId: null, date: null, updatedBy: null, updatedAt: null }));
  const failed = await bad.service.saveMaterialReceipt({ orderId: 'PO-1', lines: [], photoPath: null }) as { data: unknown; error: Error | null };
  assert.equal(failed.data, null);
  assert.match(failed.error!.message, /outcome unverified/);

  const ack = harness(() => ({ orderId: 'PO-1' }));
  const echoed = await ack.service.saveMaterialReceipt({ orderId: 'PO-1', lines: [{ material: 'Kain', qty: 1.5, unit: 'm' }], photoPath: null }) as { data: unknown; error: unknown };
  assert.equal(echoed.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(echoed.data)), {
    orderId: 'PO-1', lines: [{ material: 'Kain', qty: 1.5, unit: 'm' }], photoPath: null, picId: null, date: null, updatedBy: null, updatedAt: null,
  });
});

function dialogDrafts() {
  const ast = ts.createSourceFile('dialog.tsx', dialogSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = [
    'newSourcingRow',
    'positiveRate',
    'sourcingRowsFromBom',
    'sourcingRowsFromServer',
    'updateSourcingRow',
    'removeSourcingRow',
    'materialSourcingPayload',
    'rateForSize',
  ];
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

test('sourcing rows add, edit and remove by stable key', () => {
  const drafts = dialogDrafts();
  const first = drafts.newSourcingRow() as { key: string };
  const second = drafts.newSourcingRow() as { key: string };
  assert.notEqual(first.key, second.key);

  let rows = [first, second] as Array<Record<string, unknown>>;
  rows = drafts.updateSourcingRow(rows, first.key, {
    materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: '2', providedBy: 'CLIENT',
  }) as typeof rows;
  rows = drafts.updateSourcingRow(rows, second.key, {
    materialId: 'BENANG-01', category: 'accessories', unit: 'pcs', qtyPerPiece: '3', providedBy: 'KONVEKSI', unitPrice: '500',
  }) as typeof rows;
  assert.deepEqual(JSON.parse(JSON.stringify(drafts.materialSourcingPayload(rows))), {
    rows: [
      { materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: 2, providedBy: 'CLIENT', unitPrice: null },
      { materialId: 'BENANG-01', category: 'accessories', unit: 'pcs', qtyPerPiece: 3, providedBy: 'KONVEKSI', unitPrice: 500 },
    ],
    error: null,
  });

  rows = drafts.removeSourcingRow(rows, first.key) as typeof rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].materialId, 'BENANG-01');
});

test('sourcing payload rejects duplicate material ids and blank qty', () => {
  const drafts = dialogDrafts();
  const row = { materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: '2', providedBy: 'CLIENT', unitPrice: '', receivedQty: '' };
  const duplicate = drafts.materialSourcingPayload([{ ...row, key: 'a', manual: false }, { ...row, key: 'b', manual: false }]) as { error: string | null };
  assert.match(duplicate.error!, /duplikat: KAIN-01/);

  const blankQty = drafts.materialSourcingPayload([{ ...row, key: 'a', qtyPerPiece: ' ', manual: false }]) as { error: string | null };
  assert.match(blankQty.error!, /Qty\/pcs baris 1/);

  const normal = { ...row, key: 'a', providedBy: 'CLIENT', unitPrice: '5000', manual: false };
  assert.equal((drafts.materialSourcingPayload([normal]) as { rows: { unitPrice: unknown }[] }).rows[0].unitPrice, null);
});

test('the Request dialog renders one sourcing table and no price or receipt controls', () => {
  const sourcingAt = dialogSource.indexOf('title="Sumber material"');
  assert.ok(sourcingAt > 0);
  // Komponen harga pindah ke step Costing: Request tidak lagi menampilkannya.
  assert.doesNotMatch(dialogSource, /Komponen harga per potong/);
  assert.doesNotMatch(dialogSource, /name=\{`components\./);
  assert.match(dialogSource, /Disediakan oleh/);
  assert.doesNotMatch(dialogSource, /<TableHead[^>]*>Harga satuan</);
  assert.match(dialogSource, /unitPrice: row\.unitPrice == null/);
  assert.match(dialogSource, /Tambah material lain/);
  assert.match(dialogSource, /const sourcingEditable = !readOnly && !isNewOrder && detail\?\.canEdit === true && sourcingStageIsRequest/);
  assert.match(dialogSource, /persistMaterialSourcing\(data\.id\)/);
  // Receipt capture moved to the Receive step; saving a Request must not send it.
  assert.doesNotMatch(dialogSource, /persistMaterialReceipt/);
  assert.doesNotMatch(dialogSource, /saveMaterialReceipt/);
  assert.doesNotMatch(dialogSource, /Bukti penerimaan material client/);
});

test('Request distinguishes shipment from the per-piece BOM and receipt', () => {
  const drafts = dialogDrafts();
  const row = { materialId: 'TEST', category: 'fabric', unit: 'm', qtyPerPiece: 1.125, providedBy: 'CLIENT', unitPrice: null, shippedQty: 2.5, shippedUnit: 'roll' };
  const [draft] = drafts.sourcingRowsFromServer([row]);
  assert.equal(draft.shippedQty, '2.5');
  assert.equal(draft.shippedUnit, 'roll');
  assert.equal(draft.unit, 'm');
  const parsed = drafts.materialSourcingPayload([{ ...draft, shippedQty: '2,5', qtyPerPiece: '1,125' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)), { rows: [row], error: null });
  assert.match(drafts.materialSourcingPayload([{ ...draft, shippedUnit: '' }]).error, /Qty Kirim/);
  assert.match(drafts.materialSourcingPayload([{ ...draft, shippedQty: '-1' }]).error, /Qty Kirim/);
  assert.match(dialogSource, /totalMaterialPlan\(watchedVariations\)/);
  assert.match(dialogSource, /materialRequirement\(row.qtyPerPiece, materialPlan\)/);
});

test('BOM preload is names-only; manual per-size rates save and reopen by size', () => {
  const drafts = dialogDrafts();
  const [cloth, label] = drafts.sourcingRowsFromBom([
    {materialId:'Cotton',category:'FABRIC',unit:'m'},
    {materialId:'Tag',category:'LABEL BRAND',unit:'pcs'},
  ]);
  const sizes = ['S','M','L'];
  assert.deepEqual(sizes.map(size => drafts.rateForSize(cloth,size)), ['', '', '']);
  cloth.providedBy = 'CLIENT';
  cloth.qtyPerPiece = '1.5';
  label.providedBy = 'KONVEKSI';
  label.qtyPerPiece = '1';
  cloth.sizeRates = [];
  assert.match(drafts.materialSourcingPayload([cloth],sizes).error, /size S/);
  cloth.sizeRates = [{size:'S',qtyPerPiece:'1,2'}, {size:'M',qtyPerPiece:'1.5'}, {size:'L',qtyPerPiece:'1.725'}];
  const saved = drafts.materialSourcingPayload([cloth,label],sizes);
  assert.equal(saved.error,null);
  assert.equal(saved.rows[1].sizeRates,undefined);
  const [reopened] = drafts.sourcingRowsFromServer(saved.rows);
  assert.deepEqual(sizes.map(size => drafts.rateForSize(reopened,size)), ['1.2','1.5','1.725']);
  assert.equal(reopened.qtyPerPiece,'1.5');
});
