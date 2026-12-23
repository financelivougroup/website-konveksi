import assert from 'node:assert/strict';
import test from 'node:test';
import { saveSamplingProgressDraft, submitSamplingProgress, canConfirmSamplingBom, confirmSamplingBom, isSamplingProductionEligible, saveSamplingBomDraft, canRecordSamplingDecision, createSamplingRequest, isSamplingAttemptBillable, recordSamplingDecision, startSamplingAttempt } from '../src/lib/sampling.ts';

const audit = { recordedBy: 'account-1', recordedAt: '2026-11-07T01:00:00Z', clientReportedDate: '2026-11-06', note: 'Client feedback', evidenceRef: 'evidence-1' };

function startedRequest() {
  return startSamplingAttempt(createSamplingRequest(identity), { expectedRevision: 0, attemptId: 'attempt-1' });
}

test('Owner, Inventory and Finance may record decisions; rejected attempts remain billable through manual retry', () => {
  for (const role of ['owner', 'inventory', 'finance'] as const) {
    assert.equal(canRecordSamplingDecision(role), true);
    const approved = recordSamplingDecision(waitingRequest(), { expectedRevision: 3, attemptId: 'attempt-1', role, decision: 'APPROVED', audit });
    assert.equal(approved.stage, 'WAITING_CONFIRMATION');
  }
  for (const role of ['supervisor', 'staff'] as const) {
    assert.equal(canRecordSamplingDecision(role), false);
    assert.throws(() => recordSamplingDecision(waitingRequest(), { expectedRevision: 3, attemptId: 'attempt-1', role, decision: 'APPROVED', audit }));
  }
  const started = waitingRequest();
  const rejected = recordSamplingDecision(started, { expectedRevision: 3, attemptId: 'attempt-1', role: 'inventory', decision: 'REJECTED', audit });
  assert.equal(rejected.stage, 'COMPLETED');
  assert.equal(rejected.attempts[0].stage, 'COMPLETED');
  assert.equal(rejected.attempts[0].bomRevisions.length, 0);
  assert.equal(isSamplingProductionEligible(rejected, { clientId: identity.clientId, requestId: identity.id, attemptId: 'attempt-1', bomRevision: 1 }), false);
  assert.equal(rejected.attempts.length, 1);
  assert.equal(isSamplingAttemptBillable(rejected.attempts[0]), true);
  const next = startSamplingAttempt(rejected, { expectedRevision: 4, attemptId: 'attempt-2' });
  assert.equal(next.sampleCode, identity.sampleCode);
  assert.equal(next.activeAttemptId, 'attempt-2');
  assert.equal(next.attempts[1].sequence, 2);
  assert.deepEqual(next.attempts[0], rejected.attempts[0]);
  assert.equal(started.attempts[0].decision, null);
  assert.throws(() => startSamplingAttempt(rejected, { expectedRevision: 3, attemptId: 'attempt-2' }));
  assert.throws(() => startSamplingAttempt(rejected, { expectedRevision: 4, attemptId: 'attempt-1' }));
  assert.throws(() => recordSamplingDecision(rejected, { expectedRevision: 4, attemptId: 'attempt-1', role: 'owner', decision: 'APPROVED', audit }));
  assert.throws(() => recordSamplingDecision(next, { expectedRevision: 5, attemptId: 'attempt-1', role: 'owner', decision: 'APPROVED', audit }));
});

const lines = [{ id: 'line-1', category: 'Fabric', materialId: 'fabric-1', quantity: 1.5, unit: 'm' }];
const selection = { clientId: 'client-1', requestId: 'request-1', attemptId: 'attempt-1', bomRevision: 1 };

function approvedRequest() {
  return recordSamplingDecision(waitingRequest(), { expectedRevision: 3, attemptId: 'attempt-1', role: 'owner', decision: 'APPROVED', audit });
}

test('Waiting can draft before decision but cannot confirm or start production', () => {
  const draft = saveSamplingBomDraft(waitingRequest(), { expectedRevision: 3, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 0, lines });
  assert.equal(draft.attempts[0].decision, null);
  assert.equal(isSamplingProductionEligible(draft, selection), false);
  assert.throws(() => confirmSamplingBom(draft, { expectedRevision: 4, attemptId: 'attempt-1', bomRevision: 1, role: 'owner', audit }));
  const approved = recordSamplingDecision(draft, { expectedRevision: 4, attemptId: 'attempt-1', role: 'owner', decision: 'APPROVED', audit });
  assert.equal(confirmSamplingBom(approved, { expectedRevision: 5, attemptId: 'attempt-1', bomRevision: 1, role: 'owner', audit }).stage, 'COMPLETED');
});

test('approval and saving draft do not complete; exact valid confirmed BOM alone enables production', () => {
  const approved = approvedRequest();
  assert.equal(approved.stage, 'WAITING_CONFIRMATION');
  assert.equal(isSamplingProductionEligible(approved, selection), false);
  const draft = saveSamplingBomDraft(approved, { expectedRevision: 4, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 0, lines });
  assert.equal(draft.stage, 'WAITING_CONFIRMATION');
  assert.equal(isSamplingProductionEligible(draft, selection), false);
  for (const role of ['owner', 'inventory', 'finance'] as const) {
    assert.equal(canConfirmSamplingBom(role), true);
    const completed = confirmSamplingBom(draft, { expectedRevision: 5, attemptId: 'attempt-1', bomRevision: 1, role, audit });
    assert.equal(completed.stage, 'COMPLETED');
    assert.equal(isSamplingProductionEligible(completed, selection), true);
    for (const mismatch of [{ clientId: 'other' }, { requestId: 'other' }, { attemptId: 'other' }, { bomRevision: 2 }]) {
      assert.equal(isSamplingProductionEligible(completed, { ...selection, ...mismatch }), false);
    }
    assert.throws(() => saveSamplingBomDraft(completed, { expectedRevision: 6, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 1, lines }));
    assert.throws(() => confirmSamplingBom(completed, { expectedRevision: 6, attemptId: 'attempt-1', bomRevision: 1, role, audit }));
  }
  for (const role of ['supervisor', 'staff'] as const) {
    assert.equal(canConfirmSamplingBom(role), false);
    assert.throws(() => confirmSamplingBom(draft, { expectedRevision: 5, attemptId: 'attempt-1', bomRevision: 1, role, audit }));
  }
  assert.equal(draft.attempts[0].bomRevisions[0].confirmation, null);
  assert.deepEqual(approved.attempts[0].bomRevisions, []);
});

test('BOM revisions reject stale confirmation and keep prior per-garment snapshots independent', () => {
  const mutableLines = [{ ...lines[0] }];
  const first = saveSamplingBomDraft(approvedRequest(), { expectedRevision: 4, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 0, lines: mutableLines });
  mutableLines[0].quantity = 99;
  assert.equal(first.attempts[0].bomRevisions[0].lines[0].quantity, 1.5);
  const second = saveSamplingBomDraft(first, { expectedRevision: 5, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 1, lines: [{ ...lines[0], quantity: 2 }] });
  assert.equal(second.attempts[0].bomRevisions[1].revision, 2);
  assert.equal(first.attempts[0].bomRevisions.length, 1);
  assert.equal(second.attempts[0].bomRevisions[0].lines[0].quantity, 1.5);
  assert.throws(() => confirmSamplingBom(second, { expectedRevision: 6, attemptId: 'attempt-1', bomRevision: 1, role: 'owner', audit }));
  assert.throws(() => confirmSamplingBom(second, { expectedRevision: 5, attemptId: 'attempt-1', bomRevision: 2, role: 'owner', audit }));
  assert.throws(() => saveSamplingBomDraft(second, { expectedRevision: 6, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 1, lines }));
  const completed = confirmSamplingBom(second, { expectedRevision: 6, attemptId: 'attempt-1', bomRevision: 2, role: 'owner', audit });
  assert.equal(isSamplingProductionEligible(completed, { ...selection, bomRevision: 2 }), true);
});

test('names-only BOM lines accept null quantity while historical quantities remain valid', () => {
  const namesOnly = [{ id: 'line-1', category: 'FABRIC', materialId: 'Katun', quantity: null, unit: 'm' }];
  const draft = saveSamplingBomDraft(approvedRequest(), { expectedRevision: 4, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 0, lines: namesOnly });
  assert.equal(draft.attempts[0].bomRevisions[0].lines[0].quantity, null);
  const completed = confirmSamplingBom(draft, { expectedRevision: 5, attemptId: 'attempt-1', bomRevision: 1, role: 'owner', audit });
  assert.equal(isSamplingProductionEligible(completed, selection), true);
  assert.equal(completed.attempts[0].bomRevisions[0].lines[0].quantity, null);
  assert.equal(completed.attempts[0].bomRevisions[0].lines[0].materialId, 'Katun');
  const legacy = saveSamplingBomDraft(approvedRequest(), { expectedRevision: 4, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 0, lines });
  assert.equal(legacy.attempts[0].bomRevisions[0].lines[0].quantity, 1.5);
});

test('invalid or empty BOM and undecided/rejected attempts cannot be confirmed', () => {
  const approved = approvedRequest();
  for (const invalid of [[], [{ ...lines[0], quantity: 0 }], [{ ...lines[0], quantity: -1 }], [{ ...lines[0], quantity: NaN }], [{ ...lines[0], quantity: Infinity }], [{ ...lines[0], unit: ' ' }], [{ ...lines[0], materialId: '' }], [lines[0], lines[0]]]) {
    assert.throws(() => saveSamplingBomDraft(approved, { expectedRevision: 4, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 0, lines: invalid }));
  }
  assert.throws(() => confirmSamplingBom(approved, { expectedRevision: 4, attemptId: 'attempt-1', bomRevision: 0, role: 'owner', audit }));
  const rejected = recordSamplingDecision(waitingRequest(), { expectedRevision: 3, attemptId: 'attempt-1', role: 'owner', decision: 'REJECTED', audit });
  for (const request of [startedRequest(), rejected]) {
    assert.throws(() => saveSamplingBomDraft(request, { expectedRevision: request.revision, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 0, lines }));
    assert.throws(() => confirmSamplingBom(request, { expectedRevision: request.revision, attemptId: 'attempt-1', bomRevision: 1, role: 'owner', audit }));
  }
});

test('invalid audit dates and missing rejection context are rejected without changing state', () => {
  const request = waitingRequest();
  const before = structuredClone(request);
  for (const invalidAudit of [{ ...audit, recordedBy: '' }, { ...audit, recordedAt: 'not-a-date' }, { ...audit, clientReportedDate: '2026-02-30' }, { ...audit, clientReportedDate: '2026-13-01' }, { ...audit, note: '', evidenceRef: null }]) {
    assert.throws(() => recordSamplingDecision(request, { expectedRevision: 3, attemptId: 'attempt-1', role: 'owner', decision: 'REJECTED', audit: invalidAudit }));
    assert.deepEqual(request, before);
  }
});

test('eligibility rechecks completed prerequisite facts rather than trusting the lane', () => {
  const draft = saveSamplingBomDraft(approvedRequest(), { expectedRevision: 4, attemptId: 'attempt-1', materialSource: 'CLIENT', expectedBomRevision: 0, lines });
  const completed = confirmSamplingBom(draft, { expectedRevision: 5, attemptId: 'attempt-1', bomRevision: 1, role: 'owner', audit });
  const attempt = completed.attempts[0];
  for (const invalidAttempt of [
    { ...attempt, decision: null },
    { ...attempt, stage: 'WAITING_CONFIRMATION' as const },
    { ...attempt, decision: { value: 'REJECTED' as const, audit } },
    { ...attempt, bomRevisions: [] },
    { ...attempt, bomRevisions: [{ ...attempt.bomRevisions[0], confirmation: null }] },
    { ...attempt, bomRevisions: [{ ...attempt.bomRevisions[0], lines: [] }] },
    { ...attempt, bomRevisions: [{ ...attempt.bomRevisions[0], lines: [{ ...lines[0], quantity: 0 }] }] },
  ]) assert.equal(isSamplingProductionEligible({ ...completed, attempts: [invalidAttempt] }, selection), false);
});

const identity = { id: 'request-1', sampleCode: 'SAMPLE-1', clientId: 'client-1', product: 'Dress' };

test('request has no automatic attempt; explicit start preserves stable identity and input', () => {
  const request = createSamplingRequest(identity);
  assert.equal(request.stage, 'REQUEST');
  assert.deepEqual(request.attempts, []);
  const started = startSamplingAttempt(request, { expectedRevision: 0, attemptId: 'attempt-1' });
  assert.equal(started.stage, 'PROGRESS');
  assert.equal(started.sampleCode, 'SAMPLE-1');
  assert.equal(started.activeAttemptId, 'attempt-1');
  assert.equal(started.attempts[0].sequence, 1);
  assert.deepEqual(request.attempts, []);
  assert.throws(() => startSamplingAttempt(started, { expectedRevision: 1, attemptId: 'attempt-2' }));
});

function waitingRequest() {
  const started = startedRequest();
  const saved = saveSamplingProgressDraft(started, { expectedRevision: 1, attemptId: 'attempt-1', note: '', mediaRefs: [{ path: 'request-1/attempt-1/photo.jpg', contentType: 'image/jpeg', mediaType: 'PHOTO', sizeBytes: 10 }] });
  return submitSamplingProgress(saved, { expectedRevision: 2, attemptId: 'attempt-1' });
}
test('draft permits incomplete work, submit blocks missing evidence and decisions require Waiting', () => {
  const started = startedRequest();
  assert.throws(() => recordSamplingDecision(started, { expectedRevision: 1, attemptId: 'attempt-1', role: 'owner', decision: 'APPROVED', audit }));
  const empty = saveSamplingProgressDraft(started, { expectedRevision: 1, attemptId: 'attempt-1', note: '', mediaRefs: [] });
  assert.equal(empty.stage, 'PROGRESS');
  assert.throws(() => submitSamplingProgress(empty, { expectedRevision: 2, attemptId: 'attempt-1' }));
  const waiting = waitingRequest();
  assert.equal(waiting.attempts[0].decision, null);
  assert.equal(waiting.attempts[0].workNote, '');
  const approved = recordSamplingDecision(waiting, { expectedRevision: 3, attemptId: 'attempt-1', role: 'owner', decision: 'APPROVED', audit: { ...audit, clientReportedDate: null } });
  assert.equal(approved.attempts[0].decision?.audit.clientReportedDate, null);
});