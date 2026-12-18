import assert from 'node:assert/strict';
import test from 'node:test';
import { copyVariationPlans, plannedActualDelta, createProductionBomSnapshot, derivePreparationStep } from '../src/lib/productionPreparation.ts';
import type { SamplingRequest } from '../src/types/sampling.ts';

const selection = { clientId: 'client-1', requestId: 'request-1', attemptId: 'attempt-1', bomRevision: 1 };
function eligibleRequest(): SamplingRequest {
  const audit = { recordedBy: 'account-1', recordedAt: '2026-11-07T00:00:00Z', clientReportedDate: '2026-11-07', note: '', evidenceRef: 'confirmation-1' };
  return { id: 'request-1', clientId: 'client-1', sampleCode: 'SAMPLE-1', product: 'Dress', revision: 4,
    stage: 'COMPLETED', activeAttemptId: 'attempt-1', attempts: [{ id: 'attempt-1', sequence: 1,
      stage: 'COMPLETED', decision: { value: 'APPROVED', audit }, bomRevisions: [{ revision: 1,
        confirmation: audit, lines: [{ id: 'line-1', materialId: 'fabric-1', quantity: 1.5, unit: 'm' }] }] }] };
}

test('snapshot copies exact eligible source provenance and stays independent of later sample edits', () => {
  const request = eligibleRequest();
  const source = structuredClone(request);
  const selected = { ...selection };
  const snapshot = createProductionBomSnapshot('order-1', request, selected);
  assert.deepEqual(snapshot.source, { ...selection, sampleCode: 'SAMPLE-1', requestRevision: 4 });
  assert.equal(snapshot.productionOrderId, 'order-1');
  assert.deepEqual(snapshot.lines, request.attempts[0].bomRevisions[0].lines);
  assert.notEqual(snapshot.lines, request.attempts[0].bomRevisions[0].lines);
  assert.notEqual(snapshot.lines[0], request.attempts[0].bomRevisions[0].lines[0]);
  assert.notEqual(snapshot.confirmation, request.attempts[0].bomRevisions[0].confirmation);
  assert.deepEqual(request, source);
  const expected = structuredClone(snapshot);
  // Simulate an independently loaded/editable source record, bypassing readonly types deliberately.
  const mutable = request as unknown as { sampleCode: string; attempts: { bomRevisions: { lines: { quantity: number }[]; confirmation: { note: string } }[] }[] };
  mutable.sampleCode = 'changed';
  mutable.attempts[0].bomRevisions[0].lines[0].quantity = 99;
  mutable.attempts[0].bomRevisions[0].confirmation.note = 'changed';
  selected.bomRevision = 9;
  assert.deepEqual(snapshot, expected);
});

test('snapshot preserves explicit source/category and legacy unknown without inference', () => {
  const legacy = eligibleRequest();
  assert.equal(createProductionBomSnapshot('order', legacy, selection).materialSource, null);
  const request = eligibleRequest();
  const revision = request.attempts[0].bomRevisions[0];
  Object.assign(revision, { materialSource: 'KONVEKSI' });
  Object.assign(revision.lines[0], { category: 'Fabric' });
  const snapshot = createProductionBomSnapshot('order', request, selection);
  Object.assign(revision, { materialSource: 'CLIENT' });
  Object.assign(revision.lines[0], { category: 'Changed' });
  assert.equal(snapshot.materialSource, 'KONVEKSI');
  assert.equal(snapshot.lines[0].category, 'Fabric');
});

test('snapshot rejects cross-client, stale, rejected, unconfirmed and missing source selections', () => {
  const request = eligibleRequest();
  for (const mismatch of [{ clientId: 'other' }, { requestId: 'other' }, { attemptId: 'other' }, { bomRevision: 2 }]) {
    assert.throws(() => createProductionBomSnapshot('order-1', request, { ...selection, ...mismatch }), /eligible/i);
  }
  const attempt = request.attempts[0];
  for (const invalid of [
    { ...request, stage: 'WAITING_CONFIRMATION' as const },
    { ...request, attempts: [{ ...attempt, decision: { ...attempt.decision!, value: 'REJECTED' as const } }] },
    { ...request, attempts: [{ ...attempt, bomRevisions: [{ ...attempt.bomRevisions[0], confirmation: null }] }] },
  ]) assert.throws(() => createProductionBomSnapshot('order-1', invalid, selection), /eligible/i);
  assert.throws(() => createProductionBomSnapshot(' ', request, selection), /order/i);
});

test('signed actual-minus-plan delta preserves unknown versus explicit zero and validates both quantities', () => {
  for (const [plan, actual, expected] of [[10, 12, 2], [10, 8, -2], [10, 10, 0], [0, 0, 0], [10, 0, -10]]) {
    assert.equal(plannedActualDelta(plan, actual), expected);
  }
  for (const missing of [null, undefined]) {
    assert.equal(plannedActualDelta(missing, 10), null);
    assert.equal(plannedActualDelta(10, missing), null);
  }
  for (const invalid of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => plannedActualDelta(invalid, 10), /quantity/i);
    assert.throws(() => plannedActualDelta(10, invalid), /quantity/i);
    assert.throws(() => plannedActualDelta(null, invalid), /quantity/i);
  }
});

test('variation plan copies are independent of client quantities and reject ambiguous or invalid references', () => {
  const input = [{ variationId: 'v-1', plannedQuantity: 12, quantity: 99 }];
  const plans = copyVariationPlans(input, ['v-1', 'v-2']);
  assert.deepEqual(plans, [{ variationId: 'v-1', plannedQuantity: 12 }]);
  input[0].plannedQuantity = 18;
  input[0].quantity = 1;
  assert.equal(plans[0].plannedQuantity, 12);
  assert.deepEqual(copyVariationPlans([], ['v-1']), []);
  assert.deepEqual(copyVariationPlans([{ variationId: 'v-1', plannedQuantity: 0 }], ['v-1']), [{ variationId: 'v-1', plannedQuantity: 0 }]);
  for (const invalid of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => copyVariationPlans([{ variationId: 'v-1', plannedQuantity: invalid }], ['v-1']), /quantity/i);
  }
  for (const ids of [[], ['other'], ['v-1', 'v-1'], [' ']]) {
    assert.throws(() => copyVariationPlans(input, ids), /variation/i);
  }
  assert.throws(() => copyVariationPlans([input[0], input[0]], ['v-1']), /variation/i);
  assert.throws(() => copyVariationPlans([{ variationId: ' ', plannedQuantity: 1 }], [' ']), /variation/i);
});

const ready = { ready: true, picId: 'staff-1', date: '2026-11-07', evidenceRef: 'attachment-1' };
const unready = { ready: false, picId: null, date: null, evidenceRef: null };

test('only three valid manual readiness items select Cutting, without creating execution facts', () => {
  const all = { fabric: { ...ready }, material: { ...ready }, marker: { ...ready } };
  const before = structuredClone(all);
  assert.equal(derivePreparationStep(all), 'CUTTING');
  assert.deepEqual(all, before);
  for (const key of ['fabric', 'material', 'marker'] as const) {
    assert.equal(derivePreparationStep({ ...all, [key]: unready }), 'PREPARATION');
    for (const invalid of [
      { ...ready, picId: null }, { ...ready, picId: ' ' },
      { ...ready, date: null }, { ...ready, date: '2026-02-30' },
      { ...ready, date: '2026-13-01' }, { ...ready, date: '2026-11-07T00:00:00Z' },
      { ...ready, evidenceRef: null }, { ...ready, evidenceRef: ' ' },
    ]) assert.equal(derivePreparationStep({ ...all, [key]: invalid }), 'PREPARATION');
  }
  assert.equal(derivePreparationStep({ fabric: unready, material: unready, marker: unready }), 'PREPARATION');
});
test('production snapshot keeps the approved full code including its attempt', () => {
  const sampleCode = 'SMPL_CSC-14_AT-8';
  const request = eligibleRequest();
  const snapshot = createProductionBomSnapshot('order-1', { ...request, sampleCode,
    attempts: [{ ...request.attempts[0], sampleCode }] }, selection);
  assert.equal(snapshot.source.sampleCode, sampleCode);
});
