import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { productIdFromClientCode } from '../src/lib/clientProductionCodes.ts';
import { isSameDesign, sampleForPdff, sampleMismatch, sharedDesignCode } from '../src/lib/designLinks.ts';
import { orderProductId } from '../src/lib/orderEntryProducts.ts';
import { designCode } from '../src/lib/samplingDesign.ts';

/** `extra`: fungsi dialog tambahan yang dijalankan apa adanya, bukan tiruannya. */
function harness(extra: string[] = []) {
  const source = readFileSync(new URL('../src/components/OrderEntry/OrderEntryDialog.tsx', import.meta.url), 'utf8')
  + readFileSync(new URL('../src/lib/materialSourcingDraft.ts', import.meta.url), 'utf8').replace(/^export /gm, '')
  + readFileSync(new URL('../src/components/OrderEntry/MaterialSourcingEditor.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('dialog.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const methods: string[] = [];
  const names = ['defaultMaterialProvidedBy', 'newSourcingRow', 'positiveRate', 'sourcingRowsFromBom', 'mergeSourcingRowsWithBom', 'sampleBlocker', 'loadSamplePage', 'chooseSample', 'changeClientIdentity', 'choosePdff', 'applyGalleryProduct', ...extra];
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)) methods.push(node.getText(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  const calls: unknown[] = [];
  const changes: unknown[] = [];
  const previews: unknown[][] = [];
  const context = vm.createContext({
    Error, Boolean, Number, String, Map, Set, Array, pdff: null, clientId: '42', samples: [], sampleSelection: undefined, isNewOrder: true,
    readOnly: false, saving: false,
    setPickerOpen: () => {}, setPdff: (value: unknown) => { context.pdff = value; },
    setError: (value: unknown) => { context.formError = value; }, refreshProductionCode: (...args: unknown[]) => { previews.push(args); },
    previewGeneration: { current: 0 }, setComposingCode: (value: unknown) => { context.composing = value; },
    get selectedProductId() { return context.clientId && context.sampleSelection ? orderProductId(context.clientId, context.sampleSelection.requestId) : undefined; },
    setSourcingRows: (value: unknown) => { context.sourcingRows = typeof value === 'function' ? value(context.sourcingRows ?? []) : value; },
    sampleLoadGeneration: { current: 1 },
    samplingSvc: { list: async (input: unknown) => { calls.push(input); return { data: { items: [], nextRequestId: null }, error: null }; } },
    setSamples: (value: unknown) => { context.samples = typeof value === 'function' ? value(context.samples) : value; },
    setClientId: (value: unknown) => { context.clientId = value; },
    setSampleSelection: (value: unknown) => { context.sampleSelection = value; },
    setSampleCursor: (value: unknown) => { context.cursor = value; },
    setSampleError: (value: unknown) => { context.error = value; },
    setSampleLoading: () => {},
    setSourcingError: () => {}, form: { getValues: () => '', setValue: (...args: unknown[]) => changes.push(args) },
    galleryProducts: [], setGalleryClientFilter: (value: unknown) => { context.clientFilter = value; }, productIdFromClientCode,
    designLinks: [], isSameDesign, sampleForPdff, sampleMismatch, sharedDesignCode, designCode,
  });
  const joined = 'let sourcingRowSequence = 0;\n' + methods.join('\n');
  vm.runInContext(ts.transpileModule(joined, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { context, calls, changes, previews };
}
const completed = { id: 'sample', sampleCode: 'SMP-1', product: 'Shirt', clientId: '42', stage: 'COMPLETED', activeAttemptId: 'attempt', attempts: [{ id: 'attempt', stage: 'COMPLETED', decision: { value: 'APPROVED' }, bomRevisions: [{ revision: 2, confirmation: { recordedBy: 'owner' }, lines: [{ materialId: 'cotton', quantity: 1.5, unit: 'm' }] }] }] };
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test('client-scoped pages retain eligible confirmed samples, paginate, and auto-fill product with exact source identity', async () => {
  const h = harness();
  h.context.samplingSvc.list = async (input: unknown) => { h.calls.push(input); return { data: { items: [completed, { ...completed, id: 'wrong-client', clientId: '99' }, { ...completed, id: 'not-complete', stage: 'PROGRESS' }], nextRequestId: 'cursor' }, error: null }; };
  await h.context.loadSamplePage('42', null, 1);
  assert.deepEqual(plain(h.calls[0]), { clientId: '42', stage: null, afterRequestId: null, limit: 100 });
  assert.equal(h.context.samples.length, 2);
  assert.equal(h.context.sampleSelection, undefined);
  assert.equal(h.context.cursor, 'cursor');
  h.context.chooseSample('sample');
  assert.deepEqual(plain(h.context.sampleSelection), { clientId: '42', requestId: 'sample', attemptId: 'attempt', bomRevision: 2 });
  assert.deepEqual(plain(h.changes[0]), ['product', 'Shirt', { shouldValidate: true, shouldDirty: true }]);
  // Create hides the material section and must not preload sourcing.
  assert.equal(h.context.sourcingRows, undefined);
  await h.context.loadSamplePage('42', 'cursor', 1);
  assert.equal(h.context.samples.length, 2);
  assert.equal((h.calls[1] as { afterRequestId: string }).afterRequestId, 'cursor');
});

test('reopened Request preloads BOM names with inherited quantity and blank supplier', () => {
  const h = harness();
  h.context.isNewOrder = false;
  h.context.form.getValues = (name: string) => name === 'product' ? 'Shirt' : '';
  h.context.samples = [completed];
  h.context.chooseSample('sample');
  assert.equal(h.context.sampleSelection.requestId, 'sample');
  const rows = h.context.sourcingRows as Array<Record<string, unknown>>;
  assert.deepEqual(plain(rows.map(row => [row.materialId, row.qtyPerPiece, row.providedBy])), [['cotton', '1.5', '']]);
});

test('unapproved/unconfirmed samples and stale client responses cannot become a selection', async () => {
  const h = harness();
  for (const sample of [{ ...completed, attempts: [] }, { ...completed, attempts: [{ ...completed.attempts[0], decision: { value: 'REJECTED' } }] }, { ...completed, attempts: [{ ...completed.attempts[0], bomRevisions: [{ revision: 2, confirmation: null }] }] }]) {
    assert.match(h.context.sampleBlocker(sample), /^SMP-1: /);
    h.context.samples = [sample];
    h.context.chooseSample('sample');
    assert.equal(h.context.sampleSelection, undefined);
  }
  assert.equal(h.context.sampleBlocker(completed), null);
  h.context.samples = [completed];
  h.context.sampleSelection = { requestId: 'sample' };
  h.context.changeClientIdentity(null);
  assert.equal(h.context.sampleSelection, undefined);
  assert.equal(h.context.samples.length, 0);
  h.context.samplingSvc.list = async () => ({ data: { items: [completed], nextRequestId: null }, error: null });
  await h.context.loadSamplePage('42', null, 1);
  assert.equal(h.context.samples.length, 0);
  h.context.chooseSample('sample');
  assert.equal(h.context.sampleSelection, undefined);
});

test('missing or draft BOM and rejected attempts explain the workcode but cannot populate sourcing', () => {
  const { context } = harness();
  const attempt = { ...completed.attempts[0], sampleCode: 'SMPL_TEST_AT-2' };
  for (const [fields, reason] of [
    [{ bomRevisions: [] }, /belum ada BOM/],
    [{ bomRevisions: [...attempt.bomRevisions, { revision: 3, confirmation: null }] }, /BOM.*belum dikonfirmasi/],
    [{ decision: { value: 'REJECTED' } }, /ditolak/],
  ] as const) {
    const sample = { ...completed, stage: 'WAITING_CONFIRMATION', attempts: [{ ...attempt, ...fields }] };
    const message = context.sampleBlocker(sample);
    assert.match(message, /SMPL_TEST_AT-2/);
    assert.match(message, reason);
    context.samples = [sample];
    context.chooseSample(sample.id);
    assert.equal(context.sampleSelection, undefined);
    assert.equal(context.sourcingRows, undefined);
  }
});

test('list errors remain visible without fabricating sample options', async () => {
  const h = harness();
  h.context.samplingSvc.list = async () => ({ data: null, error: new Error('backend unavailable') });
  await h.context.loadSamplePage('42', null, 1);
  assert.equal(h.context.error, 'backend unavailable');
  assert.equal(h.context.samples.length, 0);
});
test('choosing PDFF fills identity, not qty or sample, and reselect keeps manual choice', () => {
  const h = harness();
  const row = { code: 'PDFF_CSC-PNT-02_B-00_PRDN', clientId: '42', productId: 'CSC-PNT-02', product: 'Noir Pants', brand: 'Cassca', quantity: 0 };
  h.context.choosePdff(row);
  assert.deepEqual(Object.fromEntries(h.changes as [string, string][]), {
    clientProductionCode: row.code, brand: 'Cassca', productId: 'CSC-PNT-02', product: 'Noir Pants',
  });
  assert.equal(h.context.sampleSelection, undefined);
  assert.deepEqual(h.previews, [['Cassca', null]]);
  h.context.sampleSelection = { requestId: 'sample' };
  h.context.samples = [{ id: 'sample', clientId: '42', sampleCode: 'SMPL_CSC-14_AT-1', product: 'Noir Pants' }];
  h.context.choosePdff(row);
  assert.equal(h.context.sampleSelection.requestId, 'sample');
});

test('reopened Request without a Product ID only accepts a sample with the same name', () => {
  const h = harness();
  h.context.isNewOrder = false;
  h.context.form.getValues = (name: string) => name === 'product' ? 'Noir Pants' : '';
  h.context.samples = [completed, { ...completed, id: 'correct', product: 'Noir Pants' }];
  h.context.chooseSample('sample');
  assert.equal(h.context.sampleSelection, undefined);
  h.context.chooseSample('correct');
  assert.equal(h.context.sampleSelection.requestId, 'correct');
  assert.equal(h.changes.length, 0);
});

const gena = { code: 'PDFF_LVU-PNT-02_B-05_PRDN', clientId: '42', productId: 'LVU-PNT-02', product: 'Gena Pants', brand: 'Livou', quantity: 0 };
const pleats = { ...completed, id: 'pleats', sampleCode: 'SMPL_LVU-01_AT-21', product: 'Pleats Pants' };
const row = { ...completed, id: 'row', sampleCode: 'SMPL_LVU-14_AT-2', product: 'Row Pants' };
const link = { clientId: '42', client: 'Livou', productId: 'LVU-PNT-02', product: 'Gena Pants', orders: 3, sampleCode: 'SMPL_LVU-01', sampleProduct: 'Pleats Pants' };

test('the first order may use a sample with another name and keeps the production name', () => {
  const h = harness();
  h.context.choosePdff(gena);
  h.changes.length = 0;
  h.context.samples = [pleats, row];
  h.context.chooseSample('pleats');
  assert.equal(h.context.sampleSelection.requestId, 'pleats');
  assert.equal(h.changes.length, 0);
});

test('once linked, a product only accepts attempts of its own design', () => {
  const h = harness();
  h.context.designLinks = [link];
  h.context.choosePdff(gena);
  h.context.samples = [row, pleats];
  h.context.chooseSample('row');
  assert.equal(h.context.sampleSelection, undefined);
  h.context.chooseSample('pleats');
  assert.equal(h.context.sampleSelection.requestId, 'pleats');
});

const card = (id: string, sampleName: string, sampleCode: string, attempt: number, name = sampleName) =>
  ({ id: `42:${id}`, clientId: '42', sampleClientId: '42', brand: 'Livou', name, sampleName, sampleCode, attempt, requestId: id, attemptId: `${id}-attempt`, bomRevision: 1 });

test('choosing a linked PDFF picks the latest completed attempt of that design automatically', () => {
  const h = harness();
  h.context.designLinks = [link];
  h.context.galleryProducts = [card('row', 'Row Pants', 'SMPL_LVU-14', 30), card('at4', 'Pleats Pants', 'SMPL_LVU-01', 4), card('at21', 'Pleats Pants', 'SMPL_LVU-01', 21)];
  h.context.choosePdff(gena);
  assert.equal(h.context.sampleSelection.requestId, 'at21');
});

test('a sample picked first survives the PDFF, but not a later switch to another unlinked product', () => {
  const h = harness();
  h.context.samples = [pleats];
  h.context.sampleSelection = { requestId: 'pleats' };
  h.context.choosePdff(gena);
  assert.equal(h.context.sampleSelection.requestId, 'pleats');
  h.context.samples = [pleats];
  h.context.choosePdff({ ...gena, code: 'PDFF_LVU-TOP-04_B-01_PRDN', productId: 'LVU-TOP-04', product: 'Seraphine Top' });
  assert.equal(h.context.sampleSelection, undefined);
});

test('a gallery card shown under its production name still matches by its Sampling name; the PDFF names the order', () => {
  const h = harness();
  const saved = () => Object.fromEntries(h.changes as [string, string][]);
  h.context.galleryProducts = [card('pleats', 'Pleats Pants', 'SMPL_LVU-01', 12, 'Gena Pants'), card('tee', 'Tee Top', 'SMPL_LVU-20', 5)];
  h.context.samples = [pleats];
  h.context.applyGalleryProduct('42:pleats');
  assert.deepEqual(plain(h.context.sampleSelection), { clientId: '42', requestId: 'pleats', attemptId: 'pleats-attempt', bomRevision: 1 });
  assert.equal(saved().product, 'Pleats Pants');
  h.context.choosePdff(gena);
  assert.equal(h.context.sampleSelection.requestId, 'pleats');
  assert.equal(saved().product, 'Gena Pants');
  assert.equal(saved().productId, 'LVU-PNT-02');
  // Belum tersambung: nama Sampling yang sama tetap memilihkan sample-nya.
  h.context.choosePdff({ ...gena, code: 'PDFF_LVU-TOP-20_B-00_PRDN', productId: 'LVU-TOP-20', product: 'Tee Top' });
  assert.equal(h.context.sampleSelection.requestId, 'tee');
  assert.equal(saved().product, 'Tee Top');
});

test('the production code follows the sample, whichever way it was chosen', () => {
  const h = harness();
  h.context.galleryProducts = [card('row', 'Row Pants', 'SMPL_LVU-14', 2), card('at21', 'Pleats Pants', 'SMPL_LVU-01', 21), card('tee', 'Tee Top', 'SMPL_LVU-20', 5)];
  h.context.designLinks = [link];
  h.context.samples = [pleats, row, { ...completed, id: 'at21', sampleCode: 'SMPL_LVU-01_AT-21', product: 'Pleats Pants' }];
  h.context.applyGalleryProduct('42:row');
  h.context.choosePdff(gena);
  const seraphine = { ...gena, code: 'PDFF_LVU-TOP-04_B-01_PRDN', productId: 'LVU-TOP-04', product: 'Seraphine Top' };
  h.context.choosePdff(seraphine);
  // PDFF belum tersambung: kartu yang dipilih menentukan produknya, jadi kodenya disusun lagi walau PDFF-nya sama.
  h.context.applyGalleryProduct('42:tee');
  h.context.applyGalleryProduct('42:row');
  h.context.applyGalleryProduct('42:row');
  h.context.form.getValues = (name: string) => ({ brand: 'Livou', product: 'Seraphine Top', productId: 'LVU-TOP-04' })[name] ?? '';
  h.context.chooseSample('pleats');
  assert.deepEqual(h.previews, [
    ['Livou', 'SMPL_LVU-14'], ['Livou', 'SMPL_LVU-01'], ['Livou', null], ['Livou', 'SMPL_LVU-20'], ['Livou', 'SMPL_LVU-14'], ['Livou', 'SMPL_LVU-01_AT-21'],
  ]);
  assert.equal(h.context.pdff, seraphine);
});

test('the latest choice wins the code even when older previews answer last; clearing drops them all', async () => {
  const h = harness(['refreshProductionCode', 'clearGallerySelection']);
  const values: Record<string, string> = {};
  h.context.form = { getValues: (name: string) => values[name] ?? '', setValue: (name: string, value: string) => { values[name] = value; } };
  const asked: { args: unknown[]; answer: (code: string | null) => void }[] = [];
  h.context.productionOrderSvc = { previewProductionCode: (...args: unknown[]) => new Promise(resolve => { asked.push({ args, answer: resolve }); }) };
  const settle = () => new Promise(resolve => setImmediate(resolve));

  h.context.galleryProducts = [card('row', 'Row Pants', 'SMPL_LVU-14', 2), { ...card('mii', 'Mii Pants', 'SMPL_CSC-28', 1), id: '2:mii', clientId: '2', sampleClientId: '2', brand: 'Cassca' }];
  h.context.applyGalleryProduct('42:row');
  h.context.applyGalleryProduct('2:mii');
  assert.deepEqual(plain(asked.map(call => call.args)), [['Livou', '', 'SMPL_LVU-14'], ['Cassca', '', 'SMPL_CSC-28']]);
  asked[1].answer('PO/02-CSC/2612/P014/B01/G0035');
  await settle();
  asked[0].answer('PO/01-LVU/2612/P005/B04/G0021');
  await settle();
  assert.equal(values.productionCode, 'PO/02-CSC/2612/P014/B01/G0035');
  assert.equal(h.context.composing, false);

  // Kode lama hilang begitu pilihan berganti, dan tetap kosong bila kode barunya belum pasti.
  h.context.applyGalleryProduct('42:row');
  assert.equal(values.productionCode, '');
  assert.equal(h.context.composing, true);
  asked[2].answer(null);
  await settle();
  assert.equal(values.productionCode, '');
  assert.equal(h.context.composing, false);

  h.context.applyGalleryProduct('2:mii');
  h.context.clearGallerySelection();
  asked[3].answer('PO/02-CSC/2612/P014/B01/G0035');
  await settle();
  assert.equal(values.productionCode, '');
  assert.equal(h.context.composing, false);
});

test('an unmatched PDFF keeps the gallery samples, so a card chosen next still passes the check on save', () => {
  const h = harness();
  h.context.samples = [pleats, row];
  h.context.choosePdff({ ...gena, clientId: '1', code: 'PDFF_LVU-TOP-04_B-01_PRDN', productId: 'LVU-TOP-04', product: 'Seraphine Top' });
  assert.equal(h.context.clientId, '1');
  assert.equal(h.context.sampleSelection, undefined);
  assert.deepEqual(h.context.samples, [pleats, row]);
  assert.equal(h.calls.length, 0);
});

// Satu sample Cassca (client 2) yang juga dipakai Livou (client 1).
const satin = { ...completed, id: 'satin', clientId: '2', sampleCode: 'SMPL_CSC-04_AT-14', product: 'Satin Pants' };
const satinCard = (clientId: string, brand: string, name: string) =>
  ({ ...card('satin', 'Satin Pants', 'SMPL_CSC-04', 14, name), id: `${clientId}:satin`, clientId, brand, sampleClientId: '2', attemptId: 'attempt', bomRevision: 2 });
const sharedLinks = [
  { ...link, clientId: '1', productId: 'LVU-PNT-05', product: 'Lume Satin Pants', sampleCode: 'SMPL_CSC-04', sampleProduct: 'Satin Pants' },
  { ...link, clientId: '2', client: 'Cassca', productId: 'CSC-PNT-05', product: 'Sheen Pants', sampleCode: 'SMPL_CSC-04', sampleProduct: 'Satin Pants' },
];
const lume = { code: 'PDFF_LVU-PNT-05_B-01_PRDN', clientId: '1', productId: 'LVU-PNT-05', product: 'Lume Satin Pants', brand: 'Livou', quantity: 0 };
const sheen = { code: 'PDFF_CSC-PNT-05_B-01_PRDN', clientId: '2', productId: 'CSC-PNT-05', product: 'Sheen Pants', brand: 'Cassca', quantity: 0 };
function sharedHarness(extra: string[] = []) {
  const h = harness(extra);
  h.context.clientId = null;
  h.context.designLinks = sharedLinks;
  h.context.samples = [satin, pleats];
  h.context.galleryProducts = [satinCard('2', 'Cassca', 'Sheen Pants'), satinCard('1', 'Livou', 'Lume Satin Pants')];
  return { ...h, chosen: () => [h.context.clientId, h.context.selectedProductId, plain(h.context.sampleSelection ?? null)] };
}
const owned = { clientId: '2', requestId: 'satin', attemptId: 'attempt', bomRevision: 2 };

test('a PDFF of one brand picks the sample of the partner brand; the order client and the sample owner stay apart', () => {
  const h = sharedHarness();
  h.context.choosePdff(lume);
  assert.deepEqual(h.chosen(), ['1', '1:satin', owned]);
  assert.deepEqual(h.previews, [['Livou', 'SMPL_CSC-04']]);
  // Ganti ke PDFF brand pemiliknya: sample yang sama tetap dipakai, client order dan kartunya berganti.
  h.context.choosePdff(sheen);
  assert.deepEqual(h.chosen(), ['2', '2:satin', owned]);
  assert.deepEqual(h.previews.at(-1), ['Cassca', 'SMPL_CSC-04_AT-14']);
  // Produk lain yang belum tersambung tidak boleh membawa sample pasangan, walau namanya sama.
  h.context.choosePdff({ ...lume, code: 'PDFF_LVU-PNT-30_B-00_PRDN', productId: 'LVU-PNT-30', product: 'Satin Pants' });
  assert.deepEqual(h.chosen(), ['1', undefined, null]);
  assert.deepEqual(h.previews.at(-1), ['Livou', null]);
});

test('both cards of one sample can be chosen in turn and only one is ever selected', () => {
  const h = sharedHarness(['changeGalleryClientFilter', 'clearGallerySelection']);
  const saved = () => Object.fromEntries(h.changes as [string, string][]);
  h.context.applyGalleryProduct('2:satin');
  assert.deepEqual(h.chosen(), ['2', '2:satin', owned]);
  h.context.applyGalleryProduct('1:satin');
  assert.deepEqual(h.chosen(), ['1', '1:satin', owned]);
  assert.equal(saved().brand, 'Livou');
  assert.equal(saved().product, 'Satin Pants');
  assert.deepEqual(h.previews, [['Cassca', 'SMPL_CSC-04'], ['Livou', 'SMPL_CSC-04']]);
  // Filter mengikuti client order, bukan pemilik sample.
  h.context.changeGalleryClientFilter('1');
  assert.deepEqual(h.chosen(), ['1', '1:satin', owned]);
  h.context.changeGalleryClientFilter('all');
  assert.deepEqual(h.chosen(), ['1', '1:satin', owned]);
  h.context.changeGalleryClientFilter('2');
  assert.deepEqual(h.chosen(), [null, undefined, null]);
});

test('a borrowed card is refused for a PDFF that is not linked to its design', () => {
  const h = sharedHarness();
  h.context.choosePdff({ ...lume, code: 'PDFF_LVU-TOP-04_B-01_PRDN', productId: 'LVU-TOP-04', product: 'Seraphine Top' });
  h.context.applyGalleryProduct('1:satin');
  assert.equal(h.context.formError, 'Sample ini milik client lain.');
  assert.deepEqual(h.chosen(), ['1', undefined, null]);
  assert.equal(h.previews.length, 1);
});

test('a reopened Request of the partner brand loads the linked design by code and keeps its owner on the selection', async () => {
  const h = sharedHarness();
  const pages: Record<string, unknown[]> = { '1': [{ ...pleats, clientId: '1' }], SMPL_CSC: [satin, { ...satin, id: 'other', sampleCode: 'SMPL_CSC-040_AT-1' }] };
  h.context.samplingSvc.list = async (input: { clientId: string | null; search?: string }) => {
    h.calls.push(input);
    return { data: { items: input.clientId ? pages[input.clientId] ?? [] : pages.SMPL_CSC, nextRequestId: null }, error: null };
  };
  h.context.isNewOrder = false;
  h.context.clientId = '1';
  h.context.samples = [];
  h.context.form.getValues = (name: string) => ({ brand: 'Livou', product: 'Lume Satin Pants', productId: 'LVU-PNT-05' })[name] ?? '';
  await h.context.loadSamplePage('1', null, 1);
  assert.deepEqual(plain(h.calls), [
    { clientId: '1', stage: null, afterRequestId: null, limit: 100 },
    { clientId: null, stage: null, afterRequestId: null, limit: 100, search: 'SMPL_CSC-04' },
  ]);
  assert.deepEqual(h.context.samples.map((sample: { id: string }) => sample.id), ['pleats', 'satin']);
  h.context.chooseSample('satin');
  assert.deepEqual(plain(h.context.sampleSelection), owned);

  // Halaman berikutnya, desain sendiri, dan client lain tidak meminta daftar tambahan.
  h.calls.length = 0;
  await h.context.loadSamplePage('1', 'cursor', 1);
  h.context.designLinks = [{ ...link, clientId: '1', productId: 'LVU-PNT-05' }];
  await h.context.loadSamplePage('1', null, 1);
  h.context.designLinks = [{ ...sharedLinks[0], clientId: '3', client: 'Jojocara' }];
  await h.context.loadSamplePage('3', null, 1);
  assert.deepEqual(h.calls.map(call => (call as { clientId: string }).clientId), ['1', '1', '3']);

  h.context.designLinks = sharedLinks;
  h.context.samplingSvc.list = async (input: { clientId: string | null }) => input.clientId ? { data: { items: [], nextRequestId: null }, error: null } : { data: null, error: new Error('pasangan gagal dimuat') };
  await h.context.loadSamplePage('1', null, 1);
  assert.equal(h.context.error, 'pasangan gagal dimuat');
});
