import { z } from 'zod';
import { parseQrLabelPayload, type QrLabelKind } from './qrLabels.ts';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const positiveId = z.int().min(1).max(2_147_483_647);
const nonblank = z.string().refine(value => value.trim().length > 0);
const station = z.enum(['sewing', 'finishing']);
// The RPC wire calls the non-Sewing stage PIC `finishingPicId`.
const picId = positiveId.nullable();
const pairInput = z.strictObject({ station, productToken: uuid, tailorToken: uuid, finishingPicId: picId });
// Display-only fields (product/variation/tailor names for the station UI).
// Optional + nullable so pair/finalize responses from a not-yet-migrated DB
// (and joins that come back empty) still parse instead of failing strict.
const displayText = z.string().nullable().optional();
const productCheck = z.strictObject({
  status: z.enum(['ready', 'already_recorded', 'sewing_required', 'unavailable']),
  picName: displayText, recordedAt: z.iso.datetime({ offset: true }).nullish(),
});
export type QrProductCheck = z.infer<typeof productCheck>;
const identity = z.strictObject({ stage: station, orderId: nonblank, workOrderId: nonblank,
  variationId: uuid, serial: nonblank, tailorId: positiveId, tailorCode: nonblank, finishingPicId: picId });
const pairTarget = identity.extend({
  productName: displayText, productColor: displayText, productSize: displayText, tailorName: displayText });
export const QR_MAX_VIDEO_BYTES = 20_971_520;
const sizeBytes = z.int().min(1).max(QR_MAX_VIDEO_BYTES);
const contentType = z.enum(['video/mp4', 'video/webm']);
const reservationSchema = z.strictObject({ reservationId: uuid, contentType, sizeBytes,
  expiresAt: z.iso.datetime({ offset: true }), state: z.enum(['pending', 'attested']) });
const attestation = z.strictObject({ reservationId: uuid, verified: z.literal(true), contentType, sizeBytes });
const receiptFields = { actorId: uuid, recordedAt: z.iso.datetime({ offset: true }), quantity: z.literal(1) };
const finalizeReceipt = pairTarget.extend({ ...receiptFields, reservationId: uuid, projectionId: nonblank });
const finishReceipt = z.strictObject({ ...identity.shape, ...receiptFields, stage: z.literal('finishing'),
  finishingPicId: positiveId, projectionId: z.string().startsWith('QR-').min(4) });
export type QrOperatorFinishReceipt = z.infer<typeof finishReceipt>;
export type QrOperatorFinalizeReceipt = z.infer<typeof finalizeReceipt>;
export type QrOperatorStation = z.infer<typeof station>;
export type QrOperatorInput = z.infer<typeof pairInput>;
export type QrOperatorTarget = z.infer<typeof pairTarget>;
export type QrVideoAttestation = z.infer<typeof attestation>;
export type QrOperatorPic = { id: number; name: string };
type PicStage = Exclude<QrOperatorStation, 'sewing'>;
type Reservation = z.infer<typeof reservationSchema>;
type RpcName = 'qr_operator_product_check' | 'qr_operator_pair' | 'qr_operator_reserve_video' | 'qr_operator_finalize' | 'qr_operator_finish';

type Dependencies = {
  enabled: boolean;
  actorId: string;
  workerOrigin: string;
  customerOrigin?: string;
  session: () => Promise<{ actorId: string; token: string } | null>;
  rpc: (name: RpcName, args: Record<string, string | number | null>, token: string) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  upload: (path: string, options: RequestInit) => Promise<Response>;
  stagePics?: (station: PicStage, token: string) => Promise<QrOperatorPic[]>;
};

export function readOperatorScan(payload: string, expected: QrLabelKind, customerOrigin?: string) {
  // Pass the step's expected kind so a public `/scan/{uuid}` URL (which carries
  // no kind of its own) reads as that step's token. Kinded payloads — internal
  // KONVEKSI:QR:1:* and customer #p=/#t= links — are unaffected: a mismatch
  // still returns null here, and any foreign token is rejected by the server
  // pair RPC before a draft can start.
  const label = parseQrLabelPayload(payload, customerOrigin, expected);
  return label?.kind === expected ? label.token : null;
}

function parseResponse<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new Error('QR_INVALID_RESPONSE');
  return parsed.data;
}

// Display fields are UI-only joins: qr_operator_pair emits them, but
// qr_operator_finalize never does (its receipt is built from the
// reservation alone), so an absent/null value on either side means
// "no display data", never an identity mismatch. Only two present,
// different strings conflict.
function displayMismatch(receiptValue: string | null | undefined, targetValue: string | null | undefined) {
  return receiptValue != null && targetValue != null && receiptValue !== targetValue;
}

function argsFor(input: QrOperatorInput) {
  return { p_station: input.station, p_product_token: input.productToken, p_tailor_token: input.tailorToken, p_finishing_pic_id: input.finishingPicId };
}

export function createQrOperatorService(deps: Dependencies) {
  // Only pairs verified by this actor-bound service can be saved.
  const verifiedPairs = new WeakMap<object, QrOperatorInput>();
  const finishing = new WeakMap<object, Promise<QrOperatorFinishReceipt>>();
  async function sessionToken() {
    if (!deps.enabled) throw new Error('QR_OPERATOR_NOT_READY');
    const session = await deps.session();
    if (!session?.token || session.actorId !== deps.actorId) throw new Error('QR_SESSION_REQUIRED');
    return session.token;
  }
  async function rpc(name: RpcName, args: Parameters<Dependencies['rpc']>[1]) {
    const { data, error } = await deps.rpc(name, args, await sessionToken());
    if (error) throw new Error(error.message);
    return data;
  }
  async function pair(input: QrOperatorInput) {
    const parsed = pairInput.safeParse(input);
    if (!parsed.success || parsed.data.productToken === parsed.data.tailorToken
      || (parsed.data.station === 'sewing') !== (parsed.data.finishingPicId === null)) throw new Error('QR_PAIR_INPUT');
    const requested = parsed.data;
    const target = parseResponse(pairTarget, await rpc('qr_operator_pair', argsFor(requested)));
    if (target.stage !== requested.station || target.finishingPicId !== requested.finishingPicId
      || target.tailorId === target.finishingPicId || target.tailorCode !== `PNJ-${String(target.tailorId).padStart(2, '0')}`) throw new Error('QR_INVALID_RESPONSE');
    const result = Object.freeze({ target: Object.freeze(target) });
    verifiedPairs.set(result, requested);
    return result;
  }
  function verifyReceipt(result: QrOperatorTarget & { actorId: string }, target: QrOperatorTarget) {
    if (result.actorId !== deps.actorId || result.stage !== target.stage
      || result.orderId !== target.orderId || result.workOrderId !== target.workOrderId
      || result.variationId !== target.variationId || result.serial !== target.serial
      || result.tailorId !== target.tailorId || result.tailorCode !== target.tailorCode
      || result.finishingPicId !== target.finishingPicId
      || displayMismatch(result.productName, target.productName)
      || displayMismatch(result.productColor, target.productColor)
      || displayMismatch(result.productSize, target.productSize)
      || displayMismatch(result.tailorName, target.tailorName)) throw new Error('QR_INVALID_RESPONSE');
  }
  type VerifiedPair = Awaited<ReturnType<typeof pair>>;
  function finish(pairResult: VerifiedPair) {
    const verified = verifiedPairs.get(pairResult);
    if (verified?.station !== 'finishing') return Promise.reject(new Error('QR_PAIR_INPUT'));
    const pending = finishing.get(pairResult);
    if (pending) return pending;
    const request = rpc('qr_operator_finish', {
      p_product_token: verified.productToken, p_tailor_token: verified.tailorToken, p_finishing_pic_id: verified.finishingPicId,
    }).then(data => {
      const result = parseResponse(finishReceipt, data);
      verifyReceipt(result, pairResult.target);
      return Object.freeze(result);
    }).finally(() => finishing.delete(pairResult));
    finishing.set(pairResult, request);
    return request;
  }
  function prepare(pairResult: VerifiedPair, blob: Blob) {
    if (!deps.enabled) throw new Error('QR_OPERATOR_NOT_READY');
    const verified = verifiedPairs.get(pairResult);
    if (verified?.station !== 'sewing') throw new Error('QR_PAIR_INPUT');
    const pairArgs = argsFor(verified);
    const mime = contentType.safeParse(blob.type.split(';', 1)[0].trim().toLowerCase());
    const size = blob.size;
    if (!mime.success || !sizeBytes.safeParse(size).success) throw new Error('QR_INVALID_VIDEO_INPUT');
    const type = mime.data;
    let origin: URL;
    try { origin = new URL(deps.workerOrigin); } catch { throw new Error('QR_OPERATOR_NOT_READY'); }
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('QR_OPERATOR_NOT_READY');
    let reserved: Reservation | undefined;
    let firstReserveStartedAt: number | undefined;
    let confirmed: QrVideoAttestation | undefined;
    let inFlight: Promise<QrVideoAttestation> | undefined;
    let finalized: QrOperatorFinalizeReceipt | undefined;
    let finalizing: Promise<QrOperatorFinalizeReceipt> | undefined;
    async function transmit() {
      const token = await sessionToken();
      if (confirmed) return confirmed;
      if (!reserved) {
        // No ID yet: the same tuple can recover a lost reserve response only while its pending slot still exists.
        firstReserveStartedAt ??= Date.now();
        if (Date.now() - firstReserveStartedAt >= 15 * 60_000) throw new Error('QR_RESERVATION_UNCERTAIN');
        const { data, error } = await deps.rpc('qr_operator_reserve_video', {
          ...pairArgs, p_content_type: type, p_size_bytes: size,
        }, token);
        if (error) throw new Error(error.message);
        const candidate = parseResponse(reservationSchema, data);
        if (candidate.contentType !== type || candidate.sizeBytes !== size) throw new Error('QR_INVALID_RESPONSE');
        reserved = candidate;
      }
      const uploadToken = await sessionToken();
      const response = await deps.upload(`${origin.origin}/qr-evidence/video/${reserved.reservationId}`, {
        method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit',
        headers: { Authorization: `Bearer ${uploadToken}`, 'Content-Type': reserved.contentType }, body: blob,
      });
      if (response.status !== 200) throw new Error(`QR_UPLOAD_${response.status}`);
      const receipt = parseResponse(attestation, await response.json());
      if (receipt.reservationId !== reserved.reservationId || receipt.contentType !== reserved.contentType
        || receipt.sizeBytes !== reserved.sizeBytes) throw new Error('QR_INVALID_RESPONSE');
      confirmed = Object.freeze(receipt);
      return confirmed;
    }
    async function finalizeConfirmed() {
      if (!confirmed) throw new Error('QR_ATTESTATION_REQUIRED');
      if (finalized) { await sessionToken(); return finalized; }
      const { reservationId } = confirmed;
      const result = parseResponse(finalizeReceipt, await rpc('qr_operator_finalize', { p_reservation_id: reservationId }));
      const target = pairResult.target;
      if (result.reservationId !== reservationId || result.projectionId !== `QR-${reservationId}`) throw new Error('QR_INVALID_RESPONSE');
      verifyReceipt(result, target);
      const accepted = { ...result };
      // Enrich absent/null display values from the pair target (same
      // identity) so the saved screen keeps the human-readable labels.
      if (accepted.productName == null && target.productName !== undefined) accepted.productName = target.productName;
      if (accepted.productColor == null && target.productColor !== undefined) accepted.productColor = target.productColor;
      if (accepted.productSize == null && target.productSize !== undefined) accepted.productSize = target.productSize;
      if (accepted.tailorName == null && target.tailorName !== undefined) accepted.tailorName = target.tailorName;
      finalized = Object.freeze(accepted);
      return finalized;
    }
    return {
      send: () => inFlight ??= transmit().finally(() => { inFlight = undefined; }),
      finalize: () => finalizing ??= finalizeConfirmed().finally(() => { finalizing = undefined; }),
    };
  }
  return {
    readScan: (payload: string, expected: QrLabelKind) => readOperatorScan(payload, expected, deps.customerOrigin),
    async checkProduct(stage: QrOperatorStation, productToken: string) {
      if (!station.safeParse(stage).success || !uuid.safeParse(productToken).success) throw new Error('QR_PRODUCT_INPUT');
      return parseResponse(productCheck, await rpc('qr_operator_product_check', {
        p_station: stage, p_product_token: productToken,
      }));
    },
    pair, finish, prepare, async requireSession() { await sessionToken(); },
    async stagePics(station: PicStage) {
      const token = await sessionToken();
      return deps.stagePics?.(station, token) ?? [];
    },
  };
}

export type QrOperatorService = ReturnType<typeof createQrOperatorService>;
export type QrVerifiedPair = Awaited<ReturnType<QrOperatorService['pair']>>;
export type QrOperatorDraft = ReturnType<QrOperatorService['prepare']>;
