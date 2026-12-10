import { z } from 'zod';

/**
 * Public (no-login) label lookup for the native-camera `/scan/{token}` page.
 * Mirrors qrProductScan.ts, but the input is a bare token (not a scanned
 * payload string). Both kinds resolve on the public page: product tokens via
 * `qr_public_scan(p_token uuid)` and tailor tokens via
 * `qr_public_tailor_scan(p_token uuid)`, both granted to anon and both gated by
 * the SQL switch `qr_public_scan_ready`. The frontend is only additionally
 * gated in production builds.
 */
const text = z.string().trim().min(1);
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

export const publicScannedProduct = z.strictObject({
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
});

export type PublicScannedProduct = z.infer<typeof publicScannedProduct>;

export const publicScannedTailor = z.strictObject({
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
  name: 'qr_public_scan' | 'qr_public_tailor_scan',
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

export function createQrPublicScanService(rpc: PublicScanRpc) {
  async function resolvePublicScan(token: string): Promise<PublicScannedProduct> {
    const normalized = normalizePublicScanToken(token);
    if (!normalized) throw new Error('QR_SCAN_INVALID_INPUT');
    const { data, error } = await rpc('qr_public_scan', { p_token: normalized });
    if (error) {
      // RPC messages may carry extra context; surface only the known code.
      throw new Error(knownCode(error.message) ?? error.message);
    }
    const parsed = publicScannedProduct.safeParse(data);
    if (!parsed.success) invalid();
    return parsed.data;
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

  return { resolvePublicScan, resolvePublicScanAny };
}
