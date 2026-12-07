import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function harness() {
  const source = readFileSync(new URL('../src/components/OrderEntry/OrderEntryDialog.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('dialog.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const methods: string[] = [];
  const names = ['defaultMaterialProvidedBy', 'newSourcingRow', 'sourcingRowsFromBom', 'eligibleSample', 'loadSamplePage', 'chooseSample', 'changeClientIdentity'];
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)) methods.push(node.getText(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  const calls: unknown[] = [];
  const changes: unknown[] = [];
  const context = vm.createContext({
    Error, Boolean, Number, String, Map, Set, Array, clientId: '42', samples: [], sampleSelection: undefined, isNewOrder: true,
    setSourcingRows: (value: unknown) => { context.sourcingRows = value; },
    sampleLoadGeneration: { current: 1 },
    samplingSvc: { list: async (input: unknown) => { calls.push(input); return { data: { items: [], nextRequestId: null }, error: null }; } },
    setSamples: (value: unknown) => { context.samples = typeof value === 'function' ? value(context.samples) : value; },
    setClientId: (value: unknown) => { context.clientId = value; },
    setSampleSelection: (value: unknown) => { context.sampleSelection = value; },
    setSampleCursor: (value: unknown) => { context.cursor = value; },
    setSampleError: (value: unknown) => { context.error = value; },
    setSampleLoading: () => {},
    form: { setValue: (...args: unknown[]) => changes.push(args) },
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
  assert.deepEqual(plain(h.calls[0]), { clientId: '42', stage: 'COMPLETED', afterRequestId: null, limit: 100 });
  assert.equal(h.context.samples.length, 1);
  assert.equal(h.context.cursor, 'cursor');
  h.context.chooseSample('sample');
  assert.deepEqual(plain(h.context.sampleSelection), { clientId: '42', requestId: 'sample', attemptId: 'attempt', bomRevision: 2 });
  assert.deepEqual(plain(h.changes[0]), ['product', 'Shirt', { shouldValidate: true, shouldDirty: true }]);
  assert.deepEqual(plain((h.context.sourcingRows as Array<Record<string, unknown>>).map(row => [row.materialId, row.providedBy])), [['cotton', 'KONVEKSI']]);
  await h.context.loadSamplePage('42', 'cursor', 1);
  assert.equal(h.context.samples.length, 1);
  assert.equal((h.calls[1] as { afterRequestId: string }).afterRequestId, 'cursor');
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

test('list errors remain visible without fabricating sample options', async () => {
  const h = harness();
  h.context.samplingSvc.list = async () => ({ data: null, error: new Error('backend unavailable') });
  await h.context.loadSamplePage('42', null, 1);
  assert.equal(h.context.error, 'backend unavailable');
  assert.equal(h.context.samples.length, 0);
});
