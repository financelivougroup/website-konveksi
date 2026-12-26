import { z } from 'zod';
import { parseSamplingCode } from '@/lib/sampling';
import type { PostgrestError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import type { SamplingAudit, SamplingRequest } from '@/types/sampling';

/** Reviewed RPC contract; deployment/security/live verification belong to the migration owner.
 * These calls do not imply that the eight RPCs are deployed. No local simulation fallback.
 * All reads require a valid internal profile; all writes require Owner/Inventory server-side.
 */
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const nonblank = z.string().refine(value => value.trim().length > 0);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positiveRevision = revision.refine(value => value > 0);
const clientId = z.string().regex(/^(0|[1-9][0-9]*|-[1-9][0-9]*)$/).refine(value => {
  try { const id = BigInt(value); return id >= -9223372036854775808n && id <= 9223372036854775807n; }
  catch { return false; }
});
const stage = z.enum(['REQUEST', 'PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED']);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const auditInput = z.strictObject({ clientReportedDate: date, note: z.string(), evidenceRef: z.string().nullable() });
const audit = auditInput.extend({
  recordedBy: uuid,
  recordedAt: z.iso.datetime({ offset: true }),
});
const materialSource = z.enum(['CLIENT', 'KONVEKSI']);
/** Verified design photo ref; the path owner check stays server-side (sampling_mutate). */
const designPhoto = z.strictObject({
  path: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/design\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp)$/i),
  fileName: nonblank, contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  sizeBytes: z.number().int().min(1).max(20971520),
}).refine(value => (value.contentType === 'image/jpeg' && value.path.endsWith('.jpg'))
  || (value.contentType === 'image/png' && value.path.endsWith('.png'))
  || (value.contentType === 'image/webp' && value.path.endsWith('.webp')));
const requestDetails = z.strictObject({
  size: nonblank, requestDate: date, materialSource,
  materials: z.array(z.strictObject({ materialId: nonblank, name: nonblank, category: nonblank, quantity: z.number().finite().positive(), unit: nonblank })).nonempty(),
  additionalItems: z.string(), picClient: z.string().optional(), designPhoto: designPhoto.optional(),
});
/** Names-only Sampling lines carry an explicit null quantity; older rows keep their number. */
const lineQuantity = z.number().finite().positive().nullable().default(null);
const line = z.strictObject({ id: nonblank, category: nonblank.optional(), materialId: nonblank, quantity: lineQuantity, unit: nonblank });
const lines = z.array(line).nonempty().refine(values => new Set(values.map(value => value.id)).size === values.length);
const draftLines = z.array(line.extend({ category: nonblank })).nonempty().refine(values => new Set(values.map(value => value.id)).size === values.length);
const bom = z.strictObject({ revision: positiveRevision, materialSource: materialSource.nullable().default(null), lines, confirmation: audit.nullable() });
/** Read projection accepts a rejection without a reason.
 * TODO(server rule to relax): `public.sampling_mutate` still raises
 * `INVALID_INPUT: rejection reason` when `p_input->>'decision' = 'REJECTED'` and both
 * `note` and `evidenceRef` are blank
 * (supabase/migrations/2026-11-07-sampling-workflow.sql). Only after the parent drops that
 * raise may such rows exist; until then this parser is deliberately ahead of the server.
 */
const decision = z.strictObject({ value: z.enum(['APPROVED', 'REJECTED']), audit: audit.extend({ clientReportedDate: date.nullable() }) });
const mediaRef = z.strictObject({
  path: z.string().regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|webm)$/),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']),
  mediaType: z.enum(['PHOTO', 'VIDEO']), sizeBytes: z.number().int().min(1).max(20971520),
}).refine(value => {
  const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm' };
  return value.path.split('/').slice(0, 2).every(part => uuid.safeParse(part).success)
    && uuid.safeParse(value.path.split('/')[2].split('.')[0]).success
    && value.path.endsWith(`.${extensions[value.contentType]}`)
    && value.mediaType === (value.contentType.startsWith('video/') ? 'VIDEO' : 'PHOTO');
});
const mediaRefs = z.array(mediaRef).refine(values => new Set(values.map(value => value.path)).size === values.length);
const sampleCode = z.string().refine(code => /^SMP-[1-9][0-9]*$/.test(code) || !!parseSamplingCode(code));
const attempt = z.strictObject({
  evidenceWaivedForTesting: z.boolean().optional(), evidenceWaivedBy: uuid.nullable().optional(), evidenceWaivedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  id: uuid, sequence: positiveRevision, designVersion: positiveRevision.nullish(), sampleCode: sampleCode.optional(), stage: z.enum(['PROGRESS', 'WAITING_CONFIRMATION', 'COMPLETED']),
  decision: decision.nullable(), bomRevisions: z.array(bom),
  completionDate: date.nullable().default(null), proofPola: z.string().nullable().default(null), polaMaster: z.string().nullable().default(null),
  workNote: z.string().nullable().default(null), mediaRefs: mediaRefs.default([]),
  progressRecordedBy: uuid.nullable().default(null), progressRecordedAt: z.iso.datetime({ offset: true }).nullable().default(null),
}).superRefine((value, context) => {
  const fail = () => context.addIssue({ code: 'custom', message: 'Inconsistent attempt lifecycle/history' });
  if (value.bomRevisions.some((entry, index) => entry.revision !== index + 1)) fail();
  if (value.stage === 'PROGRESS' && value.decision?.value === 'APPROVED') fail();
  if (value.stage === 'COMPLETED' && !value.decision) fail();
  if (value.stage === 'WAITING_CONFIRMATION' && value.decision?.value === 'REJECTED') fail();
  // Rejection returns the attempt to Progress, retaining its unconfirmed draft history.
  if (value.bomRevisions.length && value.stage === 'PROGRESS' && value.decision?.value !== 'REJECTED') fail();
  if ((value.progressRecordedBy === null) !== (value.progressRecordedAt === null)) fail();
  if (value.evidenceWaivedForTesting && (!value.evidenceWaivedBy || !value.evidenceWaivedAt || value.mediaRefs.length > 0 || !value.completionDate || !value.workNote?.trim())) fail();
  if (value.mediaRefs.some(ref => ref.path.split('/')[1] !== value.id)) fail();
  const confirmed = value.bomRevisions.filter(entry => entry.confirmation !== null);
  if (value.stage === 'COMPLETED' && value.decision?.value === 'APPROVED') {
    if (confirmed.length !== 1 || !value.bomRevisions.at(-1)?.confirmation) fail();
  } else if (confirmed.length > 0) fail();
});
const aggregate = z.strictObject({
  id: uuid, sampleCode, clientId, product: nonblank,
  requestDetails: requestDetails.nullable().default(null),
  revision, stage, activeAttemptId: uuid.nullable(), attempts: z.array(attempt),
}).superRefine((value, context) => {
  const fail = () => context.addIssue({ code: 'custom', message: 'Inconsistent request lifecycle/history' });
  if (new Set(value.attempts.map(entry => entry.id)).size !== value.attempts.length) fail();
  if (value.attempts.some((entry, index) => entry.sequence !== index + 1)) fail();
  const current = parseSamplingCode(value.sampleCode);
  let offset = 0;
  for (const entry of value.attempts) {
    const code = entry.sampleCode ?? (entry.id === value.activeAttemptId ? value.sampleCode : undefined);
    if (!code) continue;
    if (entry.id === value.activeAttemptId && code !== value.sampleCode) fail();
    if (!current) {
      if (code !== value.sampleCode) fail();
      continue;
    }
    const parsed = parseSamplingCode(code);
    if (!parsed || parsed.productCode !== current.productCode || parsed.number - entry.sequence < offset) fail();
    else offset = parsed.number - entry.sequence;
  }
  if (value.stage === 'REQUEST') {
    if (value.activeAttemptId !== null || value.attempts.length !== 0 || (value.requestDetails === null && value.revision !== 0)) fail();
  } else {
    const active = value.attempts.at(-1);
    if (!active || active.id !== value.activeAttemptId || active.stage !== value.stage) fail();
    if (value.attempts.slice(0, -1).some(entry => !['PROGRESS', 'COMPLETED'].includes(entry.stage) || entry.decision?.value !== 'REJECTED')) fail();
    const expected = value.attempts.reduce((total, entry) => total + 1 + (entry.decision ? 1 : 0)
      + entry.bomRevisions.length + (entry.stage === 'COMPLETED' && entry.decision?.value === 'APPROVED' ? 1 : 0), 0);
    // Draft/submit and rich Request edits add revisions without adding decisions/BOMs.
    // Waiting draft saves may clear both fields to null, leaving no visible event marker.
    // Revision is therefore a lower bound, not a count reconstructible from current facts.
    if (value.revision < expected) fail();
    if (value.attempts.some(entry => entry.mediaRefs.some(ref => ref.path.split('/')[0] !== value.id))) fail();
  }
});
const receiptSchema = z.strictObject({ actionKey: uuid, requestId: uuid, appliedRevision: revision, request: aggregate })
  .refine(value => value.requestId === value.request.id && value.appliedRevision === value.request.revision);

/** Server audit is never caller input. Evidence references remain opaque, not fetched URLs. */
export type SamplingAuditInput = Pick<SamplingAudit<string | null>, 'clientReportedDate' | 'note' | 'evidenceRef'>;
const deleteInput = z.strictObject({ actionKey: uuid, requestId: uuid, expectedRevision: revision, confirmationCode: sampleCode });
export type DeleteSamplingRequestInput = z.input<typeof deleteInput>;
const deleteReceipt = z.strictObject({ actionKey: uuid, requestId: uuid, deleted: z.literal(true) });
/** Terminal receipt is definitive: never read a deleted aggregate or infer success from NOT_FOUND.
 * Retain the exact input/key on ambiguous failures and replay this RPC, not sampling_action_get.
 */
export async function deleteRequest(input: DeleteSamplingRequestInput): Promise<SamplingResult<z.output<typeof deleteReceipt>>> {
  try {
    const payload = parse(deleteInput, input, true);
    const result = await rpc('sampling_request_delete', payload, deleteReceipt);
    if (result.error) return result;
    if (result.data.actionKey !== payload.actionKey || result.data.requestId !== payload.requestId) throw new SamplingContractError('Delete receipt identity mismatch');
    return result;
  } catch (error) { return failure(error); }
}
const createInput = z.strictObject({ actionKey: uuid, clientId, product: nonblank, requestDetails: requestDetails.optional() });
const detailsInput = z.strictObject({ actionKey: uuid, requestId: uuid, expectedRevision: revision, requestDetails });
export type UpdateSamplingRequestDetailsInput = z.input<typeof detailsInput>;
const targetFields = { actionKey: uuid, requestId: uuid, expectedRevision: revision, attemptId: uuid };
const startInput = z.strictObject(targetFields);
const waitingDetailsInput = z.strictObject({ ...targetFields, proofPola: nonblank.nullable(), polaMaster: z.string().max(20000).nullable() });
export type SaveSamplingWaitingDetailsInput = z.input<typeof waitingDetailsInput>;
const progressInput = z.strictObject({ ...targetFields, completionDate: date.nullable().optional(), note: z.string(), mediaRefs }).refine(value =>
  value.mediaRefs.every(ref => ref.path.startsWith(`${value.requestId}/${value.attemptId}/`)));
const submitProgressInput = z.strictObject({ ...targetFields, completionDate: date, note: z.string(), mediaRefs, allowMissingEvidenceForTesting: z.boolean().optional() }).refine(value =>
  (value.mediaRefs.length > 0 || (value.allowMissingEvidenceForTesting === true && !!value.note.trim()))
  && value.mediaRefs.every(ref => ref.path.startsWith(`${value.requestId}/${value.attemptId}/`)));
export type SaveSamplingProgressInput = z.input<typeof progressInput>;
export type SubmitSamplingProgressInput = z.input<typeof submitProgressInput>;
const decisionInput = z.strictObject({ ...targetFields, decision: z.enum(['APPROVED', 'REJECTED']), audit: auditInput.extend({ clientReportedDate: date.nullable() }) });
const draftInput = z.strictObject({ ...targetFields, expectedBomRevision: revision, materialSource, lines: draftLines });
const waitingBundleInput = waitingDetailsInput.extend({
  draft: draftInput.pick({ expectedBomRevision: true, materialSource: true, lines: true }).nullable(),
  verdict: decisionInput.pick({ decision: true, audit: true }).nullable(),
});
export type WaitingBundleInput = z.input<typeof waitingBundleInput>;
const confirmInput = z.strictObject({ ...targetFields, bomRevision: positiveRevision, audit: auditInput });
export type CreateSamplingRequestInput = z.input<typeof createInput>;
export type StartSamplingAttemptInput = z.input<typeof startInput>;
export type RecordSamplingDecisionInput = z.input<typeof decisionInput>;
export type SaveSamplingBomDraftInput = z.input<typeof draftInput>;
export type ConfirmSamplingBomInput = z.input<typeof confirmInput>;
export interface SamplingMutationReceipt {
  readonly actionKey: string;
  readonly requestId: string;
  readonly appliedRevision: number;
  readonly request: SamplingRequest;
}
/** receipt is the immutable operation result; latest is the separate exact-target readback.
 * UI must compare revisions before replacing state already displayed from another concurrent read.
 */
export interface SamplingMutationReadback { readonly receipt: SamplingMutationReceipt; readonly latest: SamplingRequest }
export type SamplingServiceError = PostgrestError | Error;
export type SamplingResult<T> = { data: T; error: null } | { data: null; error: SamplingServiceError };
export class SamplingContractError extends Error {
  readonly code = 'INVALID_RPC_RESPONSE';
}
export class SamplingInputError extends Error {
  readonly code = 'INVALID_INPUT';
}
/** A committed receipt was received but current state could not be verified. Do not mark success
 * or resubmit with a new key: retain the exact original input and use actionGet/get to recover.
 */
export class SamplingReadbackError extends Error {
  readonly code = 'READBACK_UNAVAILABLE';
  readonly receipt: SamplingMutationReceipt;
  readonly cause: SamplingServiceError;
  constructor(receipt: SamplingMutationReceipt, cause: SamplingServiceError) {
    super('Sampling operation receipt received, but exact request readback is unavailable');
    this.receipt = receipt;
    this.cause = cause;
  }
}
function parse<T>(schema: z.ZodType<T>, value: unknown, input = false): T {
  const result = schema.safeParse(value);
  if (!result.success) throw input ? new SamplingInputError(result.error.message) : new SamplingContractError(result.error.message);
  return result.data;
}
function failure(error: unknown): { data: null; error: SamplingServiceError } {
  return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
}
async function rpc<T>(name: string, payload: object, schema: z.ZodType<T>): Promise<SamplingResult<T>> {
  try {
    const { data, error } = await supabase.rpc(name, { p_input: payload });
    if (error) return { data: null, error }; // Preserve SQLSTATE/details/hint; never parse free text.
    return { data: parse(schema, data), error: null };
  } catch (error) { return failure(error); }
}
/** Exact-target aggregate read; NOT_FOUND remains a backend error, never an empty fixture. */
export async function get(requestId: string): Promise<SamplingResult<SamplingRequest>> {
  try {
    const payload = parse(z.strictObject({ requestId: uuid }), { requestId }, true);
    const result = await rpc('sampling_get', payload, aggregate);
    if (result.error) return result;
    if (!result.data || result.data.id !== requestId) throw new SamplingContractError('Readback request identity mismatch');
    return result;
  } catch (error) { return failure(error); }
}
const listInput = z.strictObject({ clientId: clientId.nullable(), stage: stage.nullable(), afterRequestId: uuid.nullable(), limit: z.number().int().min(1).max(100), search: z.string().trim().max(200).optional() });
export type SamplingListInput = z.input<typeof listInput>;
export interface SamplingPage { items: SamplingRequest[]; nextRequestId: string | null }
/** Bounded UUID keyset page. Pass explicit nullable filters; no fabricated total or auto-pagination. */
export async function list(input: SamplingListInput): Promise<SamplingResult<SamplingPage>> {
  try {
    const payload = parse(listInput, input, true);
    // Keep the original four-key wire contract for unfiltered reads.
    if (!payload.search) delete payload.search;
    const result = await rpc('sampling_list', payload, z.strictObject({ items: z.array(aggregate), nextRequestId: uuid.nullable() }));
    if (result.error) return result;
    const page = result.data;
    if (!page || page.items.length > payload.limit || page.items.some((item, index) =>
      (payload.clientId !== null && item.clientId !== payload.clientId) || (payload.stage !== null && item.stage !== payload.stage)
      || (item.id <= (index ? page.items[index - 1].id : payload.afterRequestId ?? '')))
      || (page.nextRequestId !== null && (page.items.length !== payload.limit || page.nextRequestId !== page.items.at(-1)?.id))) {
      throw new SamplingContractError('Invalid pagination/filter result');
    }
    return { data: page, error: null };
  } catch (error) { return failure(error); }
}
/** Semua request sampling yang boleh dibaca, halaman demi halaman. */
export async function listAll(): Promise<SamplingResult<SamplingPage['items']>> {
  const items: SamplingPage['items'] = [];
  let afterRequestId: string | null = null;
  do {
    const page: SamplingResult<SamplingPage> = await list({ clientId: null, stage: null, afterRequestId, limit: 100 });
    if (page.error) return page;
    items.push(...page.data.items);
    afterRequestId = page.data.nextRequestId;
  } while (afterRequestId);
  return { data: items, error: null };
}
/** Own receipt lookup for ambiguous responses. Null does NOT prove an in-flight operation failed.
 * Caller retains original input/key/attempt UUID; no automatic retries, new keys, or stale rebasing.
 */
export async function actionGet(actionKey: string): Promise<SamplingResult<SamplingMutationReceipt | null>> {
  try {
    const payload = parse(z.strictObject({ actionKey: uuid }), { actionKey }, true);
    const result = await rpc('sampling_action_get', payload, receiptSchema.nullable());
    if (result.error) return result;
    if (result.data && result.data.actionKey !== actionKey) throw new SamplingContractError('Receipt action key mismatch');
    return result;
  } catch (error) { return failure(error); }
}

type MutationInput = WaitingBundleInput | SaveSamplingWaitingDetailsInput | SaveSamplingProgressInput | CreateSamplingRequestInput | UpdateSamplingRequestDetailsInput | StartSamplingAttemptInput | RecordSamplingDecisionInput | SaveSamplingBomDraftInput | ConfirmSamplingBomInput;
async function mutate<T extends MutationInput>(name: string, input: T, schema: z.ZodType<T>): Promise<SamplingResult<SamplingMutationReadback>> {
  try {
    // Strict parsing reconstructs only reviewed fields, including nested objects. Never spread caller data into RPCs.
    const payload = parse(schema, input, true);
    const result = await rpc(name, payload, receiptSchema);
    if (result.error) return result;
    return await readMutationReceipt(name, payload, result.data);
  } catch (error) { return failure(error); }
}
// Older receipts omit the optional projection. Compare the codes separately
// in matchesSamplingHistory, retaining exact equality for every other field.
function withoutAttemptCodes(request: SamplingRequest) {
  return { ...request, attempts: request.attempts.map(entry => ({ ...entry, sampleCode: undefined })) };
}

function matchesSamplingHistory(saved: SamplingRequest, latest: SamplingRequest): boolean {
  if (saved.attempts.some((entry, i) => {
    const actual = latest.attempts[i];
    const code = entry.sampleCode ?? (entry.id === saved.activeAttemptId ? saved.sampleCode : undefined);
    return actual?.id !== entry.id || (code && actual.sampleCode && code !== actual.sampleCode);
  })) return false;
  const before = parseSamplingCode(saved.sampleCode);
  const after = parseSamplingCode(latest.sampleCode);
  if (!before || !after) return saved.sampleCode === latest.sampleCode;
  // The first start consumes the number reserved at creation. Later starts can skip numbers.
  if (latest.attempts[0]?.sampleCode && !saved.attempts.length && latest.attempts[0].sampleCode !== saved.sampleCode) return false;
  const reservedSequence = Math.max(1, saved.attempts.length);
  for (const entry of latest.attempts.slice(reservedSequence)) {
    const parsed = parseSamplingCode(entry.sampleCode ?? '');
    if (parsed && parsed.number - before.number < entry.sequence - reservedSequence) return false;
  }
  const retries = latest.attempts.length - reservedSequence;
  return before.productCode === after.productCode && (retries > 0
    ? after.number - before.number >= retries : after.number === before.number);
}

async function readMutationReceipt(name: string, payload: MutationInput, value: unknown): Promise<SamplingResult<SamplingMutationReadback>> {
  try {
    const receipt = parse(receiptSchema, value);
    if (!receipt || receipt.actionKey !== payload.actionKey) throw new SamplingContractError('Receipt action key mismatch');
    if ('requestId' in payload) {
      if (receipt.requestId !== payload.requestId || receipt.appliedRevision !== payload.expectedRevision + 1 + ('draft' in payload ? Number(!!payload.draft) + Number(!!payload.verdict) : 0)
        || ('attemptId' in payload && receipt.request.activeAttemptId !== payload.attemptId)) throw new SamplingContractError('Receipt operation target/revision mismatch');
      if ('requestDetails' in payload) {
        if (receipt.request.stage !== 'REQUEST' || !sameJson(receipt.request.requestDetails, payload.requestDetails)) throw new SamplingContractError('Request details receipt mismatch');
      } else {
      const active = receipt.request.attempts.at(-1);
      if (!active) throw new SamplingContractError('Receipt missing active attempt');
      if ('draft' in payload) {
        const { draft, verdict } = payload;
        const bom = active.bomRevisions.at(-1);
        if (active.proofPola !== payload.proofPola || active.polaMaster !== payload.polaMaster
          || active.stage !== (verdict?.decision === 'REJECTED' ? 'PROGRESS' : 'WAITING_CONFIRMATION')
          || (verdict ? active.decision?.value !== verdict.decision || !sameAudit(active.decision.audit, verdict.audit) : active.decision !== null)
          || (draft && (!bom || bom.confirmation || bom.revision !== draft.expectedBomRevision + 1
            || bom.materialSource !== draft.materialSource || !sameJson(bom.lines, draft.lines)))) {
          throw new SamplingContractError('Waiting bundle receipt mismatch');
        }
      }
      if (name === 'sampling_start_attempt' && (active.decision !== null || active.bomRevisions.length !== 0 || active.stage !== 'PROGRESS')) throw new SamplingContractError('Start receipt mismatch');
      if ('decision' in payload && (active.decision?.value !== payload.decision || !(payload.decision === 'REJECTED' ? ['COMPLETED', 'PROGRESS'].includes(active.stage) : active.stage === 'WAITING_CONFIRMATION') || !sameAudit(active.decision.audit, payload.audit))) throw new SamplingContractError('Decision receipt mismatch');
      if (name === 'sampling_waiting_details_save' && 'proofPola' in payload && (active.proofPola !== payload.proofPola || active.polaMaster !== payload.polaMaster || active.stage !== 'WAITING_CONFIRMATION' || active.decision?.value === 'REJECTED')) throw new SamplingContractError('Waiting details receipt mismatch');
      if ('mediaRefs' in payload) {
        if ('allowMissingEvidenceForTesting' in payload && payload.allowMissingEvidenceForTesting && payload.mediaRefs.length === 0 && (!active.evidenceWaivedForTesting || !active.evidenceWaivedBy || !active.evidenceWaivedAt)) throw new SamplingContractError('Testing waiver receipt mismatch');
        if (payload.completionDate !== undefined && active.completionDate !== payload.completionDate) throw new SamplingContractError('Completion date receipt mismatch');
        if (active.workNote !== payload.note || !sameJson(active.mediaRefs, payload.mediaRefs)
          || !active.progressRecordedBy || !active.progressRecordedAt || active.decision !== null
          || active.stage !== (name === 'sampling_progress_submit' ? 'WAITING_CONFIRMATION' : 'PROGRESS')) throw new SamplingContractError('Progress receipt mismatch');
      }
      if ('lines' in payload) {
        const saved = active.bomRevisions.at(-1);
        if (active.stage !== 'WAITING_CONFIRMATION' || !saved || saved.revision !== payload.expectedBomRevision + 1 || saved.confirmation !== null || saved.materialSource !== payload.materialSource || !sameJson(saved.lines, payload.lines)) throw new SamplingContractError('BOM draft receipt mismatch');
      }
      if ('bomRevision' in payload) {
        const saved = active.bomRevisions.at(-1);
        if (active.stage !== 'COMPLETED' || saved?.revision !== payload.bomRevision || !saved.confirmation || !sameAudit(saved.confirmation, payload.audit)) throw new SamplingContractError('Confirmation receipt mismatch');
      }
      }
    } else if (receipt.appliedRevision !== 0 || receipt.request.clientId !== payload.clientId || receipt.request.product !== payload.product
      || (payload.requestDetails !== undefined && !sameJson(receipt.request.requestDetails, payload.requestDetails))) {
      throw new SamplingContractError('Create receipt identity mismatch');
    }
    const latest = await get(receipt.requestId);
    if (latest.error) return { data: null, error: new SamplingReadbackError(receipt, latest.error) };
    if (!latest.data || latest.data.revision < receipt.appliedRevision || !matchesSamplingHistory(receipt.request, latest.data)
      || latest.data.clientId !== receipt.request.clientId || latest.data.product !== receipt.request.product
      || (latest.data.revision === receipt.appliedRevision && !sameJson(withoutAttemptCodes(latest.data), withoutAttemptCodes(receipt.request)))) {
      return { data: null, error: new SamplingReadbackError(receipt, new SamplingContractError('Readback regressed or changed immutable identity')) };
    }
    return { data: { receipt, latest: latest.data }, error: null };
  } catch (error) { return failure(error); }
}
export type SamplingOperation =
  | { kind: 'createRequest'; input: CreateSamplingRequestInput }
  | { kind: 'updateRequestDetails'; input: UpdateSamplingRequestDetailsInput }
  | { kind: 'startAttempt'; input: StartSamplingAttemptInput }
  | { kind: 'saveWaitingBundle'; input: WaitingBundleInput }
  | { kind: 'saveWaitingDetails'; input: SaveSamplingWaitingDetailsInput }
  | { kind: 'saveProgressDraft'; input: SaveSamplingProgressInput }
  | { kind: 'submitProgress'; input: SubmitSamplingProgressInput }
  | { kind: 'recordDecision'; input: RecordSamplingDecisionInput }
  | { kind: 'saveBomDraft'; input: SaveSamplingBomDraftInput }
  | { kind: 'confirmBom'; input: ConfirmSamplingBomInput };
/** Read-only recovery uses the same strict input, receipt and exact-target validators as writes. */
export async function recoverOperation(operation: SamplingOperation): Promise<SamplingResult<SamplingMutationReadback | null>> {
  try {
    const contracts = {
      createRequest: { name: 'sampling_create_request', schema: createInput },
      updateRequestDetails: { name: 'sampling_request_details_save', schema: detailsInput },
      startAttempt: { name: 'sampling_start_attempt', schema: startInput },
      saveWaitingBundle: { name: 'sampling_waiting_bundle', schema: waitingBundleInput },
      saveWaitingDetails: { name: 'sampling_waiting_details_save', schema: waitingDetailsInput },
      saveProgressDraft: { name: 'sampling_progress_save', schema: progressInput },
      submitProgress: { name: 'sampling_progress_submit', schema: submitProgressInput },
      recordDecision: { name: 'sampling_record_decision', schema: decisionInput },
      saveBomDraft: { name: 'sampling_save_bom_draft', schema: draftInput },
      confirmBom: { name: 'sampling_confirm_bom', schema: confirmInput },
    };
    const contract = contracts[operation.kind];
    const payload = parse<MutationInput>(contract.schema, operation.input, true);
    const result = await actionGet(payload.actionKey);
    if (result.error) return result;
    if (result.data === null) return { data: null, error: null };
    return await readMutationReceipt(contract.name, payload, result.data);
  } catch (error) { return failure(error); }
}
/** Postgres jsonb returns keys in storage order (shortest first), so receipt comparisons must be
 * structural, not JSON.stringify order-sensitive. Values still compare exactly.
 */
function sameJson(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true;
  if (Array.isArray(actual) || Array.isArray(expected)) {
    return Array.isArray(actual) && Array.isArray(expected) && actual.length === expected.length
      && actual.every((value, index) => sameJson(value, expected[index]));
  }
  if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
    const left = actual as Record<string, unknown>;
    const right = expected as Record<string, unknown>;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && sameJson(left[key], right[key]));
  }
  return false;
}
function sameAudit(actual: SamplingAudit<string | null>, expected: SamplingAuditInput): boolean {
  return actual.clientReportedDate === expected.clientReportedDate && actual.note === expected.note && actual.evidenceRef === expected.evidenceRef;
}
/** Caller supplies a stable action key; server allocates code and request UUID. */
export function createRequest(input: CreateSamplingRequestInput) { return mutate('sampling_create_request', input, createInput); }
/** Manual start only. Stable attempt UUID and expected revision must survive ambiguous responses. */
export function startAttempt(input: StartSamplingAttemptInput) { return mutate('sampling_start_attempt', input, startInput); }
/** Internal decision recording; actor and timestamp come exclusively from the server. */
export function recordDecision(input: RecordSamplingDecisionInput) { return mutate('sampling_record_decision', input, decisionInput); }
/** Append a draft revision, preserving opaque line IDs and line order. */
export function saveBomDraft(input: SaveSamplingBomDraftInput) { return mutate('sampling_save_bom_draft', input, draftInput); }
/** Confirm exact latest approved revision atomically; no finance/production side effects here. */
export function confirmBom(input: ConfirmSamplingBomInput) { return mutate('sampling_confirm_bom', input, confirmInput); }

/** REQUEST-only edit; same-key recovery and exact receipt/readback validation. */
export function updateRequestDetails(input: UpdateSamplingRequestDetailsInput) { return mutate('sampling_request_details_save', input, detailsInput); }
/** References are upload outputs; the server must verify their receipts. No caller recorder fields. */
export function saveProgressDraft(input: SaveSamplingProgressInput) { return mutate('sampling_progress_save', input, progressInput); }
export function submitProgress(input: SubmitSamplingProgressInput) { return mutate('sampling_progress_submit', input, submitProgressInput); }

export function saveWaitingDetails(input: SaveSamplingWaitingDetailsInput) { return mutate('sampling_waiting_details_save', input, waitingDetailsInput); }
export function saveWaitingBundle(input: WaitingBundleInput) { return mutate('sampling_waiting_bundle', input, waitingBundleInput); }
