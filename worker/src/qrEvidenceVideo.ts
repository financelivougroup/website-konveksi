import { media, streamVerifiedVideo } from './qrCustomer';
import { UUID_PATTERN } from './cleanup';
import type { Env } from './env';
import { HttpError } from './errors';
import { matchesVideoContainer } from './qrVideoContainer';

export const QR_VIDEO_UPLOAD_PREFIX = '/qr-evidence/video/';
const KEY_PREFIX = 'qr-evidence-video/v1/';
const MAX_BYTES = 20 * 1024 * 1024;
const EXTENSIONS = { 'video/mp4': 'mp4', 'video/webm': 'webm' } as const;
type VideoType = keyof typeof EXTENSIONS;
type Reservation = {
  actorId: string;
  reservationId: string;
  objectKey: string;
  contentType: VideoType;
  sizeBytes: number;
} & ({ state: 'pending'; etag: null; sha256: null } | { state: 'attested'; etag: string; sha256: string });
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const hex = (bytes: ArrayBuffer): string => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const configError = () => new HttpError(503, 'QR_VIDEO_NOT_CONFIGURED', 'Penyimpanan video QR belum tersedia.');
const unavailable = () => new HttpError(502, 'QR_VIDEO_RPC_FAILED', 'Pencatatan video QR belum terkonfirmasi.');
const conflict = () => new HttpError(409, 'QR_VIDEO_OBJECT_CONFLICT', 'Objek video tidak cocok dengan percobaan unggah ini.');

function config(env: Env) {
  const bucket = env.QR_EVIDENCE_VIDEO_BUCKET;
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (env.QR_EVIDENCE_VIDEO_ENABLED !== 'true' || !bucket || typeof bucket.head !== 'function' || typeof bucket.put !== 'function' || !key) throw configError();
  try {
    const url = new URL(env.SUPABASE_URL);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw configError();
    return { bucket, key, base: url.origin };
  } catch { throw configError(); }
}

async function rpc(cfg: ReturnType<typeof config>, name: 'qr_history_video_private' | 'qr_evidence_video_authorize_upload' | 'qr_evidence_video_attest', args: object): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${cfg.base}/rest/v1/rpc/${name}`, {
      method: 'POST', redirect: 'manual',
      headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
  } catch { throw unavailable(); }
  if (response.status === 404) throw configError();
  if (!response.ok) throw unavailable();
  try { return await response.json(); } catch { throw unavailable(); }
}

function validEtag(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function parseReservation(raw: unknown, actorId: string, reservationId: string): Reservation {
  if (!plain(raw) || raw.actorId !== actorId || raw.reservationId !== reservationId
    || (raw.contentType !== 'video/mp4' && raw.contentType !== 'video/webm')
    || raw.objectKey !== `${KEY_PREFIX}${reservationId}.${EXTENSIONS[raw.contentType]}`
    || typeof raw.sizeBytes !== 'number' || !Number.isSafeInteger(raw.sizeBytes) || raw.sizeBytes < 1 || raw.sizeBytes > MAX_BYTES) throw unavailable();
  const base = { actorId, reservationId, objectKey: raw.objectKey, contentType: raw.contentType, sizeBytes: raw.sizeBytes } as const;
  if (raw.state === 'pending' && raw.etag === null && raw.sha256 === null) return { ...base, state: 'pending', etag: null, sha256: null };
  if (raw.state === 'attested' && validEtag(raw.etag) && typeof raw.sha256 === 'string' && /^[0-9a-f]{64}$/.test(raw.sha256)) {
    return { ...base, state: 'attested', etag: raw.etag, sha256: raw.sha256 };
  }
  throw unavailable();
}

function requestType(request: Request): VideoType {
  const type = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'video/mp4' && type !== 'video/webm') throw new HttpError(415, 'QR_VIDEO_TYPE', 'Gunakan video MP4 atau WebM.');
  const encoding = request.headers.get('content-encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') throw new HttpError(415, 'QR_VIDEO_ENCODING', 'Kirim video tanpa Content-Encoding.');
  return type;
}

async function readVideo(request: Request, exactSize: number): Promise<Uint8Array<ArrayBuffer>> {
  const incorrectSize = () => new HttpError(400, 'QR_VIDEO_SIZE', 'Ukuran video tidak sama dengan reservasi.');
  const tooLarge = () => new HttpError(413, 'QR_VIDEO_TOO_LARGE', 'Ukuran video melebihi 20 MiB.');
  const length = request.headers.get('content-length');
  if (length !== null) {
    if (!/^\d+$/.test(length)) throw incorrectSize();
    if (Number(length) > MAX_BYTES) throw tooLarge();
    if (Number(length) !== exactSize) throw incorrectSize();
  }
  if (!request.body) throw incorrectSize();
  const reader = request.body.getReader();
  // The database-approved (bounded) length fixes memory consumption; incoming chunks
  // are counted independently. No partial R2 object is created on a failed stream.
  const bytes = new Uint8Array(exactSize);
  let offset = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const next = offset + value.byteLength;
      if (next > MAX_BYTES) throw tooLarge();
      if (next > exactSize) throw incorrectSize();
      bytes.set(value, offset);
      offset = next;
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'QR_VIDEO_STREAM', 'Aliran video terputus.');
  } finally { reader.releaseLock(); }
  if (offset !== exactSize) throw incorrectSize();
  return bytes;
}

async function storeOrRecover(bucket: R2Bucket, reserved: Reservation, bytes: Uint8Array<ArrayBuffer>, digest: ArrayBuffer): Promise<{ etag: string; sha256: string }> {
  const sha256 = hex(digest);
  const { actorId, reservationId, objectKey, contentType, sizeBytes } = reserved;
  if (reserved.state === 'attested' && reserved.sha256 !== sha256) throw conflict();
  let object: R2Object | null;
  try {
    object = reserved.state === 'pending' ? await bucket.put(objectKey, bytes, {
      onlyIf: new Headers({ 'If-None-Match': '*' }),
      sha256: digest,
      httpMetadata: { contentType, cacheControl: 'private, no-store' },
      customMetadata: { reservationId, actorId },
    }) : null;
    // R2 returns null when the conditional write loses. Never overwrite, delete,
    // or attest a conflicting object. HEAD recovers both timeout and replay cases.
    object ??= await bucket.head(objectKey);
  } catch { throw new HttpError(502, 'QR_VIDEO_STORAGE_FAILED', 'Penyimpanan video belum terkonfirmasi.'); }
  if (!object || object.key !== objectKey || object.size !== sizeBytes
    || object.httpMetadata?.contentType !== contentType || object.customMetadata?.actorId !== actorId
    || object.customMetadata?.reservationId !== reservationId || !object.checksums?.sha256
    || hex(object.checksums.sha256) !== sha256 || !validEtag(object.etag)
    || (reserved.state === 'attested' && object.etag !== reserved.etag)) throw conflict();
  return { etag: object.etag, sha256 };
}

export async function readQrHistoryVideo(env: Env, viewerId: string, reservationId: string, origin: string | null) {
  const denied = () => new HttpError(404, 'QR_HISTORY_UNAVAILABLE', 'Video tidak tersedia.');
  if (!UUID_PATTERN.test(reservationId) || reservationId !== reservationId.toLowerCase()) throw denied();
  const cfg = config(env);
  const expected = media(await rpc(cfg, 'qr_history_video_private', {
    p_viewer_id: viewerId, p_reservation_id: reservationId,
  }));
  if (!expected || expected.reservationId !== reservationId) throw denied();
  return streamVerifiedVideo(cfg.bucket, expected, origin);
}

export async function uploadQrEvidenceVideo(request: Request, env: Env, actorId: string, reservationId: string) {
  const cfg = config(env);
  if (!UUID_PATTERN.test(reservationId) || reservationId !== reservationId.toLowerCase()) {
    throw new HttpError(404, 'QR_VIDEO_RESERVATION_NOT_FOUND', 'Reservasi video tidak ditemukan.');
  }
  const contentType = requestType(request);
  const identity = { p_actor_id: actorId, p_reservation_id: reservationId };
  const raw = await rpc(cfg, 'qr_evidence_video_authorize_upload', identity);
  if (raw === null) throw new HttpError(404, 'QR_VIDEO_RESERVATION_NOT_FOUND', 'Reservasi video tidak ditemukan.');
  const reserved = parseReservation(raw, actorId, reservationId);
  if (reserved.contentType !== contentType) throw new HttpError(415, 'QR_VIDEO_TYPE', 'Tipe video tidak sama dengan reservasi.');
  const bytes = await readVideo(request, reserved.sizeBytes);
  if (!matchesVideoContainer(bytes, contentType)) throw new HttpError(415, 'QR_VIDEO_CONTENT_MISMATCH', 'Isi berkas tidak sesuai tipe video.');
  const { etag, sha256 } = await storeOrRecover(cfg.bucket, reserved, bytes, await crypto.subtle.digest('SHA-256', bytes));
  const confirmed = parseReservation(await rpc(cfg, 'qr_evidence_video_attest', {
    ...identity, p_object_key: reserved.objectKey, p_content_type: contentType,
    p_size_bytes: reserved.sizeBytes, p_etag: etag, p_sha256: sha256,
  }), actorId, reservationId);
  if (confirmed.state !== 'attested' || confirmed.objectKey !== reserved.objectKey || confirmed.contentType !== contentType
    || confirmed.sizeBytes !== reserved.sizeBytes || confirmed.etag !== etag || confirmed.sha256 !== sha256) throw unavailable();
  return { reservationId, verified: true, contentType, sizeBytes: reserved.sizeBytes };
}
