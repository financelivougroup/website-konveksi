import { UUID_PATTERN } from './cleanup';
import type { Env } from './env';
import { json } from './errors';

export const QR_CUSTOMER_PREFIX = '/qr-customer';
const LOOKUP = `${QR_CUSTOMER_PREFIX}/lookup`;
const VIDEO = `${QR_CUSTOMER_PREFIX}/video`;
const STAGES = ['sewing', 'finishing'] as const;
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const MAX_JSON_BYTES = 512;
const TYPES = { 'video/mp4': 'mp4', 'video/webm': 'webm' } as const;
type VideoType = keyof typeof TYPES;
type Media = { actorId: string; reservationId: string; objectKey: string; sizeBytes: number;
  contentType: VideoType; etag: string; sha256: string; expiresAt: number };

const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  Vary: 'Origin',
};
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const uuid = (v: unknown): v is string => typeof v === 'string' && v.length === 36 && UUID_PATTERN.test(v);
const nullableString = (v: unknown): v is string | null => v === null || typeof v === 'string';
const unavailable = (origin: string | null) => json({ error: 'QR_CUSTOMER_UNAVAILABLE' }, 404, origin, PRIVATE_HEADERS);
const invalid = (origin: string | null) => json({ error: 'QR_CUSTOMER_INVALID_REQUEST' }, 400, origin, PRIVATE_HEADERS);

function getConfig(env: Env) {
  const bucket = env.QR_EVIDENCE_VIDEO_BUCKET;
  const limiter = env.QR_CUSTOMER_RATE_LIMIT;
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (env.QR_CUSTOMER_ENABLED !== 'true' || !bucket || !limiter || !key) return null;
  try {
    const url = new URL(env.SUPABASE_URL);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return { bucket, limiter, key, base: url.origin };
  } catch { return null; }
}

type Config = NonNullable<ReturnType<typeof getConfig>>;
async function rpc(cfg: Config, name: 'qr_customer_lookup_private' | 'qr_customer_video_private', args: object): Promise<unknown> {
  const response = await fetch(`${cfg.base}/rest/v1/rpc/${name}`, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000),
    headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error('QR customer RPC failed');
  return response.json();
}

async function readInput(request: Request): Promise<Record<string, unknown> | null> {
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json'
      || request.headers.has('content-encoding') || !request.body) return null;
  const bytes = new Uint8Array(MAX_JSON_BYTES);
  let length = 0;
  const reader = request.body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.byteLength > MAX_JSON_BYTES) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length)));
    return plain(value) ? value : null;
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export function media(raw: unknown): Media | null {
  if (!plain(raw) || raw.state !== 'attested' || !uuid(raw.actorId) || !uuid(raw.reservationId)
    || (raw.contentType !== 'video/mp4' && raw.contentType !== 'video/webm')
    || raw.objectKey !== `qr-evidence-video/v1/${raw.reservationId}.${TYPES[raw.contentType]}`
    || typeof raw.sizeBytes !== 'number' || !Number.isSafeInteger(raw.sizeBytes) || raw.sizeBytes < 1 || raw.sizeBytes > MAX_VIDEO_BYTES
    || typeof raw.etag !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(raw.etag)
    || typeof raw.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(raw.sha256)
    || typeof raw.expiresAt !== 'string') return null;
  const expiresAt = Date.parse(raw.expiresAt);
  if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) return null;
  return { actorId: raw.actorId, reservationId: raw.reservationId, contentType: raw.contentType,
    objectKey: raw.objectKey, sizeBytes: raw.sizeBytes, etag: raw.etag, sha256: raw.sha256, expiresAt };
}

function matches(object: R2Object | null, expected: Media): boolean {
  const digest = object?.checksums?.sha256;
  return !!object && !!digest && Date.now() < expected.expiresAt
    && object.key === expected.objectKey && object.size === expected.sizeBytes && object.etag === expected.etag
    && object.httpMetadata?.contentType === expected.contentType
    && object.customMetadata?.actorId === expected.actorId && object.customMetadata?.reservationId === expected.reservationId
    && Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') === expected.sha256;
}

function display(value: unknown) {
  if (value === null) return null;
  if (!plain(value) || !nullableString(value.alias) || !nullableString(value.avatarKey)) throw new Error('Invalid QR display');
  return { alias: value.alias, avatarKey: value.avatarKey };
}

async function lookup(cfg: Config, origin: string | null, input: Record<string, unknown>) {
  if (!Object.keys(input).length || !Object.entries(input).every(([k, v]) => (k === 'productToken' || k === 'tailorToken') && uuid(v))) return invalid(origin);
  const raw = await rpc(cfg, 'qr_customer_lookup_private', {
    p_product_token: input.productToken ?? null, p_tailor_token: input.tailorToken ?? null,
  });
  if (!plain(raw) || !plain(raw.projection) || !plain(raw.media)) return unavailable(origin);
  const p = raw.projection;
  const metadata = raw.media;
  if (!input.productToken && p.kind === 'tailor' && p.requiresProductQr === true) {
    return json({ kind: p.kind, requiresProductQr: true, tailor: display(p.tailor) }, 200, origin, PRIVATE_HEADERS);
  }
  if (!input.productToken || p.kind !== 'product' || typeof p.product !== 'string' || !nullableString(p.color)
    || !nullableString(p.size) || !Array.isArray(p.proofs) || p.proofs.length !== STAGES.length) return unavailable(origin);
  const proofs = await Promise.all(p.proofs.map(async (proof: unknown, i: number) => {
    const stage = STAGES[i];
    if (!plain(proof) || proof.stage !== stage || (proof.state !== 'published' && proof.state !== 'expired')
      || typeof proof.expiresAt !== 'string' || !Number.isFinite(Date.parse(proof.expiresAt))) throw new Error('Invalid QR proof');
    const expected = proof.state === 'published' && Date.now() < Date.parse(proof.expiresAt) ? media(metadata[stage]) : null;
    // R2 outage must not hide the published product or proof fallback.
    const available = expected && await cfg.bucket.head(expected.objectKey).then(object => matches(object, expected), () => false);
    const state = Date.now() >= Date.parse(proof.expiresAt) ? 'expired' : proof.state;
    return { stage, state, expiresAt: proof.expiresAt, playback: available && state === 'published' ? 'available' : 'unavailable' };
  }));
  return json({ kind: p.kind, product: p.product, color: p.color, size: p.size, tailor: display(p.tailor), proofs }, 200, origin, PRIVATE_HEADERS);
}

async function video(cfg: Config, origin: string | null, input: Record<string, unknown>) {
  if (Object.keys(input).length !== 2 || !uuid(input.productToken) || (input.stage !== 'sewing' && input.stage !== 'finishing')) return invalid(origin);
  const expected = media(await rpc(cfg, 'qr_customer_video_private', { p_product_token: input.productToken, p_stage: input.stage }));
  if (!expected) return unavailable(origin);
  return streamVerifiedVideo(cfg.bucket, expected, origin);
}

export async function streamVerifiedVideo(bucket: R2Bucket, expected: Media, origin: string | null) {
  const object = await bucket.get(expected.objectKey, { onlyIf: { etagMatches: expected.etag } });
  if (!object || !('body' in object)) return unavailable(origin);
  if (!matches(object, expected)) {
    void object.body.cancel().catch(() => undefined);
    return unavailable(origin);
  }
  // Full bounded response, not a reusable URL or an unauthenticated Range request.
  // The client uses fetch().blob() then a local object URL, revoking it on close.
  // FixedLengthStream lets Workers enforce and emit the attested Content-Length.
  const stream = new FixedLengthStream(expected.sizeBytes);
  void object.body.pipeTo(stream.writable).catch(() => undefined);
  return new Response(stream.readable, { headers: {
    ...PRIVATE_HEADERS, 'Content-Type': expected.contentType, 'Accept-Ranges': 'none',
    ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
  } });
}

export async function handleQrCustomer(request: Request, env: Env, url: URL, origin: string | null): Promise<Response> {
  // Origin is a browser constraint, not authorization; UUID possession and SQL
  // publication are required regardless of whether an Origin header is sent.
  if (request.headers.has('origin') && !origin) return new Response(null, { status: 403, headers: PRIVATE_HEADERS });
  const cfg = getConfig(env);
  if (!cfg || (url.pathname !== LOOKUP && url.pathname !== VIDEO) || url.search) return unavailable(origin);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    ...PRIVATE_HEADERS, ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'content-type',
  } });
  if (request.method !== 'POST') return unavailable(origin);
  try {
    // Cloudflare supplies this header at its public ingress. Never use caller-
    // selectable token or X-Forwarded-For as the limiter key. Missing IPs share
    // a bucket. Endpoint-specific counters prevent lookup consuming video quota.
    const ip = request.headers.get('CF-Connecting-IP') ?? '';
    const limit = await cfg.limiter.limit({ key: `${url.pathname}:${/^[0-9a-f:.]{1,45}$/i.test(ip) ? ip : 'unknown'}` });
    if (!limit.success) return json({ error: 'QR_CUSTOMER_RATE_LIMITED' }, 429, origin, { ...PRIVATE_HEADERS, 'Retry-After': '60' });
    const input = await readInput(request);
    if (!input) return invalid(origin);
    return await (url.pathname === VIDEO ? video : lookup)(cfg, origin, input);
  } catch {
    // No token, object key, remote body, or exception detail in customer logs.
    return unavailable(origin);
  }
}
