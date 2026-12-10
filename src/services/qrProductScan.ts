import { z } from 'zod';
import { parseQrLabelPayload } from './qrLabels.ts';

/**
 * Resolve a printed product label to the Work Order that entry pages record
 * against. The scanner may send the internal payload (`KONVEKSI:QR:1:PRODUCT:…`)
 * or the customer URL (`…/qr-customer#p=…`); both carry the same UUID token.
 *
 * `qr_product_pieces` is readable only through `qr_product_scan_resolve`, so the
 * browser never queries the label table directly.
 */
const text = z.string().trim().min(1);
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

const scannedProduct = z.strictObject({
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

export type ScannedProduct = z.infer<typeof scannedProduct>;

export type ScanRpc = (
  name: 'qr_product_scan_resolve',
  args: { p_input: { token: string } },
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

const scanIssues: Record<string, string> = {
  QR_SCAN_UNREADABLE: 'Kode QR tidak dikenali. Pastikan yang dipindai adalah label produk Konveksi.',
  QR_SCAN_TAILOR_LABEL: 'Label ini milik penjahit, bukan label produk. Pindai label produk pada kemasan.',
  QR_PRODUCT_NOT_FOUND: 'Label produk tidak terdaftar. Periksa label atau buat ulang label di kartu Cutting.',
  QR_SCAN_INVALID_INPUT: 'Token pada label tidak valid. Pindai ulang label produk.',
  QR_SCAN_INVALID_RESPONSE: 'Balasan server tidak dikenali. Muat ulang halaman lalu pindai lagi.',
  QR_SCAN_NOT_ELIGIBLE: 'Produk ini belum memenuhi syarat entry pada tahap ini.',
};

export function scanIssueText(error: unknown) {
  const code = error instanceof Error ? error.message : '';
  return scanIssues[code] ?? (code ? `Scan gagal: ${code}` : 'Scan gagal. Coba lagi.');
}

/** Parse a scanned payload and return only a product token. */
export function scanTokenFromPayload(payload: string, configuredOrigin?: unknown): string {
  const parsed = parseQrLabelPayload(payload.trim(), configuredOrigin);
  if (!parsed) throw new Error('QR_SCAN_UNREADABLE');
  if (parsed.kind !== 'product') throw new Error('QR_SCAN_TAILOR_LABEL');
  return parsed.token;
}

function invalid(): never { throw new Error('QR_SCAN_INVALID_RESPONSE'); }

export function createQrProductScanService(
  rpc: ScanRpc,
  configuredOrigin?: unknown,
  probeTailor?: (token: string) => Promise<boolean>,
) {
  return {
    async resolve(payload: string): Promise<ScannedProduct> {
      const token = scanTokenFromPayload(payload, configuredOrigin);
      const { data, error } = await rpc('qr_product_scan_resolve', { p_input: { token } });
      if (error) {
        if (error.message.includes('QR_PRODUCT_NOT_FOUND')) {
          // A printed tailor label points at a /scan/ URL, which
          // parseQrLabelPayload classifies as product. Probe the public
          // tailor identity so the operator sees the tailor-label message
          // instead of product-not-found. Without a probe (tests / old
          // callers) the behaviour is unchanged.
          const isScanUrl = payload.trim().includes('/scan/');
          if (isScanUrl && probeTailor && await probeTailor(token)) {
            throw new Error('QR_SCAN_TAILOR_LABEL');
          }
          throw new Error('QR_PRODUCT_NOT_FOUND');
        }
        throw new Error(error.message);
      }
      const parsed = scannedProduct.safeParse(data);
      if (!parsed.success) invalid();
      return parsed.data;
    },
  };
}
