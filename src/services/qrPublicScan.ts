import { z } from 'zod';
import type { CustomerProof } from './qrCustomer.ts';

// Scan metadata describes recordings, not permission to play them.
export function publicPlaybackDeadline(proof: CustomerProof | undefined, now: number): number | null {
  if (proof?.state !== 'published' || proof.playback !== 'available') return null;
  const deadline = Date.parse(proof.expiresAt);
  return deadline > now ? deadline : null;
}

/**
 * Public (no-login) label lookup for the native-camera `/scan/{token}` page.
 * Mirrors qrProductScan.ts, but the input is a bare token (not a scanned
 * payload string). Both kinds resolve on the public page: product tokens via
 * `qr_public_scan(p_token uuid)` and tailor tokens via
 * `qr_public_tailor_scan(p_token uuid)`, both granted to anon and both gated by
 * the SQL switch `qr_public_scan_ready`. The frontend is only additionally
 * gated in production builds.
 *
 * Product detail (tailor + video metadata) comes from the additive
 * `qr_public_scan_detail(p_token uuid)` RPC. The product schema is a loose
 * object with OPTIONAL detail fields so payloads from the older RPC (identity
 * only, no detail keys) still parse, and extra keys from a newer RPC are
 * stripped rather than rejected. Detail fields must never make a valid
 * identity payload fail: bad/absent detail degrades to null tailor fields and
 * unavailable videos.
 */
const text = z.string().trim().min(1);
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

// Detail-only fields are parsed tolerantly: anything unexpected collapses to
// the honest "absent" value instead of rejecting the whole product identity.
const detailAvatarKey = z.enum(['jingga', 'hijau', 'biru', 'ungu']).nullable().catch(null);
const detailJoinDate = z.iso.date().nullable().catch(null);
const videoMetaStd = z.object({
  state: z.enum(['available', 'unavailable']).catch('unavailable'),
  expiresAt: z.string().nullable().optional().catch(null),
  recordedAt: z.string().nullable().optional().catch(null),
}).catch({ state: 'unavailable' as const, expiresAt: null, recordedAt: null });
const videosMeta = z.object({
  sewing: videoMetaStd.optional().catch(undefined),
  finishing: videoMetaStd.optional().catch(undefined),
}).catch({});

export const publicVideoMeta = videoMetaStd;
export type PublicVideoMeta = z.infer<typeof publicVideoMeta>;

export const publicScannedProduct = z.object({
  workOrderId: text,
  orderId: text,
  variationId: uuid,
  serialNo: z.int().min(1).max(10_000),
  productName: text.nullable(),
  kodeKonveksi: text.nullable(),
  kodeClient: text.nullable(),
  warna: text.nullable(),
  size: text.nullable(),
  brand: text.nullable(),
  // Optional detail fields (qr_public_scan_detail). Absent on the old RPC.
  tailorId: z.number().int().positive().nullable().optional().catch(null),
  tailorCode: text.nullable().optional().catch(null),
  tailorName: text.nullable().optional().catch(null),
  avatarKey: detailAvatarKey.optional(),
  joinDate: detailJoinDate.optional(),
  videos: videosMeta.optional(),
});

export type PublicScannedProduct = Omit<z.infer<typeof publicScannedProduct>, 'videos'> & {
  videos?: { sewing?: PublicVideoMeta; finishing?: PublicVideoMeta };
};

export const publicScannedTailor = z.object({
  kind: z.literal('tailor'),
  tailorId: z.number().int().positive(),
  tailorCode: text.nullable(),
  name: text,
  avatarKey: z.enum(['jingga', 'hijau', 'biru', 'ungu']).nullable(),
  joinDate: z.iso.date().nullable(),
});

export type PublicScannedTailor = z.infer<typeof publicScannedTailor>;

export type PublicScanResult = PublicScannedProduct | PublicScannedTailor;

export type PublicScanRpc = (
  name: 'qr_public_scan' | 'qr_public_tailor_scan' | 'qr_public_scan_detail',
  args: { p_token: string },
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Normalize a raw path segment to a lowercase UUID token, or null. */
export function normalizePublicScanToken(raw: string): string | null {
  const candidate = raw.trim();
  return UUID_SHAPE.test(candidate) ? candidate.toLowerCase() : null;
}

const PUBLIC_SCAN_CODES = new Set([
  'QR_PRODUCT_NOT_FOUND',
  'QR_PUBLIC_SCAN_DISABLED',
  'QR_SCAN_INVALID_INPUT',
  'QR_TAILOR_NOT_FOUND',
]);

function knownCode(message: string): string | null {
  return [...PUBLIC_SCAN_CODES].find(c => message.includes(c)) ?? null;
}

function invalid(): never { throw new Error('QR_SCAN_INVALID_RESPONSE'); }

// The detail RPC may not be deployed yet. PostgREST reports a missing
// function as PGRST202 / "Could not find the function" (404-style). Only those
// signals fall back silently; real scan errors (disabled/not-found/invalid
// input) and malformed payloads keep their meaning.
function isMissingFunction(message: string): boolean {
  return /PGRST202|Could not find the function|function .* does not exist|404/i.test(message);
}

export function createQrPublicScanService(rpc: PublicScanRpc) {
  async function resolveProductWith(rpcName: 'qr_public_scan' | 'qr_public_scan_detail', normalized: string): Promise<PublicScannedProduct> {
    const { data, error } = await rpc(rpcName, { p_token: normalized });
    if (error) {
      // RPC messages may carry extra context; surface only the known code.
      throw new Error(knownCode(error.message) ?? error.message);
    }
    const parsed = publicScannedProduct.safeParse(data);
    if (!parsed.success) invalid();
    return parsed.data;
  }

  async function resolvePublicScan(token: string): Promise<PublicScannedProduct> {
    const normalized = normalizePublicScanToken(token);
    if (!normalized) throw new Error('QR_SCAN_INVALID_INPUT');
    return resolveProductWith('qr_public_scan', normalized);
  }

  // Product detail (tailor + video metadata) via qr_public_scan_detail. When
  // that RPC is not deployed yet, fall back silently to the identity-only
  // qr_public_scan so the page still resolves. Genuine scan errors
  // (disabled / not-found / invalid input) propagate unchanged.
  async function resolvePublicScanDetail(token: string): Promise<PublicScannedProduct> {
    const normalized = normalizePublicScanToken(token);
    if (!normalized) throw new Error('QR_SCAN_INVALID_INPUT');
    try {
      const { data, error } = await rpc('qr_public_scan_detail', { p_token: normalized });
      if (error) {
        if (isMissingFunction(error.message)) return resolvePublicScan(token);
        throw new Error(knownCode(error.message) ?? error.message);
      }
      const parsed = publicScannedProduct.safeParse(data);
      if (!parsed.success) invalid();
      return parsed.data;
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (isMissingFunction(code)) return resolvePublicScan(token);
      throw error;
    }
  }

  async function resolvePublicScanAny(token: string): Promise<PublicScanResult> {
    try {
      return await resolvePublicScan(token);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code !== 'QR_PRODUCT_NOT_FOUND') throw error;
    }
    // Not a product token — try the tailor identity RPC. A malformed tailor
    // payload is an invalid response; tailor-not-found and the switch-off
    // code keep their meaning (not-found stays the page's not-found state).
    const normalized = normalizePublicScanToken(token);
    if (!normalized) throw new Error('QR_SCAN_INVALID_INPUT');
    const { data, error } = await rpc('qr_public_tailor_scan', { p_token: normalized });
    if (error) {
      const code = [...PUBLIC_SCAN_CODES].find(c => error.message.includes(c)) ?? error.message;
      throw new Error(code === 'QR_TAILOR_NOT_FOUND' ? 'QR_PRODUCT_NOT_FOUND' : code);
    }
    const parsed = publicScannedTailor.safeParse(data);
    if (!parsed.success) invalid();
    return parsed.data;
  }

  return { resolvePublicScan, resolvePublicScanAny, resolvePublicScanDetail };
}
