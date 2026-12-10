import { z } from 'zod';

/**
 * Public (no-login) label lookup for the native-camera `/scan/{token}` page.
 * Mirrors qrProductScan.ts, but the input is a bare token (not a scanned
 * payload string) and the RPC is `qr_public_scan(p_token uuid)`, granted to
 * anon. The SQL-side switch `qr_public_scan_ready` is the real control; the
 * frontend is only additionally gated in production builds.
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

export type PublicScanRpc = (
  name: 'qr_public_scan',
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
]);

function invalid(): never { throw new Error('QR_SCAN_INVALID_RESPONSE'); }

export function createQrPublicScanService(rpc: PublicScanRpc) {
  return {
    async resolvePublicScan(token: string): Promise<PublicScannedProduct> {
      const normalized = normalizePublicScanToken(token);
      if (!normalized) throw new Error('QR_SCAN_INVALID_INPUT');
      const { data, error } = await rpc('qr_public_scan', { p_token: normalized });
      if (error) {
        // RPC messages may carry extra context; surface only the known code.
        const code = [...PUBLIC_SCAN_CODES].find(c => error.message.includes(c));
        throw new Error(code ?? error.message);
      }
      const parsed = publicScannedProduct.safeParse(data);
      if (!parsed.success) invalid();
      return parsed.data;
    },
  };
}
