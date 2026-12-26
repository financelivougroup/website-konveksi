import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

function harness(responses: { data: unknown; error: unknown }[]) {
  const calls: { name: string; args: unknown }[] = [];
  const exports = {} as typeof import('../src/services/productionOrders.ts');
  const source = readFileSync(new URL('../src/services/productionOrders.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, Error, Number, crypto: { getRandomValues: (bytes: Uint8Array) => bytes.fill(255) }, require: (name: string) => {
      if (name === 'zod') return { z };
      if (name === '@/services/productPhotos') return { productPhotoUrl: () => null };
      if (name === '@/lib/supabase') return { supabase: { rpc: async (name: string, args: unknown) => {
        calls.push({ name, args }); assert.ok(responses.length, 'unexpected RPC'); return responses.shift();
      } } };
      throw new Error(`Unexpected import ${name}`);
    },
  });
  return { service: exports, calls };
}
const selection = { clientId: '42', requestId: 'request', attemptId: 'attempt', bomRevision: 2 };
const input = { actionKey: '12345678-1234-4234-8234-123456789abc', productionCode: 'preview', clientProductionCode: 'client', productId: 'product', product: 'Shirt', brand: 'Buyer', variations: [{ color: 'Navy', size: 'M', plannedQuantity: 20 }], components: [{ key: 'jahit' as const, value: 5000 }], actor: 'forged', sampleSelection: selection };
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test('sample save uses exact reviewed order payload, preserving separate planned quantity and excluding caller actor', async () => {
  const h = harness([{ data: { id: 'PO-1', variations: [] }, error: null }]);
  assert.equal((await h.service.save(input)).error, null);
  assert.deepEqual(plain(h.calls), [{ name: 'order_entry_save_sample_once', args: { p_input: { actionKey: input.actionKey, order: {
    id: null, productionCode: 'preview', clientProductionCode: 'client', productId: 'product', product: 'Shirt', brand: 'Buyer', variations: input.variations, components: input.components,
  }, selection } } }]);
});

test('the code preview sends the chosen sample, and null for what is still unknown', async () => {
  const code = 'PO/01-LVU/2612/P004/B02/G0021';
  const h = harness([{ data: code, error: null }, { data: code, error: null }]);
  assert.equal(await h.service.previewProductionCode('Livou', 'LVU-PNT-05', 'SMPL_CSC-04'), code);
  assert.equal(await h.service.previewProductionCode('Jojocara'), code);
  assert.deepEqual(plain(h.calls), [
    { name: 'production_code_preview', args: { p_brand: 'Livou', p_product_id: 'LVU-PNT-05', p_sample_code: 'SMPL_CSC-04' } },
    { name: 'production_code_preview', args: { p_brand: 'Jojocara', p_product_id: null, p_sample_code: null } },
  ]);
});

test('a half-known code, an unknown client and a failed preview never reach the form', async () => {
  for (const answer of [{ data: 'PO/03-JCR/2612/P…/B…/G0003', error: null }, { data: null, error: null }, { data: 'PO/03-JCR/2612/P001/B01/G0003', error: new Error('offline') }]) {
    assert.equal(await harness([answer]).service.previewProductionCode('Jojocara', null, null), null);
  }
});

test('omitted references keep both RPC signatures intact for a manual client', async () => {
  for (const sampleSelection of [selection, undefined]) {
    const h = harness([{ data: { id: 'PO-1', variations: [] }, error: null }]);
    const result = await h.service.save({ ...input, brand: 'Jojocara', clientProductionCode: undefined, productId: undefined, sampleSelection });
    assert.equal(result.error, null);
    const { args } = plain(h.calls[0]);
    if (sampleSelection) {
      assert.equal(args.p_input.order.productId, null);
      assert.equal(args.p_input.order.clientProductionCode, null);
      assert.deepEqual(args.p_input.selection, selection);
    } else {
      assert.equal(args.p_product_id, null);
      assert.equal(args.p_client_production_code, null);
    }
  }
});

test('blank client references pass through create and legacy edit without changing sample provenance', async () => {
  for (const clientProductionCode of ['', '   ', '  Buyer_REF-01  ']) {
    for (const legacy of [false, true]) {
      const h = harness([{ data: { id: 'PO-1', variations: [] }, error: null }]);
      assert.equal((await h.service.save({ ...input, clientProductionCode, ...(legacy ? { id: 'PO-1', sampleSelection: undefined } : {}) })).error, null);
      const call = plain(h.calls[0]);
      if (legacy) {
        assert.equal(call.args.p_client_production_code, clientProductionCode);
      } else {
        assert.equal(call.args.p_input.order.clientProductionCode, clientProductionCode);
        assert.deepEqual(call.args.p_input.selection, selection);
      }
    }
  }
});

test('Request saves normalize absent plans to explicit null without changing mixed known plans or provenance', async () => {
  const h = harness([{ data: { id: 'PO-1', variations: [] }, error: null }]);
  const variations = [
    { color: 'Navy', size: 'M' },
    { color: 'Black', size: 'S', plannedQuantity: undefined },
    { color: 'White', size: 'L', plannedQuantity: null },
    { color: 'Red', size: 'XL', plannedQuantity: 20 },
  ];
  assert.equal((await h.service.save({ ...input, variations })).error, null);
  assert.deepEqual(plain(h.calls), [{ name: 'order_entry_save_sample_once', args: { p_input: {
    actionKey: input.actionKey,
    order: { id: null, productionCode: 'preview', clientProductionCode: 'client', productId: 'product', product: 'Shirt', brand: 'Buyer',
      variations: [
        { color: 'Navy', size: 'M', plannedQuantity: null },
        { color: 'Black', size: 'S', plannedQuantity: null },
        { color: 'White', size: 'L', plannedQuantity: null },
        { color: 'Red', size: 'XL', plannedQuantity: 20 },
      ], components: input.components }, selection,
  } } }]);
});

test('malformed save responses never masquerade as saved order identities', async () => {
  for (const data of [null, {}, { id: '', variations: [] }, { id: 'PO-1' }]) {
    const h = harness([{ data, error: null }]);
    const result = await h.service.save(input);
    assert.equal(result.data, null);
    assert.match(result.error?.message ?? '', /Invalid.*save response/);
  }
});

test('legacy edits keep their RPC; draft creates can omit samples and supplied plans must be positive safe integers', async () => {
  const h = harness([{ data: { id: 'old', variations: [] }, error: null }]);
  assert.equal((await h.service.save({ ...input, id: 'old', sampleSelection: undefined })).error, null);
  assert.equal(h.calls[0].name, 'order_entry_save');
  for (const bad of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '20', '', false, {}]) {
    assert.ok((await h.service.save({ ...input, variations: [{ color: 'Navy', size: 'M', plannedQuantity: bad }] })).error);
  }
  const draft = harness([{ data: { id: 'new', variations: [] }, error: null }]);
  assert.equal((await draft.service.save({ ...input, sampleSelection: undefined, components: [] })).error, null);
  assert.equal(draft.calls.length, 1);
  assert.equal(draft.calls[0].name, 'order_entry_save');
  assert.deepEqual(plain(draft.calls[0].args).p_components, []);
  assert.deepEqual(plain(draft.calls[0].args).p_variations, input.variations);
  assert.equal(h.calls.length, 1);
});

test('Request readback keeps unknown plans null and never substitutes client quantity', async () => {
  const h = harness([
    { data: { id: 'PO-1', variations: [{ id: 'v1', color: 'Navy', size: 'M', quantity: 7 }] }, error: null },
    { data: { orderId: 'PO-1', revision: 0, snapshot: null, readiness: null, marker: null,
      plans: [{ variationId: 'v1', color: 'Navy', size: 'M', plannedQuantity: null }] }, error: null },
  ]);
  const result = await h.service.fetchById('PO-1');
  assert.equal(result.error, null);
  assert.equal(result.data?.variations[0].plannedQuantity, null);
  assert.equal(result.data?.variations[0].quantity, 7);
});

test('receipt lookup is actor-scoped by the RPC and validates every non-null response', async () => {
  const h = harness([{ data: { id: 'PO-1', variations: [] }, error: null }, { data: null, error: null }, { data: {}, error: null }]);
  assert.equal((await h.service.fetchSampleAction(input.actionKey)).data?.id, 'PO-1');
  assert.deepEqual(plain(h.calls[0]), { name: 'order_entry_sample_action_get', args: { p_input: { actionKey: input.actionKey } } });
  assert.deepEqual(plain(await h.service.fetchSampleAction(input.actionKey)), { data: null, error: null });
  assert.match((await h.service.fetchSampleAction(input.actionKey)).error?.message ?? '', /outcome unverified/);
});

test('UUID action keys use getRandomValues without secure-context randomUUID', () => {
  const h = harness([]);
  assert.equal(h.service.newSampleOrderActionKey(), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
});

test('sample save refuses missing or malformed keys without an unsafe fallback RPC', async () => {
  const h = harness([]);
  for (const actionKey of [undefined, '', 'not-a-uuid']) {
    assert.match((await h.service.save({ ...input, actionKey })).error?.message ?? '', /UUID action key/);
  }
  assert.equal(h.calls.length, 0);
});

test('fetchById reads exact preparation metadata and propagates unapplied backend error honestly', async () => {
  const preparation = { orderId: 'PO-1', revision: 0, snapshot: null, readiness: null, marker: null, plans: [{ variationId: 'v1', color: 'Navy', size: 'M', plannedQuantity: 20 }] };
  const h = harness([{ data: { id: 'PO-1', variations: [{ id: 'v1', color: 'Navy', size: 'M', quantity: 7 }] }, error: null }, { data: preparation, error: null }]);
  const result = await h.service.fetchById('PO-1');
  assert.deepEqual(plain(result.data?.preparation), preparation);
  assert.equal(result.data?.variations[0].plannedQuantity, 20);
  assert.equal(result.data?.variations[0].quantity, 7);
  assert.deepEqual(plain(h.calls[1]), { name: 'production_preparation_get', args: { p_input: { orderId: 'PO-1' } } });
  const error = new Error('function not found');
  const unavailable = harness([{ data: { id: 'PO-1', variations: [] }, error: null }, { data: null, error }]);
  assert.equal((await unavailable.service.fetchById('PO-1')).error, error);
});