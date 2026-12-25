import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { productIdFromClientCode } from '../src/lib/clientProductionCodes.ts';
import { isSameDesign, sampleForPdff, sampleMismatch } from '../src/lib/designLinks.ts';

function harness() {
  const source = readFileSync(new URL('../src/components/OrderEntry/OrderEntryDialog.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('dialog.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const methods: string[] = [];
  const names = ['defaultMaterialProvidedBy', 'newSourcingRow', 'positiveRate', 'sourcingRowsFromBom', 'mergeSourcingRowsWithBom', 'sampleBlocker', 'eligibleSample', 'loadSamplePage', 'chooseSample', 'changeClientIdentity', 'choosePdff'];
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)) methods.push(node.getText(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  const calls: unknown[] = [];
  const changes: unknown[] = [];
  const context = vm.createContext({
    Error, Boolean, Number, String, Map, Set, Array, pdff: null, clientId: '42', samples: [], sampleSelection: undefined, isNewOrder: true,
    readOnly: false, saving: false,
    setPickerOpen: () => {}, setPdff: (value: unknown) => { context.pdff = value; },
    setError: () => {}, refreshProductionCode: (brand: string) => { context.previewBrand = brand; },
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
    galleryProducts: [], setGalleryClientFilter: () => {}, productIdFromClientCode,
    designLinks: [], isSameDesign, sampleForPdff, sampleMismatch,
  });
  const joined = 'let sourcingRowSequence = 0;\n' + methods.join('\n');
  vm.runInContext(ts.transpileModule(joined, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { context, calls, changes };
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
  for (const sample of [{ ...completed, attempts: [] }, { ...completed, attempts: [{ ...completed.attempts[0], decision: { value: 'REJECTED' } }] }, { ...completed, attempts: [{ ...completed.attempts[0], bomRevisions: [{ revision: 2, confirmation: null }] }] }]) assert.equal(h.context.eligibleSample(sample, '42'), false);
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
  assert.equal(h.context.previewBrand, 'Cassca');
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

test('choosing a linked PDFF picks the latest completed attempt of that design automatically', () => {
  const h = harness();
  h.context.designLinks = [link];
  const card = (id: string, name: string, sampleCode: string, attempt: number) =>
    ({ id, clientId: '42', name, sampleCode, attempt, requestId: id, attemptId: `${id}-attempt`, bomRevision: 1 });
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
