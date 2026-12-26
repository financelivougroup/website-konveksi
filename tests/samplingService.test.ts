import assert from 'node:assert/strict';
import * as samplingDomain from '../src/lib/sampling.ts';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const requestId = '11111111-1111-4111-8111-111111111111';
const actionKey = '22222222-2222-4222-8222-222222222222';
const attemptId = '33333333-3333-4333-8333-333333333333';
const initial = { id: requestId, sampleCode: 'SMP-1', clientId: '9223372036854775807', product: 'Shirt', requestDetails: null, revision: 0, stage: 'REQUEST', activeAttemptId: null, attempts: [] };
const receipt = { actionKey, requestId, appliedRevision: 0, request: initial };

function harness(responses: ({ data: unknown; error: unknown } | Error)[]) {
  const calls: { name: string; args: unknown }[] = [];
  const exports: typeof import('../src/services/sampling.ts') = {} as typeof import('../src/services/sampling.ts');
  const source = readFileSync(new URL('../src/services/sampling.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, Error, Date, require: (name: string) => {
      if (name === '@/lib/sampling') return samplingDomain;
      if (name === 'zod') return { z };
      if (name === '@/lib/supabase') return { supabase: { rpc: async (name: string, args: unknown) => {
        calls.push({ name, args });
        assert.ok(responses.length, 'unexpected RPC');
        const response = responses.shift();
        if (response instanceof Error) throw response;
        return response;
      } } };
      throw new Error(`Unexpected import ${name}`);
    },
  });
  return { service: exports, calls };
}
test('list trims optional server search, omits blank and rejects invalid search before RPC', async () => {
  const input = { clientId: null, stage: null, afterRequestId: null, limit: 25 };
  for (const search of ['  MiXeD client  ', '', '   ']) {
    const h = harness([{ data: { items: [initial], nextRequestId: null }, error: null }]);
    assert.equal((await h.service.list({ ...input, search })).error, null);
    assert.deepEqual(plain(h.calls[0]), { name: 'sampling_list', args: { p_input: { ...input, ...(search.trim() ? { search: search.trim() } : {}) } } });
  }
  for (const search of ['x'.repeat(201), null, 123]) {
    const h = harness([]);
    assert.ok((await h.service.list({ ...input, search } as unknown as Parameters<typeof h.service.list>[0])).error instanceof h.service.SamplingInputError);
    assert.equal(h.calls.length, 0);
  }
});

const auditInput = { clientReportedDate: '2026-11-07', note: '', evidenceRef: null };
const audit = { ...auditInput, recordedBy: actionKey, recordedAt: '2026-11-07T04:00:00Z' };
const started = { ...initial, revision: 1, stage: 'PROGRESS', activeAttemptId: attemptId, attempts: [{ id: attemptId, sequence: 1, stage: 'PROGRESS', decision: null, bomRevisions: [], completionDate: null, proofPola: null, polaMaster: null, workNote: null, mediaRefs: [], progressRecordedBy: null, progressRecordedAt: null }] };
const approved = { ...started, revision: 2, stage: 'WAITING_CONFIRMATION', attempts: [{ ...started.attempts[0], stage: 'WAITING_CONFIRMATION', decision: { value: 'APPROVED', audit } }] };
const lines = [{ id: 'DSC-opaque', category: 'Fabric', materialId: 'fabric-blue', quantity: 1.5, unit: 'm' }];
const drafted = { ...approved, revision: 3, attempts: [{ ...approved.attempts[0], bomRevisions: [{ revision: 1, materialSource: 'CLIENT', lines, confirmation: null }] }] };
const completed = { ...drafted, revision: 4, stage: 'COMPLETED', attempts: [{ ...drafted.attempts[0], stage: 'COMPLETED', bomRevisions: [{ revision: 1, materialSource: 'CLIENT', lines, confirmation: audit }] }] };
const target = { actionKey, requestId, attemptId };
const resultFor = <T extends { revision: number }>(request: T) => ({ actionKey, requestId, appliedRevision: request.revision, request });
const ok = (data: unknown) => ({ data, error: null });
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test('Waiting facts save exact readback and recover; null proof allowed, text is not boolean', async () => {
  const waiting = { ...started, revision: 2, stage: 'WAITING_CONFIRMATION', attempts: [{ ...started.attempts[0], stage: 'WAITING_CONFIRMATION' }] };
  const saved = { ...waiting, revision: 3, attempts: [{ ...waiting.attempts[0], polaMaster: 'Master A' }] };
  const input = { ...target, expectedRevision: 2, proofPola: null, polaMaster: 'Master A' };
  const h = harness([ok(resultFor(saved)), ok(saved)]);
  assert.equal((await h.service.saveWaitingDetails(input)).error, null);
  assert.equal(h.calls[0].name, 'sampling_waiting_details_save');
  const recovered = harness([ok(resultFor(saved)), ok(saved)]);
  assert.equal((await recovered.service.recoverOperation({ kind: 'saveWaitingDetails', input })).error, null);
  // After approval the pattern photo can still be completed; the decision comes back untouched.
  const proven = { ...approved, revision: 3, attempts: [{ ...approved.attempts[0], proofPola: 'private/pattern.png' }] };
  const late = await harness([ok(resultFor(proven)), ok(proven)]).service.saveWaitingDetails({ ...input, proofPola: 'private/pattern.png', polaMaster: null });
  assert.equal(late.error, null);
  assert.equal(late.data?.latest.attempts[0].decision?.value, 'APPROVED');
  const bad = harness([]);
  assert.ok((await bad.service.saveWaitingDetails({ ...input, polaMaster: true } as never)).error);
  assert.equal(bad.calls.length, 0);
});
test('Rejected Completed receipts and legacy rejected Progress history remain readable', async () => {
  for (const stage of ['PROGRESS', 'COMPLETED']) {
    const request = { ...started, revision: 2, stage, attempts: [{ ...started.attempts[0], stage, decision: { value: 'REJECTED', audit: { ...audit, note: 'feedback' } } }] };
    assert.equal((await harness([ok(request)]).service.get(requestId)).error, null);
  }
});
test('rejection without a reason passes the frontend contract and sends the empty audit verbatim', async () => {
  const rejected = { ...started, revision: 2, stage: 'COMPLETED', attempts: [{ ...started.attempts[0], stage: 'COMPLETED', decision: { value: 'REJECTED', audit: { ...audit, clientReportedDate: null } } }] };
  const h = harness([ok(resultFor(rejected)), ok(rejected)]);
  const input = { ...target, expectedRevision: 1, decision: 'REJECTED' as const, audit: { ...auditInput, clientReportedDate: null } };
  const result = await h.service.recordDecision(input);
  assert.equal(result.error, null);
  assert.deepEqual(plain(result.data), { receipt: resultFor(rejected), latest: rejected });
  assert.deepEqual(plain(h.calls), [
    { name: 'sampling_record_decision', args: { p_input: input } },
    { name: 'sampling_get', args: { p_input: { requestId } } },
  ]);
  const sent = (h.calls[0].args as { p_input: { audit: unknown } }).p_input.audit;
  assert.deepEqual(plain(sent), { clientReportedDate: null, note: '', evidenceRef: null });
  // The saved aggregate with the same empty audit round-trips through the read contract.
  assert.equal((await harness([ok(rejected)]).service.get(requestId)).error, null);
});
test('Progress manual completion date rejects invalid calendar and mismatched receipt', async () => {
  for (const completionDate of ['2026-02-30', '13/11/2026']) {
    const h = harness([]);
    assert.ok((await h.service.saveProgressDraft({ ...target, expectedRevision: 1, note: '', mediaRefs: [], completionDate })).error);
    assert.equal(h.calls.length, 0);
  }
  const saved = { ...started, revision: 2, attempts: [{ ...started.attempts[0], workNote: '', completionDate: '2026-11-12', progressRecordedBy: actionKey, progressRecordedAt: audit.recordedAt }] };
  const input = { ...target, expectedRevision: 1, note: '', mediaRefs: [], completionDate: '2026-11-12' };
  assert.equal((await harness([ok(resultFor(saved)), ok(saved)]).service.saveProgressDraft(input)).error, null);
  assert.ok((await harness([ok(resultFor(saved))]).service.saveProgressDraft({ ...input, completionDate: '2026-11-11' })).error);
});

test('delete uses strict terminal receipt, exact identity and no aggregate readback', async () => {
  const input = { actionKey, requestId, expectedRevision: 0, confirmationCode: 'SMP-1' };
  const terminal = { actionKey, requestId, deleted: true };
  const h = harness([ok(terminal), ok(terminal)]);
  assert.deepEqual(plain((await h.service.deleteRequest(input)).data), terminal);
  assert.equal((await h.service.deleteRequest(input)).error, null);
  assert.deepEqual(plain(h.calls), Array(2).fill({ name: 'sampling_request_delete', args: { p_input: input } }));
  for (const invalid of [{ ...input, expectedRevision: -1 }, { ...input, expectedRevision: 0.5 }, { ...input, confirmationCode: ' SMP-1' }, { ...input, extra: true }]) {
    const bad = harness([]);
    assert.ok((await bad.service.deleteRequest(invalid)).error instanceof bad.service.SamplingInputError);
    assert.equal(bad.calls.length, 0);
  }
  for (const invalid of [{ ...terminal, deleted: false }, { ...terminal, actionKey: attemptId }, { ...terminal, requestId: attemptId }, { ...terminal, request: initial }]) {
    const bad = harness([ok(invalid)]);
    assert.ok((await bad.service.deleteRequest(input)).error instanceof bad.service.SamplingContractError);
  }
  const sql = { message: 'blocked', code: '23503', details: 'used', hint: '' };
  assert.equal((await harness([{ data: null, error: sql }]).service.deleteRequest(input)).error, sql);
});

for (const [method, name, input, request] of [
  ['startAttempt', 'sampling_start_attempt', { ...target, expectedRevision: 0 }, started],
  ['recordDecision', 'sampling_record_decision', { ...target, expectedRevision: 1, decision: 'APPROVED', audit: auditInput }, approved],
  ['saveBomDraft', 'sampling_save_bom_draft', { ...target, expectedRevision: 2, expectedBomRevision: 0, materialSource: 'CLIENT', lines }, drafted],
  ['saveWaitingBundle', 'sampling_waiting_bundle', { ...target, expectedRevision: 1, proofPola: 'qa-proof', polaMaster: 'qa-master', draft: { expectedBomRevision: 0, materialSource: 'CLIENT', lines }, verdict: { decision: 'APPROVED', audit: auditInput } }, { ...drafted, revision: 4, attempts: [{ ...drafted.attempts[0], proofPola: 'qa-proof', polaMaster: 'qa-master' }] }],
  ['confirmBom', 'sampling_confirm_bom', { ...target, expectedRevision: 3, bomRevision: 1, audit: auditInput }, completed],
] as const) {
  test(`${method} sends reviewed p_input and reads its exact request`, async () => {
    const { service, calls } = harness([ok(resultFor(request)), ok(request)]);
    // Dynamic public method selection is confined to this contract table.
    const invoke = service[method] as (input: unknown) => Promise<{ data: unknown; error: unknown }>;
    const result = await invoke(input);
    assert.equal(result.error, null);
    assert.deepEqual(plain(result.data), { receipt: resultFor(request), latest: request });
    assert.deepEqual(plain(calls), [{ name, args: { p_input: input } }, { name: 'sampling_get', args: { p_input: { requestId } } }]);
  });
}

test('legacy receipts remain readable with unknown source; new draft writes require source and category', async () => {
  const legacy = structuredClone(completed);
  const revision = legacy.attempts[0].bomRevisions[0];
  Reflect.deleteProperty(revision, 'materialSource');
  Reflect.deleteProperty(revision.lines[0], 'category');
  const read = await harness([ok(legacy)]).service.get(requestId);
  assert.equal(read.error, null);
  assert.equal(read.data?.attempts[0].bomRevisions[0].materialSource, null);
  assert.equal(read.data?.attempts[0].bomRevisions[0].lines[0].category, undefined);
  const input = { ...target, expectedRevision: 2, expectedBomRevision: 0, materialSource: 'CLIENT', lines };
  for (const invalid of [{ ...input, materialSource: null }, { ...input, materialSource: 'OTHER' }, { ...input, lines: [{ ...lines[0], category: ' ' }] }, { ...input, lines: revision.lines }]) {
    const h = harness([]);
    assert.ok((await h.service.saveBomDraft(invalid as never)).error instanceof h.service.SamplingInputError);
    assert.equal(h.calls.length, 0);
  }
});

test('draft receipt source and category must exactly match submitted snapshots', async () => {
  const input = { ...target, expectedRevision: 2, expectedBomRevision: 0, materialSource: 'CLIENT' as const, lines };
  for (const field of ['materialSource', 'category']) {
    const wrong = structuredClone(drafted);
    if (field === 'materialSource') wrong.attempts[0].bomRevisions[0].materialSource = 'KONVEKSI';
    else wrong.attempts[0].bomRevisions[0].lines[0].category = 'Other';
    const h = harness([ok(resultFor(wrong))]);
    assert.ok((await h.service.saveBomDraft(input)).error instanceof h.service.SamplingContractError);
    assert.equal(h.calls.length, 1);
  }
});

test('names-only BOM lines send explicit null quantity and preserve historical numbers', async () => {
  const namesOnly = [{ id: 'DSC-opaque', category: 'FABRIC', materialId: 'Katun', quantity: null, unit: 'm' }];
  const namesDrafted = { ...approved, revision: 3, attempts: [{ ...approved.attempts[0], bomRevisions: [{ revision: 1, materialSource: 'CLIENT', lines: namesOnly, confirmation: null }] }] };
  const input = { ...target, expectedRevision: 2, expectedBomRevision: 0, materialSource: 'CLIENT' as const, lines: namesOnly };
  const h = harness([ok(resultFor(namesDrafted)), ok(namesDrafted)]);
  assert.equal((await h.service.saveBomDraft(input)).error, null);
  assert.deepEqual(plain((h.calls[0].args as { p_input: { lines: unknown[] } }).p_input.lines), namesOnly);

  // Omitting quantity normalizes to the explicit null key required by the RPC.
  const omitted = { ...target, expectedRevision: 2, expectedBomRevision: 0, materialSource: 'CLIENT' as const, lines: [{ id: 'DSC-opaque', category: 'FABRIC', materialId: 'Katun', unit: 'm' }] };
  const omittedHarness = harness([ok(resultFor(namesDrafted)), ok(namesDrafted)]);
  assert.equal((await omittedHarness.service.saveBomDraft(omitted)).error, null);
  assert.equal((omittedHarness.calls[0].args as { p_input: { lines: { quantity: unknown }[] } }).p_input.lines[0].quantity, null);

  // Existing readback with a positive historical quantity and a missing key both parse.
  assert.equal((await harness([ok(completed)]).service.get(requestId)).data?.attempts[0].bomRevisions[0].lines[0].quantity, 1.5);
  const missingQuantity = { ...completed, attempts: [{ ...completed.attempts[0], bomRevisions: [{ revision: 1, materialSource: 'CLIENT', lines: [{ id: 'DSC-opaque', category: 'Fabric', materialId: 'Katun', unit: 'm' }], confirmation: audit }] }] };
  const legacyRead = await harness([ok(missingQuantity)]).service.get(requestId);
  assert.equal(legacyRead.error, null);
  assert.equal(legacyRead.data?.attempts[0].bomRevisions[0].lines[0].quantity, null);
});

test('get/list/actionGet use exact read contracts, including empty arrays and nullable receipt', async () => {
  const input = { clientId: null, stage: null, afterRequestId: null, limit: 1 };
  const { service, calls } = harness([ok(initial), ok({ items: [initial], nextRequestId: requestId }), ok({ items: [], nextRequestId: null }), ok(receipt), ok(null)]);
  assert.deepEqual(plain((await service.get(requestId)).data), initial);
  assert.deepEqual(plain((await service.list(input)).data), { items: [initial], nextRequestId: requestId });
  assert.deepEqual(plain((await service.list({ ...input, afterRequestId: requestId })).data), { items: [], nextRequestId: null });
  assert.deepEqual(plain((await service.actionGet(actionKey)).data), receipt);
  assert.deepEqual(plain(await service.actionGet(actionKey)), { data: null, error: null });
  assert.deepEqual(plain(calls[1]), { name: 'sampling_list', args: { p_input: input } });
  assert.deepEqual(plain(calls[3]), { name: 'sampling_action_get', args: { p_input: { actionKey } } });
});

test('backend error object and SQLSTATE metadata propagate unchanged without retry', async () => {
  const backend = { message: 'stale', code: 'P0001', details: 'STALE_REVISION', hint: '' };
  const { service, calls } = harness([{ data: null, error: backend }]);
  const result = await service.startAttempt({ ...target, expectedRevision: 0 });
  assert.equal(result.error, backend);
  assert.equal(result.data, null);
  assert.equal(calls.length, 1);
});

test('ambiguous thrown transport errors preserve exact input/key on caller retry; adapter never invents a retry', async () => {
  const { service, calls } = harness([new Error('Network response lost'), ok(receipt), ok(initial)]);
  const input = { actionKey, clientId: initial.clientId, product: initial.product };
  assert.ok((await service.createRequest(input)).error);
  assert.equal(calls.length, 1);
  assert.equal((await service.createRequest(input)).error, null);
  assert.deepEqual(plain(calls[0]), plain(calls[1]));
});

for (const request of [
  { ...initial, clientId: Number('9223372036854775807') },
  { ...initial, clientId: '092' },
  { ...initial, clientId: '9223372036854775808' },
  { ...initial, revision: Number.MAX_SAFE_INTEGER + 1 },
  { ...initial, attempts: null },
  { ...initial, stage: 'FINISHED' },
  { ...initial, activeAttemptId: attemptId },
  { ...initial, role: 'owner' },
  { ...completed, attempts: [{ ...completed.attempts[0], bomRevisions: [{ revision: 1, lines: [{ ...lines[0], quantity: Infinity }], confirmation: audit }] }] },
  { ...completed, attempts: [{ ...completed.attempts[0], bomRevisions: [{ revision: 1, lines: [], confirmation: audit }] }] },
  { ...completed, attempts: [{ ...completed.attempts[0], decision: null }] },
]) {
  test(`reject malformed aggregate ${JSON.stringify(request)}`, async () => {
    const { service } = harness([ok(request)]);
    const result = await service.get(requestId);
    assert.equal(result.data, null);
    assert.ok(result.error instanceof service.SamplingContractError);
  });
}

test('unknown fields, forged audit, invalid identifiers/dates, duplicate line IDs and unsafe IDs never reach RPC', async () => {
  const { service, calls } = harness([]);
  for (const input of [
    { actionKey, clientId: '01', product: 'Shirt' },
    { actionKey, clientId: Number.MAX_SAFE_INTEGER + 1, product: 'Shirt' },
    { actionKey: actionKey.toUpperCase().replace('22222222', 'AAAA2222'), clientId: '1', product: 'Shirt' },
    { actionKey, clientId: '1', product: 'Shirt', role: 'owner' },
  ]) assert.ok((await service.createRequest(input as Parameters<typeof service.createRequest>[0])).error);
  assert.ok((await service.recordDecision({ ...target, expectedRevision: 1, decision: 'APPROVED', audit: { ...auditInput, clientReportedDate: '2026-02-30' } })).error);
  assert.ok((await service.recordDecision({ ...target, expectedRevision: 1, decision: 'APPROVED', audit } as Parameters<typeof service.recordDecision>[0])).error);
  assert.ok((await service.saveBomDraft({ ...target, expectedRevision: 2, expectedBomRevision: 0, lines: [lines[0], lines[0]] })).error);
  assert.equal(calls.length, 0);
});

test('receipt must match key/request/revision/operation before readback', async () => {
  for (const bad of [
    { ...receipt, actionKey: attemptId },
    { ...receipt, requestId: attemptId },
    { ...receipt, appliedRevision: 1 },
    { ...receipt, request: { ...initial, product: 'Other' } },
  ]) {
    const { service, calls } = harness([ok(bad)]);
    const result = await service.createRequest({ actionKey, clientId: initial.clientId, product: initial.product });
    assert.ok(result.error instanceof service.SamplingContractError);
    assert.equal(calls.length, 1);
  }
  const { service } = harness([ok({ ...receipt, actionKey: attemptId })]);
  assert.ok((await service.actionGet(actionKey)).error);
});

test('successful replay returns old receipt separately from newer current state', async () => {
  const { service } = harness([ok(receipt), ok(completed)]);
  const result = await service.createRequest({ actionKey, clientId: initial.clientId, product: initial.product });
  assert.deepEqual(plain(result.data), { receipt, latest: completed });
});

test('readback failure is visibly unresolved and retains committed receipt, not fake success', async () => {
  const backend = { message: 'offline', code: '503', details: '', hint: '' };
  const { service } = harness([ok(receipt), { data: null, error: backend }]);
  const result = await service.createRequest({ actionKey, clientId: initial.clientId, product: initial.product });
  assert.equal(result.data, null);
  assert.ok(result.error instanceof service.SamplingReadbackError);
  assert.deepEqual(plain(result.error.receipt), receipt);
  assert.equal(result.error.cause, backend);
});

test('older readback or wrong exact target is rejected', async () => {
  for (const readback of [initial, { ...started, id: actionKey }]) {
    const { service } = harness([ok(resultFor(started)), ok(readback)]);
    const result = await service.startAttempt({ ...target, expectedRevision: 0 });
    assert.ok(result.error instanceof service.SamplingReadbackError);
  }
});

test('pagination validates bounds, ordering, continuation and requested filters', async () => {
  const input = { clientId: null, stage: null, afterRequestId: null, limit: 1 };
  for (const page of [
    { items: null, nextRequestId: null },
    { items: [], nextRequestId: requestId },
    { items: [initial], nextRequestId: actionKey },
    { items: [initial, initial], nextRequestId: null },
  ]) {
    const { service } = harness([ok(page)]);
    assert.ok((await service.list(input)).error);
  }
  const { service, calls } = harness([ok({ items: [initial], nextRequestId: null })]);
  assert.ok((await service.list({ ...input, afterRequestId: requestId })).error);
  assert.ok((await service.list({ ...input, limit: 101 })).error);
  assert.equal(calls.length, 1);
});

test('create uses exact camelCase RPC input and exact-target persisted readback, preserving bigint text', async () => {
  const { service, calls } = harness([ok(receipt), ok(initial)]);
  const result = await service.createRequest({ actionKey, clientId: initial.clientId, product: 'Shirt' });
  assert.equal(result.error, null);
  assert.deepEqual(plain(result.data), { receipt, latest: initial });
  assert.deepEqual(plain(calls), [
    { name: 'sampling_create_request', args: { p_input: { actionKey, clientId: initial.clientId, product: 'Shirt' } } },
    { name: 'sampling_get', args: { p_input: { requestId } } },
  ]);
});

const details = { size: 'L', requestDate: '2026-11-11', materialSource: 'KONVEKSI' as const, materials: [{ materialId: 'FAB-1', name: 'Cotton', category: 'Fabric', quantity: 12.5, unit: 'YARD' }], additionalItems: 'Buttons' };
test('rich request create preserves total quantities and source snapshots with exact readback', async () => {
  const request = { ...initial, requestDetails: details };
  const h = harness([ok(resultFor(request)), ok(request)]);
  const input = { actionKey, clientId: initial.clientId, product: initial.product, requestDetails: details };
  assert.equal((await h.service.createRequest(input)).error, null);
  assert.deepEqual(plain(h.calls[0]), { name: 'sampling_create_request', args: { p_input: input } });
});
test('legacy missing request details normalizes to unknown null, including old receipts', async () => {
  const legacy = { ...initial }; Reflect.deleteProperty(legacy, 'requestDetails');
  const h = harness([ok(legacy), ok({ ...receipt, request: legacy })]);
  assert.equal((await h.service.get(requestId)).data?.requestDetails, null);
  assert.equal((await h.service.actionGet(actionKey)).data?.request.requestDetails, null);
});
test('request-only details save and recovery retain exact key, revision and intent', async () => {
  const request = { ...initial, revision: 3, requestDetails: details };
  const input = { actionKey, requestId, expectedRevision: 2, requestDetails: details };
  const h = harness([ok(resultFor(request)), ok(request), ok(resultFor(request)), ok(request)]);
  assert.equal((await h.service.updateRequestDetails(input)).error, null);
  assert.equal((await h.service.recoverOperation({ kind: 'updateRequestDetails', input })).error, null);
  assert.deepEqual(plain(h.calls[0]), { name: 'sampling_request_details_save', args: { p_input: input } });
  assert.equal(h.calls[2].name, 'sampling_action_get');
});
test('invalid request details never reach IO and mismatched receipts are rejected', async () => {
  for (const invalid of [null, { ...details, size: ' ' }, { ...details, requestDate: '2026-02-30' }, { ...details, materials: [] }, { ...details, materialSource: 'OTHER' }, { ...details, materials: [{ ...details.materials[0], quantity: 0 }] }, { ...details, materials: [{ ...details.materials[0], quantity: Infinity }] }, { ...details, extra: true }]) {
    const h = harness([]);
    assert.ok((await h.service.createRequest({ actionKey, clientId: initial.clientId, product: initial.product, requestDetails: invalid } as never)).error instanceof h.service.SamplingInputError);
    assert.equal(h.calls.length, 0);
  }
  const input = { actionKey, requestId, expectedRevision: 0, requestDetails: details };
  for (const request of [{ ...initial, revision: 1, requestDetails: { ...details, size: 'S' } }, { ...started, requestDetails: details }]) {
    const h = harness([ok(resultFor(request))]);
    assert.ok((await h.service.updateRequestDetails(input)).error instanceof h.service.SamplingContractError);
    assert.equal(h.calls.length, 1);
  }
});

const mediaRef = { path: `${requestId}/${attemptId}/44444444-4444-4444-8444-444444444444.jpg`, contentType: 'image/jpeg', mediaType: 'PHOTO', sizeBytes: 10 };
test('Progress draft saves empty work; submit requires uploaded same-attempt references, never caller audit', async () => {
  const draft = { ...started, revision: 2, attempts: [{ ...started.attempts[0], workNote: '', mediaRefs: [], progressRecordedBy: actionKey, progressRecordedAt: audit.recordedAt }] };
  const input = { ...target, expectedRevision: 1, note: '', mediaRefs: [] };
  const h = harness([ok(resultFor(draft)), ok(draft)]);
  assert.equal((await h.service.saveProgressDraft(input)).error, null);
  assert.deepEqual(plain(h.calls[0]), { name: 'sampling_progress_save', args: { p_input: input } });
  for (const bad of [input, { ...input, note: 'work' }, { ...input, note: ' ', mediaRefs: [mediaRef] }, { ...input, note: 'work', mediaRefs: [{ ...mediaRef, path: mediaRef.path.replace(requestId, actionKey) }] }, { ...input, note: 'work', mediaRefs: [mediaRef], recordedBy: actionKey }]) {
    const invalid = harness([]);
    assert.ok((await invalid.service.submitProgress(bad)).error instanceof invalid.service.SamplingInputError);
    assert.equal(invalid.calls.length, 0);
  }
});
test('Progress submit accepts undecided Waiting, validates receipt and recovers exact original intent', async () => {
  const input = { ...target, expectedRevision: 1, completionDate: '2026-11-13', note: '', mediaRefs: [mediaRef] };
  const waiting = { ...started, revision: 2, stage: 'WAITING_CONFIRMATION', attempts: [{ ...started.attempts[0], completionDate: input.completionDate, stage: 'WAITING_CONFIRMATION', workNote: input.note, mediaRefs: [mediaRef], progressRecordedBy: actionKey, progressRecordedAt: audit.recordedAt }] };
  const h = harness([ok(resultFor(waiting)), ok(waiting), ok(resultFor(waiting)), ok(waiting)]);
  assert.equal((await h.service.submitProgress(input)).error, null);
  assert.equal((await h.service.recoverOperation({ kind: 'submitProgress', input })).error, null);
  assert.equal(h.calls[0].name, 'sampling_progress_submit');
  const bad = { ...waiting, attempts: [{ ...waiting.attempts[0], workNote: 'different' }] };
  assert.equal((await harness([ok(resultFor(bad))]).service.submitProgress(input)).error?.code, 'INVALID_RPC_RESPONSE');
});

test('testing waiver sends exact opt-in and requires audited empty-media receipt and date', async () => {
  const input = { ...target, expectedRevision: 1, completionDate: '2026-11-13', note: 'Testing', mediaRefs: [], allowMissingEvidenceForTesting: true };
  const waiting = { ...started, revision: 2, stage: 'WAITING_CONFIRMATION', attempts: [{ ...started.attempts[0], completionDate: input.completionDate, stage: 'WAITING_CONFIRMATION', workNote: input.note, mediaRefs: [], progressRecordedBy: actionKey, progressRecordedAt: audit.recordedAt, evidenceWaivedForTesting: true, evidenceWaivedBy: actionKey, evidenceWaivedAt: audit.recordedAt }] };
  const h = harness([ok(resultFor(waiting)), ok(waiting)]);
  assert.equal((await h.service.submitProgress(input)).error, null);
  assert.deepEqual(plain(h.calls[0].args.p_input), input);
  assert.ok((await harness([]).service.submitProgress({ ...input, completionDate: null })).error);
  const invalid = harness([]);
  assert.ok((await invalid.service.submitProgress({ ...input, note: '' })).error instanceof invalid.service.SamplingInputError);
  assert.equal(invalid.calls.length, 0);
  const bad = { ...waiting, attempts: [{ ...waiting.attempts[0], evidenceWaivedBy: null }] };
  assert.equal((await harness([ok(resultFor(bad))]).service.submitProgress(input)).error?.code, 'INVALID_RPC_RESPONSE');
});

for (const variant of ['legacy omitted', 'default false/null/null', 'opted-in audited'] as const) {
  test(`waiver RPC fields survive strict get/list/receipt/write/recovery parsing: ${variant}`, async () => {
    const optedIn = variant === 'opted-in audited';
    const waiver = variant === 'legacy omitted' ? {} : {
      evidenceWaivedForTesting: optedIn,
      evidenceWaivedBy: optedIn ? actionKey : null,
      evidenceWaivedAt: optedIn ? audit.recordedAt : null,
    };
    const request = {
      ...started, revision: optedIn ? 2 : 1, stage: optedIn ? 'WAITING_CONFIRMATION' : 'PROGRESS',
      attempts: [{ ...started.attempts[0], ...waiver,
        ...(optedIn ? { stage: 'WAITING_CONFIRMATION', workNote: 'Testing', completionDate: '2026-11-13', progressRecordedBy: actionKey, progressRecordedAt: audit.recordedAt } : {}),
      }],
    };
    const mutationReceipt = resultFor(request);
    const h = harness([ok(request), ok({ items: [request], nextRequestId: null }), ok(mutationReceipt), ok(mutationReceipt), ok(request), ok(mutationReceipt), ok(request)]);
    const read = await h.service.get(requestId);
    assert.equal(read.error, null);
    assert.deepEqual(plain(read.data), request);
    const listed = await h.service.list({ clientId: null, stage: null, afterRequestId: null, limit: 25 });
    assert.equal(listed.error, null);
    assert.deepEqual(plain(listed.data), { items: [request], nextRequestId: null });
    const receiptRead = await h.service.actionGet(actionKey);
    assert.equal(receiptRead.error, null);
    assert.deepEqual(plain(receiptRead.data), mutationReceipt);
    const input = { ...target, expectedRevision: 0 };
    const submitInput = { ...target, expectedRevision: 1, completionDate: '2026-11-13', note: 'Testing', mediaRefs: [], allowMissingEvidenceForTesting: true };
    const written = optedIn ? await h.service.submitProgress(submitInput) : await h.service.startAttempt(input);
    assert.equal(written.error, null);
    assert.deepEqual(plain(written.data), { receipt: mutationReceipt, latest: request });
    const recovered = await h.service.recoverOperation(optedIn ? { kind: 'submitProgress', input: submitInput } : { kind: 'startAttempt', input });
    assert.equal(recovered.error, null);
    assert.deepEqual(plain(recovered.data), { receipt: mutationReceipt, latest: request });
    assert.deepEqual(h.calls.map(call => call.name), ['sampling_get', 'sampling_list', 'sampling_action_get', optedIn ? 'sampling_progress_submit' : 'sampling_start_attempt', 'sampling_get', 'sampling_action_get', 'sampling_get']);
  });
}

test('waiver compatibility does not strip unrelated attempt keys: exact receipt error path', async () => {
  const request = { ...started, attempts: [{ ...started.attempts[0], evidenceWaivedForTesting: false, evidenceWaivedBy: null, evidenceWaivedAt: null, unrelatedAttemptField: true }] };
  const h = harness([ok(resultFor(request))]);
  const result = await h.service.actionGet(actionKey);
  assert.equal(result.data, null);
  assert.ok(result.error instanceof h.service.SamplingContractError);
  const issues = JSON.parse(result.error.message);
  assert.deepEqual(issues.map((issue: { code: string; path: unknown; keys: string[] }) => ({ code: issue.code, path: issue.path, keys: issue.keys })), [
    { code: 'unrecognized_keys', path: ['request', 'attempts', 0], keys: ['unrelatedAttemptField'] },
  ]);
  assert.equal(h.calls.length, 1);
});

test('manual PIC Client roundtrips unchanged and legacy details remain compatible', async () => {
  const requestDetails = { ...details, picClient: 'Ibu Ayu · Purchasing' };
  const request = { ...initial, requestDetails };
  const h = harness([ok(resultFor(request)), ok(request)]);
  const input = { actionKey, clientId: initial.clientId, product: initial.product, requestDetails };
  assert.equal((await h.service.createRequest(input)).error, null);
  assert.deepEqual(plain(h.calls[0]), { name: 'sampling_create_request', args: { p_input: input } });
  const legacy = harness([ok({ ...initial, requestDetails: details })]);
  assert.equal((await legacy.service.get(requestId)).data?.requestDetails?.picClient, undefined);
  const mismatched = harness([ok(resultFor({ ...request, requestDetails: { ...requestDetails, picClient: 'Other person' } }))]);
  assert.ok((await mismatched.service.createRequest(input)).error instanceof mismatched.service.SamplingContractError);
  assert.equal(mismatched.calls.length, 1);
  const updateInput = { actionKey, requestId, expectedRevision: 0, requestDetails };
  const updated = { ...request, revision: 1 };
  const recovery = harness([ok(resultFor(updated)), ok(updated), ok(resultFor(updated)), ok(updated)]);
  assert.equal((await recovery.service.updateRequestDetails(updateInput)).error, null);
  assert.equal((await recovery.service.recoverOperation({ kind: 'updateRequestDetails', input: updateInput })).error, null);
  assert.deepEqual(plain(recovery.calls[0]), { name: 'sampling_request_details_save', args: { p_input: updateInput } });
  const invalid = harness([]);
  assert.ok((await invalid.service.createRequest({ ...input, requestDetails: { ...requestDetails, picClient: 123 } } as never)).error);
  assert.equal(invalid.calls.length, 0);
});
test('unconfirmed draft survives Waiting and rejection but not undecided Progress', async () => {
  const pending = { ...drafted, attempts: [{ ...drafted.attempts[0], decision: null }] };
  const rejected = { ...drafted, stage: 'PROGRESS', attempts: [{ ...drafted.attempts[0], stage: 'PROGRESS', decision: {value: 'REJECTED', audit} }] };
  const invalid = { ...rejected, attempts: [{ ...rejected.attempts[0], decision: null }] };
  const h = harness([ok(pending), ok(rejected), ok(invalid)]);
  for (const item of [pending, rejected]) {
    const read = await h.service.get(requestId);
    assert.equal(read.data?.stage, item.stage);
    assert.equal(read.data?.attempts[0].bomRevisions.length, 1);
  }
  assert.ok((await h.service.get(requestId)).error);
});

test('full sampling code survives get and exact delete confirmation; bad numbers are rejected', async () => {
  const sampleCode = 'SMPL_CSC-01_AT-2';
  const h = harness([ok({ ...initial, sampleCode }), ok({ actionKey, requestId, deleted: true })]);
  assert.equal((await h.service.get(requestId)).data?.sampleCode, sampleCode);
  const input = { actionKey, requestId, expectedRevision: 0, confirmationCode: sampleCode };
  assert.equal((await h.service.deleteRequest(input)).error, null);
  for (const confirmationCode of ['SMPL_CSC-14', 'SMPL_CSC-0_AT-1', 'SMPL_CSC-1_AT-0', sampleCode + ' ']) {
    assert.ok((await h.service.deleteRequest({ ...input, confirmationCode })).error instanceof h.service.SamplingInputError);
  }
  assert.equal(h.calls.length, 2);
});

test('attempt design versions are optional nullable positive integers', async () => {
  const read = (designVersion: unknown) => harness([ok({ ...started, attempts: [{ ...started.attempts[0], designVersion }] })]).service.get(requestId);
  for (const value of [null, 3]) assert.equal((await read(value)).data?.attempts[0].designVersion, value);
  for (const value of ['3', 1.5, 0, -1]) assert.ok((await read(value)).error);
});

test('recovery follows a later retry for the same product and attempt history, not a changed identity', async () => {
  const sampleCode = 'SMPL_CSC-14_AT-3';
  const first = { ...started, sampleCode };
  const nextId = '44444444-4444-4444-8444-444444444444';
  const latest = { ...first, sampleCode: 'SMPL_CSC-14_AT-8', revision: 3, activeAttemptId: nextId, attempts: [
    { ...started.attempts[0], sampleCode, decision: { value: 'REJECTED', audit } },
    { ...started.attempts[0], id: nextId, sequence: 2, sampleCode: 'SMPL_CSC-14_AT-8' },
  ] };
  const recover = (data: unknown) => harness([ok(resultFor(first)), ok(data)]).service.recoverOperation({
    kind: 'startAttempt', input: { ...target, expectedRevision: 0 },
  });
  const projected = { ...first, attempts: [{ ...first.attempts[0], sampleCode }] };
  assert.equal((await recover(projected)).error, null);
  assert.equal((await recover(latest)).data?.latest.attempts[0].sampleCode, sampleCode);
  assert.ok((await recover({ ...first, revision: 2, sampleCode: latest.sampleCode })).error);
  const attempts = latest.attempts.map(entry => ({ ...entry, sampleCode: undefined }));
  assert.equal((await recover({ ...latest, attempts })).error, null);
  for (const code of ['SMPL_CSC-15_AT-8', 'SMPL_CSC-14_AT-2']) {
    assert.ok((await recover({ ...latest, sampleCode: code, attempts })).error);
  }
  assert.ok((await recover({ ...latest, attempts: [{ ...latest.attempts[0], id: actionKey }, latest.attempts[1]] })).error);
});