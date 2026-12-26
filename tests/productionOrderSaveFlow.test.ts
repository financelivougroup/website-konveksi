import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { requiresPdff, productIdFromClientCode } from '../src/lib/clientProductionCodes.ts';
import { sampleMismatch } from '../src/lib/designLinks.ts';
import { hasDuplicateVariations, orderEntryValuesFromDetail, sampleOrderVariationIssue } from '../src/lib/orderEntry.ts';

// Exercise the actual dialog event boundary; all IO is isolated, never Supabase.
function dialogHarness() {
  const source = readFileSync(new URL('../src/components/OrderEntry/OrderEntryDialog.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('dialog.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = ['submit', 'saveOrder', 'finishSavedOrder', 'retryStart'];
  const methods: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)) methods.push(node.getText(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.equal(methods.length, 4);
  const calls = { saves: [] as unknown[], starts: [] as string[], saved: [] as unknown[], errors: [] as string[], photoCalls: 0, sources: [] as string[], receipts: [] as string[] };
  let failStart = true;
  const detail = { id: 'PO-existing', status: 'DRAFT', variations: [] };
  const sample = { id: 'sample', sampleCode: 'SMP-1', product: 'Shirt', clientId: '42', stage: 'COMPLETED', activeAttemptId: 'attempt', attempts: [{ id: 'attempt', stage: 'COMPLETED', decision: { value: 'APPROVED' }, bomRevisions: [{ revision: 1, confirmation: { recordedBy: 'owner' }, lines: [{ materialId: 'cotton', quantity: null, unit: 'm' }] }] }] };
  const context = vm.createContext({
    Error, designLinks: [], sampleMismatch, pdff: null, productIdFromClientCode, requiresPdff: (brand: string) => /^(Cassca|Livou)$/.test(brand), readOnly: false, pendingStart: null, detail: null, effectiveMode: 'create', orderId: null, actor: 'Inventory',
    clientId: '42', samples: [sample], sampleBlocker: () => null,
    sampleOrderVariationIssue, productionSizes: () => ['M'],
    materialSourcingPayload: (rows: Array<{ providedBy?: string; qtyPerPiece?: string }>) => {
      if (!rows.length) return { rows: [], error: 'Tambahkan minimal satu material Request.' };
      for (const [index, row] of rows.entries()) {
        if (!(Number(row.qtyPerPiece) > 0)) return { rows: [], error: `Qty/pcs baris ${index + 1} harus angka lebih dari 0` };
        if (!row.providedBy) return { rows: [], error: `Pilih penyedia material baris ${index + 1}` };
      }
      return { rows: [], error: null };
    },
    submitInFlight: { current: false }, sampleSaveIntent: { current: null }, saveUnverified: false, setSaveUnverified: (value: boolean) => { context.saveUnverified = value; }, photoWarning: null, sampleBacked: true, sampleSelection: { clientId: '42', requestId: 'sample', attemptId: 'attempt', bomRevision: 1 },
    sourcingEditable: false, sourcingRows: [], sourcingIssue: null, catalogPrices: new Map(),
    productionOrderSvc: { newSampleOrderActionKey: () => '12345678-1234-4234-8234-123456789abc', save: async (input: unknown) => { calls.saves.push(input); return { data: detail, error: null }; } },
    onStartProduction: async (saved: { id: string }) => { calls.starts.push(saved.id); if (failStart) throw new Error('Order tersimpan. Coba lagi.'); },
    onPersisted: undefined,
    onSaved: (...args: unknown[]) => calls.saved.push(args),
    setPendingStart: (value: unknown) => { context.pendingStart = value; },
    setDetail: (value: unknown) => { context.detail = value; },
    setPhotoWarning: (value: unknown) => { context.photoWarning = value; },
    setError: (value: string) => calls.errors.push(value), setSaving: () => {}, setUploadingPhoto: () => {},
    persistPhoto: async () => { calls.photoCalls++; return true; }, persistVariationPhotos: async () => true,
    persistMaterialSourcing: async (savedId: string) => { calls.sources.push(savedId); return null; },
    persistMaterialReceipt: async (savedId: string) => { calls.receipts.push(savedId); return null; },
    setSourcingStage: (value: unknown) => { context.sourcingStage = typeof value === 'function' ? (value as (current: unknown) => unknown)(context.sourcingStage) : value; },
    orderEntryErrorMessage: (error: Error) => error.message, refreshAsView: async () => {},
  });
  vm.runInContext(ts.transpileModule(methods.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  const values = { productionCode: 'preview', clientProductionCode: 'client', productId: 'product-id', product: 'Shirt', brand: 'Buyer', variations: [{ color: 'Navy', size: 'M', plannedQuantity: 20 }], components: [{ key: 'jahit', value: 5000 }] };
  return { context, calls, values, detail, allowStart: () => { failStart = false; } };
}

test('Request variation schema accepts absent/null plans but rejects malformed supplied plans', () => {
  const source = readFileSync(new URL('../src/components/OrderEntry/OrderEntryDialog.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('dialog.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let expression = '';
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'variationSchema') expression = node.initializer!.getText(ast);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(expression);
  const schema = vm.runInNewContext(expression, { z, Number }) as z.ZodType;
  for (const plannedQuantity of [undefined, null, 1, 20, Number.MAX_SAFE_INTEGER]) {
    assert.equal(schema.safeParse({ color: 'Navy', size: 'M', plannedQuantity }).success, true);
  }
  for (const plannedQuantity of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '20', '', false, {}]) {
    assert.equal(schema.safeParse({ color: 'Navy', size: 'M', plannedQuantity }).success, false);
  }
});

test('manual orders reopen without client references; only POS brands require both', () => {
  const source = readFileSync('src/components/OrderEntry/OrderEntryDialog.tsx', 'utf8');
  const schema = vm.runInNewContext(source.slice(source.indexOf('const variationSchema'), source.indexOf('type OrderFormValues')) + '\norderSchema',
    { z, requiresPdff, hasDuplicateVariations }) as z.ZodType;
  const draft = orderEntryValuesFromDetail({ ...dialogHarness().values, brand: 'Jojocara', productId: null,
    clientProductionCode: null, pricing: { components: [] } } as unknown as Parameters<typeof orderEntryValuesFromDetail>[0]);
  assert.equal(draft.productId, '');
  assert.equal(draft.clientProductionCode, '');
  for (const brand of ['Jojocara', 'Other', ' Livou ', 'CASSCA']) {
    for (const field of ['productId', 'clientProductionCode']) {
      const order = { ...draft, brand, productId: 'SKU', clientProductionCode: 'REF', [field]: '  ' };
      assert.equal(schema.safeParse(order).success, !requiresPdff(brand));
    }
  }
  assert.ok(schema.safeParse(draft).success);
  assert.ok(!schema.safeParse({ ...draft, product: '' }).success);
});

test('client production code accepts blank input and preserves a supplied reference exactly', async () => {
  const source = readFileSync(new URL('../src/components/OrderEntry/OrderEntryDialog.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('dialog.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let expression = '';
  function visit(node: ts.Node) {
    if (ts.isPropertyAssignment(node) && node.name.getText(ast) === 'clientProductionCode' && node.initializer.getText(ast).startsWith('z.')) expression = node.initializer.getText(ast);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  const schema = vm.runInNewContext(expression, { z }) as z.ZodType;
  for (const code of ['', '   ', '  Buyer_REF-01  ', 'PDFF_CSC-PNT-02_B-01']) {
    assert.deepEqual(schema.parse(code), code);
    for (const edit of [false, true]) {
      const h = dialogHarness();
      h.allowStart();
      if (edit) { h.context.detail = h.detail; h.context.effectiveMode = 'edit'; }
      await h.context.submit({ ...h.values, clientProductionCode: code });
      const payload = JSON.parse(JSON.stringify(h.calls.saves[0]));
      assert.equal(payload.clientProductionCode, code);
      assert.equal(payload.productId, edit ? h.values.productId : code.startsWith('PDFF_') ? 'CSC-PNT-02' : null);
      assert.deepEqual(payload.sampleSelection, { clientId: '42', requestId: 'sample', attemptId: 'attempt', bomRevision: 1 });
    }
  }
});

test('Sample field keeps its exact label without the descriptive BOM preview', () => {
  const source = readFileSync(new URL('../src/components/OrderEntry/OrderEntryDialog.tsx', import.meta.url), 'utf8');
  assert.match(source, /<Field label="Sample">/);
  assert.match(source, /aria-label="Sample"/);
  assert.doesNotMatch(source, /<Field label="Kode produksi client" required>/);
  assert.doesNotMatch(source, /BOM per potong|snapshot saat simpan|previewBom/);
  assert.match(source, /setSampleSelection\(data\.preparation\?\.snapshot\?\.source\)/);
});

test('Request with a sample rejects blank plans and saves when every variation has positive qty', async () => {
  const h = dialogHarness();
  h.allowStart();
  await h.context.submit({ ...h.values, variations: [{ color: 'Navy', size: 'M' }] });
  assert.equal(h.calls.saves.length, 0);
  assert.match(h.calls.errors.at(-1)!, /Qty Planning variasi 1/);
  await h.context.submit(h.values);
  assert.equal(h.calls.saves.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.saves[0])).variations, [{ color: 'Navy', size: 'M', plannedQuantity: 20 }]);
  assert.equal(h.context.detail.id, 'PO-existing');
  assert.equal(h.calls.saved.length, 1);
});

test('saving Request retains the saved draft identity without starting execution', async () => {
  const h = dialogHarness();
  await h.context.submit(h.values);
  assert.equal(h.calls.saves.length, 1);
  assert.equal(h.calls.saved.length, 1);
  assert.equal(h.context.detail.id, 'PO-existing');
  assert.equal(h.context.detail.status, 'DRAFT');
  assert.equal(h.context.pendingStart, null);
  assert.deepEqual(h.calls.starts, []);
  await h.context.retryStart();
  assert.equal(h.calls.saves.length, 1);
  // Foto produk ikut sample terpilih; Request tidak lagi mengunggah foto sendiri.
  assert.equal(h.calls.photoCalls, 0);
  assert.deepEqual(h.calls.starts, []);
});

test('legacy Request saves blank and mixed plans as explicit null, retaining the original intent on retry', async () => {
  const h = dialogHarness();
  h.context.detail = h.detail;
  h.context.effectiveMode = 'edit';
  h.context.sampleBacked = false;
  h.context.productionOrderSvc.save = async (input: unknown) => { h.calls.saves.push(input); return { data: null, error: new Error('response lost') }; };
  const values = { ...h.values, variations: [
    { color: 'Navy', size: 'M' },
    { color: 'Black', size: 'S', plannedQuantity: null },
    { color: 'Red', size: 'L', plannedQuantity: 20 },
  ] };
  await h.context.submit(values);
  assert.equal(h.calls.saves.length, 1);
  const saved = h.calls.saves[0] as { variations: unknown[] };
  assert.deepEqual(JSON.parse(JSON.stringify(saved.variations)), [
    { color: 'Navy', size: 'M', plannedQuantity: null },
    { color: 'Black', size: 'S', plannedQuantity: null },
    { color: 'Red', size: 'L', plannedQuantity: 20 },
  ]);
  values.variations[0].plannedQuantity = 99;
  values.variations[2].plannedQuantity = 0;
  h.context.sampleSelection.bomRevision = 99;
  await h.context.submit(values);
  assert.equal(h.calls.saves.length, 2);
  assert.deepEqual(h.calls.saves[1], h.calls.saves[0]);
  assert.equal(h.context.saveUnverified, true);
  assert.equal(h.calls.starts.length, 0);
});

test('ambiguous create retries the same key and original payload, not current form values', async () => {
  const h = dialogHarness();
  h.context.productionOrderSvc.save = async (input: unknown) => { h.calls.saves.push(input); return { data: null, error: new Error('Failed to fetch') }; };
  await h.context.submit(h.values);
  h.values.product = 'Changed';
  h.context.sampleSelection.bomRevision = 99;
  await h.context.submit(h.values);
  assert.equal(h.calls.saves.length, 2);
  assert.deepEqual(h.calls.saves[0], h.calls.saves[1]);
  assert.equal((h.calls.saves[1] as { product: string }).product, 'Shirt');
  assert.equal((h.calls.saves[1] as { sampleSelection: { bomRevision: number } }).sampleSelection.bomRevision, 1);
  assert.match(h.calls.errors.at(-1)!, /belum terverifikasi.*periksa/i);
  assert.equal(h.calls.starts.length, 0);
});

test('thrown transport failure retains its intent while initial authoritative SQL rejection allows correction', async () => {
  const thrown = dialogHarness();
  thrown.context.productionOrderSvc.save = async (input: unknown) => { thrown.calls.saves.push(input); throw new Error('connection lost'); };
  await thrown.context.submit(thrown.values); await thrown.context.submit(thrown.values);
  assert.equal(thrown.calls.saves.length, 2);
  assert.deepEqual(thrown.calls.saves[0], thrown.calls.saves[1]);
  assert.match(thrown.calls.errors.at(-1)!, /belum terverifikasi/);
  const rejected = dialogHarness();
  rejected.context.productionOrderSvc.save = async (input: unknown) => { rejected.calls.saves.push(input); return { data: null, error: Object.assign(new Error('sample stale'), { code: 'P0001' }) }; };
  await rejected.context.submit(rejected.values); await rejected.context.submit(rejected.values);
  assert.equal(rejected.calls.saves.length, 2);
  assert.equal(rejected.calls.errors.at(-1), 'sample stale');
});

test('lost response then successful replay captures committed Request ID before media without Pull', async () => {
  const h = dialogHarness();
  let attempt = 0;
  h.context.productionOrderSvc.save = async (input: unknown) => {
    h.calls.saves.push(input);
    return ++attempt === 1 ? { data: null, error: new Error('response lost') } : { data: h.detail, error: null };
  };
  h.context.persistPhoto = async () => {
    assert.equal(h.context.detail.id, 'PO-existing');
    assert.equal(h.context.pendingStart, null);
    return true;
  };
  await h.context.submit(h.values);
  h.context.readOnly = true; // Rendering freezes the unresolved form, but recovery stays available.
  await h.context.submit(h.values);
  assert.deepEqual(h.calls.saves[0], h.calls.saves[1]);
  assert.equal(h.context.sampleSaveIntent.current, null);
  assert.equal(h.context.saveUnverified, false);
  h.allowStart();
  await h.context.retryStart();
  assert.equal(h.calls.saves.length, 2);
  assert.deepEqual(h.calls.starts, []);
  assert.equal(h.calls.saved.length, 1);
});

test('a rejection during recovery cannot discard an earlier ambiguous intent or rebase revision', async () => {
  const h = dialogHarness();
  let attempt = 0;
  h.context.productionOrderSvc.save = async (input: unknown) => {
    h.calls.saves.push(input);
    return { data: null, error: ++attempt === 1 ? new Error('response lost') : Object.assign(new Error('role changed'), { code: '42501' }) };
  };
  await h.context.submit(h.values);
  await h.context.submit(h.values);
  assert.ok(h.context.sampleSaveIntent.current);
  assert.equal(h.context.saveUnverified, true);
  assert.deepEqual(h.calls.saves[0], h.calls.saves[1]);
});

test('each successfully completed sample-backed edit receives a fresh key for its new intent', async () => {
  const h = dialogHarness();
  h.detail.status = 'PULLED';
  h.context.detail = h.detail;
  h.context.effectiveMode = 'edit';
  let sequence = 0;
  h.context.productionOrderSvc.newSampleOrderActionKey = () => `action-${++sequence}`;
  await h.context.submit(h.values);
  h.values.product = 'New edit';
  await h.context.submit(h.values);
  assert.equal((h.calls.saves[0] as { actionKey: string }).actionKey, 'action-1');
  assert.equal((h.calls.saves[1] as { actionKey: string }).actionKey, 'action-2');
  assert.equal((h.calls.saves[1] as { product: string }).product, 'New edit');
});

test('double submit and read-only mode do not duplicate save or bypass permissions', async () => {
  const h = dialogHarness();
  h.allowStart();
  await Promise.all([h.context.submit(h.values), h.context.submit(h.values)]);
  assert.equal(h.calls.saves.length, 1);
  assert.equal(h.calls.saved.length, 1);
  h.context.readOnly = true;
  await h.context.submit(h.values);
  assert.equal(h.calls.saves.length, 1);
});

test('Request never uploads a product photo and leaves no photo warning', async () => {
  const h = dialogHarness();
  h.allowStart();
  await h.context.submit(h.values);
  assert.deepEqual(h.calls.starts, []);
  assert.equal(h.calls.saved.length, 1);
  assert.equal(h.calls.photoCalls, 0);
  assert.equal(h.context.photoWarning, null);
});

test('Create New Order re-checks sample identity at submit', async () => {
  const h = dialogHarness();
  const linked = { clientId: '42', client: 'Buyer', productId: 'PRODUCT-ID', product: 'Shirt', orders: 1, sampleCode: 'SMP-2', sampleProduct: 'Blouse' };
  h.context.designLinks = [linked];
  await h.context.submit(h.values);
  assert.equal(h.calls.saves.length, 0);
  assert.match(h.calls.errors.at(-1)!, /sample Completed/);
  h.context.designLinks = [];
  h.context.samples[0].product = 'Other Product';
  await h.context.submit({ ...h.values, productId: '' });
  assert.equal(h.calls.saves.length, 0);
  assert.match(h.calls.errors.at(-1)!, /sample Completed/);
  // Nama boleh beda selama ada Product ID yang belum tersambung ke desain lain.
  await h.context.submit(h.values);
  assert.equal(h.calls.saves.length, 1);
});

test('a partner-brand sample is saved under the order brand with its real owner, only while the link exists', async () => {
  const h = dialogHarness();
  const lume = { code: 'PDFF_LVU-PNT-05_B-01_PRDN', brand: 'Livou', product: 'Lume Satin Pants' };
  const values = { ...h.values, brand: 'Livou', clientProductionCode: lume.code, productId: 'LVU-PNT-05', product: 'Lume Satin Pants' };
  Object.assign(h.context.samples[0], { clientId: '2', sampleCode: 'SMPL_CSC-04_AT-14', product: 'Satin Pants' });
  h.context.clientId = '1';
  h.context.pdff = lume;
  h.context.sampleSelection = { clientId: '2', requestId: 'sample', attemptId: 'attempt', bomRevision: 1 };
  await h.context.submit(values);
  assert.equal(h.calls.saves.length, 0);
  h.context.designLinks = [{ clientId: '1', client: 'Livou', productId: 'LVU-PNT-05', product: 'Lume Satin Pants', orders: 1, sampleCode: 'SMPL_CSC-04', sampleProduct: 'Satin Pants' }];
  // Pemilik sample harus client di Sampling, bukan client order.
  h.context.sampleSelection.clientId = '1';
  await h.context.submit(values);
  assert.equal(h.calls.saves.length, 0);
  assert.match(h.calls.errors.at(-1)!, /sample Completed/);
  h.context.sampleSelection.clientId = '2';
  await h.context.submit(values);
  const [payload] = JSON.parse(JSON.stringify(h.calls.saves));
  assert.deepEqual([payload.brand, payload.product, payload.productId], ['Livou', 'Lume Satin Pants', 'LVU-PNT-05']);
  assert.deepEqual(payload.sampleSelection, { clientId: '2', requestId: 'sample', attemptId: 'attempt', bomRevision: 1 });
});

test('a code that is still unknown never blocks a valid new order; the server issues the number', async () => {
  const source = readFileSync('src/components/OrderEntry/OrderEntryDialog.tsx', 'utf8');
  const schema = vm.runInNewContext(source.slice(source.indexOf('const variationSchema'), source.indexOf('type OrderFormValues')) + '\norderSchema',
    { z, requiresPdff, hasDuplicateVariations }) as z.ZodType;
  const h = dialogHarness();
  assert.equal(schema.safeParse({ ...h.values, productionCode: '' }).success, true);
  await h.context.submit({ ...h.values, productionCode: '' });
  assert.equal((h.calls.saves[0] as { productionCode: string }).productionCode, '-');
});

test('new orders require manual sample selection and reject invalid plans; legacy edits retain their behavior', async () => {
  const h = dialogHarness();
  const draft = dialogHarness();
  draft.context.sampleSelection = undefined;
  await draft.context.submit(draft.values);
  assert.equal(draft.calls.saves.length, 0);
  assert.match(draft.calls.errors.at(-1)!, /sample/i);
  assert.equal(draft.calls.starts.length, 0);
  h.context.sampleSelection = { clientId: '42', requestId: 'sample', attemptId: 'attempt', bomRevision: 1 };
  for (const plannedQuantity of [undefined, null, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity]) {
    (h.values.variations[0] as { plannedQuantity?: number | null }).plannedQuantity = plannedQuantity;
    await h.context.submit(h.values);
    assert.equal(h.calls.saves.length, 0);
    assert.match(h.calls.errors.at(-1)!, /Qty Planning variasi 1|qty rencana/i);
    assert.equal(h.context.sampleSaveIntent.current, null);
  }
  h.context.detail = h.detail;
  h.context.effectiveMode = 'edit';
  h.context.sampleBacked = false;
  h.context.sampleSelection = undefined;
  h.detail.status = 'PULLED';
  // Qty Planning kini selalu dikirim, termasuk untuk order lama/import tanpa sample.
  h.values.variations[0].plannedQuantity = 12;
  await h.context.submit(h.values);
  assert.equal(h.calls.saves.length, 1);
  assert.equal((h.calls.saves[0] as { variations: { plannedQuantity?: number }[] }).variations[0].plannedQuantity, 12);
});

test('editing an existing pulled order preserves its ID and does not repeat production start', async () => {
  const h = dialogHarness();
  h.detail.status = 'PULLED';
  h.context.detail = h.detail;
  h.context.effectiveMode = 'edit';
  h.context.orderId = h.detail.id;
  await h.context.submit(h.values);
  assert.equal((h.calls.saves[0] as { id: string }).id, 'PO-existing');
  assert.equal(h.calls.starts.length, 0);
  assert.equal(h.calls.saved.length, 1);
});

test('Create New Order never saves sourcing; a reopened Request does and never sends a material receipt', async () => {
  const create = dialogHarness();
  await create.context.submit(create.values);
  assert.equal(create.calls.saves.length, 1);
  assert.deepEqual(create.calls.sources, []);
  assert.deepEqual(create.calls.receipts, []);

  const edit = dialogHarness();
  edit.context.detail = edit.detail;
  edit.context.effectiveMode = 'edit';
  edit.context.sourcingEditable = true;
  edit.context.sourcingRows = [{ key: 'a', materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: '1.5', shippedQty: '', shippedUnit: '', providedBy: 'CLIENT', unitPrice: '', manual: false }];
  await edit.context.submit(edit.values);
  assert.equal(edit.calls.saves.length, 1);
  assert.deepEqual(edit.calls.sources, ['PO-existing']);
  assert.deepEqual(edit.calls.receipts, []);
  assert.equal(edit.context.sourcingStage, 'REQUEST');
  assert.equal(edit.calls.saved.length, 1);
});

test('a rejected sourcing write stops before onSaved and surfaces the server message', async () => {
  const h = dialogHarness();
  h.context.detail = h.detail;
  h.context.effectiveMode = 'edit';
  h.context.sourcingEditable = true;
  h.context.sourcingRows = [{ key: 'a', materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: '1.5', shippedQty: '', shippedUnit: '', providedBy: 'CLIENT', unitPrice: '', manual: false }];
  h.context.persistMaterialSourcing = async (savedId: string) => {
    h.calls.sources.push(savedId);
    return 'INVALID_INPUT: material not provided by client';
  };
  await h.context.submit(h.values);
  assert.equal(h.calls.saves.length, 1);
  assert.deepEqual(h.calls.receipts, []);
  assert.equal(h.calls.saved.length, 0);
  assert.match(h.calls.errors.at(-1)!, /Order tersimpan, tetapi sumber material gagal disimpan: INVALID_INPUT/);
});

test('a reopened Request cannot save while a material rate or supplier is blank', async () => {
  const h = dialogHarness();
  h.context.detail = h.detail;
  h.context.effectiveMode = 'edit';
  h.context.sourcingEditable = true;
  h.context.sourcingRows = [{ key: 'a', materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: '', shippedQty: '', shippedUnit: '', providedBy: '', unitPrice: '', manual: false }];
  await h.context.submit(h.values);
  assert.equal(h.calls.saves.length, 0);
  assert.match(h.calls.errors.at(-1)!, /Qty\/pcs baris 1/);
  h.context.sourcingRows = [{ ...h.context.sourcingRows[0], qtyPerPiece: '1.5' }];
  await h.context.submit(h.values);
  assert.equal(h.calls.saves.length, 0);
  assert.match(h.calls.errors.at(-1)!, /Pilih penyedia material baris 1/);
});

test('the Request step no longer renders a receipt table or proof upload', () => {
  const source = readFileSync(new URL('../src/components/OrderEntry/OrderEntryDialog.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /Qty diterima/);
  assert.doesNotMatch(source, /Bukti penerimaan material/);
  assert.doesNotMatch(source, /persistMaterialReceipt/);
  assert.doesNotMatch(source, /saveMaterialReceipt/);
  // Sourcing stays in Request.
  assert.match(source, /persistMaterialSourcing/);
  assert.match(source, /title="Sumber material"/);
});

test('a failed order save never attempts the material receipt', async () => {
  const h = dialogHarness();
  h.context.productionOrderSvc.save = async () => ({ data: null, error: Object.assign(new Error('order rejected'), { code: 'P0001' }) });
  await h.context.submit(h.values);
  assert.deepEqual(h.calls.receipts, []);
  assert.equal(h.calls.saved.length, 0);
});
test('Request never imports price components into a new order or clears existing Costing prices', async () => {
  const h = dialogHarness();
  await h.context.submit(h.values);
  assert.equal((h.calls.saves[0] as { components: unknown[] }).components.length, 0);
  h.context.detail = { ...h.detail, pricing: { components: [{ key: 'obras', value: 700 }] } };
  await h.context.submit(h.values);
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.saves[1])).components, []);
});
test('new Livou and Cassca orders cannot use hand-typed client codes', async () => {
  for (const brand of ['Cassca', 'Livou']) {
    const h = dialogHarness();
    await h.context.submit({ ...h.values, brand });
    assert.equal(h.calls.saves.length, 0);
    assert.match(h.calls.errors.at(-1)!, /PDFF/);
  }
});
