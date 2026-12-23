import type { AppRole } from '../types/pipeline';
import type {
  ConfirmSamplingBomInput, RecordSamplingDecisionInput, SamplingAttempt, SamplingAudit,
  SamplingBomLine, SamplingProductionSelection, SamplingRequest, SamplingRequestIdentity,
  SaveSamplingBomDraftInput, StartSamplingAttemptInput,
} from '../types/sampling';

export function parseSamplingCode(code: string) {
  const match = /^(SMPL_[A-Z0-9_-]+-(?:0[1-9]|[1-9][0-9]*))_AT-([1-9][0-9]*)$/.exec(code);
  return match && Number.isSafeInteger(Number(match[2]))
    ? { productCode: match[1], number: Number(match[2]) } : null;
}

export function samplingProductCode(code: string) {
  return parseSamplingCode(code)?.productCode ?? code;
}

type AttemptNumber = Pick<SamplingAttempt, 'sequence' | 'sampleCode'>;

/** With no history the form is displaying the active attempt. Other requests can
 * consume numbers between retries, so only interpolate when the bounds agree. */
export function samplingAttemptNumber(attempt: AttemptNumber | null, code?: string, history?: readonly AttemptNumber[]): string {
  if (!attempt) return 'Belum ada attempt';
  const { sequence } = attempt;
  if (!Number.isSafeInteger(sequence) || sequence <= 0) return 'Tidak tersedia';
  const exact = parseSamplingCode(attempt.sampleCode ?? '');
  if (exact) return String(exact.number);
  const current = parseSamplingCode(code ?? '');
  if (!current) return String(sequence);
  const latest = history?.at(-1)?.sequence ?? sequence;
  if (latest === sequence) return String(current.number);
  let lower = sequence;
  let upper = current.number - (latest - sequence);
  for (const entry of history ?? []) {
    const known = parseSamplingCode(entry.sampleCode ?? '');
    if (!known) continue;
    const bound = known.number + (sequence - entry.sequence);
    if (entry.sequence < sequence) lower = Math.max(lower, bound);
    else upper = Math.min(upper, bound);
  }
  return lower === upper ? String(lower) : 'Tidak tersedia';
}

export function createSamplingRequest(identity: SamplingRequestIdentity): SamplingRequest {
  for (const value of [identity.id, identity.sampleCode, identity.clientId, identity.product]) {
    if (!value.trim()) throw new Error('Sampling identity is required');
  }
  return { ...identity, requestDetails: null, revision: 0, stage: 'REQUEST', activeAttemptId: null, attempts: [] };
}

function checkRevision(request: SamplingRequest, expectedRevision: number): void {
  if (expectedRevision !== request.revision) throw new Error('Stale sampling revision');
}

function activeAttempt(request: SamplingRequest, attemptId: string): SamplingAttempt {
  const attempt = request.attempts.find(item => item.id === attemptId);
  if (!attempt || request.activeAttemptId !== attemptId || request.stage !== attempt.stage) {
    throw new Error('Expected active sampling attempt');
  }
  return attempt;
}

function replaceAttempt(request: SamplingRequest, attempt: SamplingAttempt): SamplingRequest {
  return { ...request, revision: request.revision + 1, stage: attempt.stage,
    attempts: request.attempts.map(item => item.id === attempt.id ? attempt : item) };
}

function validateAudit(audit: SamplingAudit<string | null>, allowMissingDate = false): void {
  if (!audit.recordedBy.trim() || !Number.isFinite(Date.parse(audit.recordedAt))) throw new Error('Invalid sampling audit');
  if (allowMissingDate && audit.clientReportedDate === null) return;
  const reportedTime = Date.parse(audit.clientReportedDate ?? '');
  if (!audit.clientReportedDate || !/^\d{4}-\d{2}-\d{2}$/.test(audit.clientReportedDate) || !Number.isFinite(reportedTime) ||
    new Date(reportedTime).toISOString().slice(0, 10) !== audit.clientReportedDate) {
    throw new Error('Invalid sampling audit');
  }
}

/** Pure policy only: authoritative IO must derive role and recorder from the authenticated session. */
export function canRecordSamplingDecision(role: AppRole): boolean {
  return role === 'owner' || role === 'inventory' || role === 'finance';
}

/** Billable unit irrespective of decision; NOT invoice availability or duplicate-billing authorization. */
export function isSamplingAttemptBillable(attempt: SamplingAttempt): boolean {
  return Boolean(attempt.id.trim());
}

export function startSamplingAttempt(request: SamplingRequest, input: StartSamplingAttemptInput): SamplingRequest {
  checkRevision(request, input.expectedRevision);
  const previous = request.activeAttemptId ? activeAttempt(request, request.activeAttemptId) : null;
  const initial = request.stage === 'REQUEST' && !previous && request.attempts.length === 0;
  const retry = (request.stage === 'COMPLETED' || request.stage === 'PROGRESS') && previous?.decision?.value === 'REJECTED';
  if ((!initial && !retry) || !input.attemptId.trim() || request.attempts.some(item => item.id === input.attemptId)) {
    throw new Error('Cannot start attempt');
  }
  return { ...request, revision: request.revision + 1, stage: 'PROGRESS', activeAttemptId: input.attemptId,
    attempts: [...request.attempts, { id: input.attemptId, sequence: request.attempts.length + 1, stage: 'PROGRESS', decision: null, bomRevisions: [], completionDate: null, proofPola: null, polaMaster: null, workNote: null, mediaRefs: [], progressRecordedBy: null, progressRecordedAt: null }] };
}

/** Pure draft projection only; IO verifies references and assigns authenticated recorder. */
export function saveSamplingProgressDraft(request: SamplingRequest, input: {
  expectedRevision: number; attemptId: string; note: string; mediaRefs: SamplingAttempt['mediaRefs']; completionDate?: string | null;
}): SamplingRequest {
  checkRevision(request, input.expectedRevision);
  const attempt = activeAttempt(request, input.attemptId);
  if (attempt.stage !== 'PROGRESS' || attempt.decision) throw new Error('Progress draft requires active undecided attempt');
  if (input.completionDate != null && (!/^\d{4}-\d{2}-\d{2}$/.test(input.completionDate) || !Number.isFinite(Date.parse(input.completionDate)) || new Date(input.completionDate).toISOString().slice(0, 10) !== input.completionDate)) throw new Error('Invalid completion date');
  return replaceAttempt(request, { ...attempt, ...(input.completionDate !== undefined ? { completionDate: input.completionDate } : {}), workNote: input.note, mediaRefs: input.mediaRefs.map(ref => ({ ...ref })) });
}
/** Only persisted evidence is eligible here. Server verification remains authoritative. */
export function submitSamplingProgress(request: SamplingRequest, input: { expectedRevision: number; attemptId: string }): SamplingRequest {
  checkRevision(request, input.expectedRevision);
  const attempt = activeAttempt(request, input.attemptId);
  if (attempt.stage !== 'PROGRESS' || attempt.decision || !attempt.mediaRefs?.length) {
    throw new Error('Progress submission requires persisted evidence');
  }
  return replaceAttempt(request, { ...attempt, stage: 'WAITING_CONFIRMATION' });
}

export function canConfirmSamplingBom(role: AppRole): boolean {
  return role === 'owner' || role === 'inventory' || role === 'finance';
}

function validBomLines(lines: readonly SamplingBomLine[]): boolean {
  return lines.length > 0 && new Set(lines.map(line => line.id)).size === lines.length &&
    lines.every(line => line.id.trim() && line.materialId.trim() && line.unit.trim() &&
      (line.quantity == null || (Number.isFinite(line.quantity) && line.quantity > 0)));
}

function waitingApprovedAttempt(request: SamplingRequest, attemptId: string): SamplingAttempt {
  const attempt = activeAttempt(request, attemptId);
  if (attempt.stage !== 'WAITING_CONFIRMATION' || attempt.decision?.value !== 'APPROVED') {
    throw new Error('Approved attempt awaiting confirmation is required');
  }
  return attempt;
}

export function saveSamplingBomDraft(request: SamplingRequest, input: SaveSamplingBomDraftInput): SamplingRequest {
  checkRevision(request, input.expectedRevision);
  const attempt = activeAttempt(request, input.attemptId);
  if (attempt.stage !== 'WAITING_CONFIRMATION' || attempt.decision?.value === 'REJECTED') throw new Error('Waiting attempt required for BOM draft');
  const currentRevision = attempt.bomRevisions.at(-1)?.revision ?? 0;
  if (currentRevision !== input.expectedBomRevision) throw new Error('Stale BOM revision');
  if (!['CLIENT', 'KONVEKSI'].includes(input.materialSource) || !validBomLines(input.lines) || input.lines.some(line => !line.category?.trim())) throw new Error('Explicit material source and valid nonempty categorized per-garment BOM are required');
  return replaceAttempt(request, { ...attempt, bomRevisions: [...attempt.bomRevisions, {
    revision: currentRevision + 1, materialSource: input.materialSource, lines: input.lines.map(line => ({ ...line })), confirmation: null,
  }] });
}

/** Confirmation and Completed are one pure transition; no force-complete or correction action. */
export function confirmSamplingBom(request: SamplingRequest, input: ConfirmSamplingBomInput): SamplingRequest {
  checkRevision(request, input.expectedRevision);
  if (!canConfirmSamplingBom(input.role)) throw new Error('BOM confirmation is not authorized');
  const attempt = waitingApprovedAttempt(request, input.attemptId);
  const bom = attempt.bomRevisions.at(-1);
  if (!bom || bom.revision !== input.bomRevision || bom.confirmation) throw new Error('Stale or missing BOM revision');
  if (!validBomLines(bom.lines)) throw new Error('Valid nonempty per-garment BOM is required');
  validateAudit(input.audit);
  return replaceAttempt(request, { ...attempt, stage: 'COMPLETED',
    bomRevisions: attempt.bomRevisions.map(item => item.revision === bom.revision
      ? { ...item, lines: item.lines.map(line => ({ ...line })), confirmation: { ...input.audit } } : item) });
}

/** Eligibility is not a persisted production snapshot; authoritative handoff must recheck and copy. */
export function isSamplingProductionEligible(request: SamplingRequest, selection: SamplingProductionSelection): boolean {
  if (request.id !== selection.requestId || request.clientId !== selection.clientId ||
    request.stage !== 'COMPLETED' || request.activeAttemptId !== selection.attemptId) return false;
  const attempt = request.attempts.find(item => item.id === selection.attemptId);
  const bom = attempt?.bomRevisions.at(-1);
  return attempt?.stage === 'COMPLETED' && attempt.decision?.value === 'APPROVED' &&
    bom?.revision === selection.bomRevision && Boolean(bom.confirmation) && validBomLines(bom.lines);
}

export function recordSamplingDecision(request: SamplingRequest, input: RecordSamplingDecisionInput): SamplingRequest {
  checkRevision(request, input.expectedRevision);
  const attempt = activeAttempt(request, input.attemptId);
  if (!canRecordSamplingDecision(input.role)) throw new Error('Sampling decision is not authorized');
  if (attempt.stage !== 'WAITING_CONFIRMATION' || attempt.decision) throw new Error('Client decision requires undecided Waiting Confirmation');
  if (input.decision !== 'APPROVED' && input.decision !== 'REJECTED') throw new Error('Invalid sampling decision');
  validateAudit(input.audit, true);
  if (input.decision === 'REJECTED' && !input.audit.note.trim() && !input.audit.evidenceRef?.trim()) {
    throw new Error('Rejection reason or evidence is required');
  }
  return replaceAttempt(request, { ...attempt,
    stage: input.decision === 'APPROVED' ? 'WAITING_CONFIRMATION' : 'COMPLETED',
    decision: { value: input.decision, audit: { ...input.audit } } });
}