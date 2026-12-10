import qrcode from 'qrcode-generator';
import { qrLabelPayload, type QrLabelKind } from './qrLabels.ts';

/**
 * Native-camera scan URL printed on labels: `{origin}/scan/{token}` where the
 * origin is the runtime `window.location.origin` (protocol//host:port), so the
 * printed QR always points back at whatever host served the app (LAN IP,
 * Tailscale name, or public domain). The token is the lowercase UUID piece
 * token for product labels and the tailor token for tailor labels — the same
 * token the internal KONVEKSI payload carries. `/scan/` is resolved by the
 * public `qr_public_scan` RPC (product tokens) and `qr_public_tailor_scan`
 * (tailor tokens) behind the switch `qr_public_scan_ready` — see PublicScanPage.
 */
export function publicScanUrl(origin: string, token: string): string {
  // qrLabelPayload validates the UUID shape; it only accepts lowercase, so
  // normalize case first — an invalid token can never be encoded into a URL.
  const normalized = token.trim().toLowerCase();
  qrLabelPayload('product', normalized);
  return `${origin}/scan/${normalized}`;
}

export type QrMatrix = {
  /** SVG path data for the dark modules, run-length merged per row. */
  path: string;
  /** Module count including the QR body only (quiet zone excluded). */
  moduleCount: number;
  /** Total extent in modules including the 4-module quiet zone on each side. */
  extent: number;
};

export const QR_QUIET_MODULES = 4;

/** Encode `text` as a QR matrix (error correction M) and build an SVG path. */
export function encodeQrMatrix(text: string): QrMatrix {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const count = qr.getModuleCount();
  let path = '';
  for (let row = 0; row < count; row++) {
    let runStart = -1;
    for (let col = 0; col <= count; col++) {
      const dark = col < count && qr.isDark(row, col);
      if (dark && runStart < 0) runStart = col;
      if (!dark && runStart >= 0) {
        path += `M${runStart + QR_QUIET_MODULES} ${row + QR_QUIET_MODULES}h${col - runStart}v1h-${col - runStart}z`;
        runStart = -1;
      }
    }
  }
  return { path, moduleCount: count, extent: count + QR_QUIET_MODULES * 2 };
}

export type PrintedLabelEncoding =
  | { graphic: 'qr'; url: string; matrix: QrMatrix }
  | { graphic: 'barcode'; internalPayload: string };

/**
 * Decide what a printed label shows. In a browser the runtime origin is used
 * for the native-camera `/scan/` URL; without `window` (tests/SSR) the caller
 * falls back to the internal KONVEKSI payload rendered as Code-128.
 */
export function printedLabelEncoding(
  kind: QrLabelKind,
  token: string,
  origin: string | null,
): PrintedLabelEncoding {
  const internalPayload = qrLabelPayload(kind, token);
  if (!origin) return { graphic: 'barcode', internalPayload };
  const url = publicScanUrl(origin, token);
  return { graphic: 'qr', url, matrix: encodeQrMatrix(url) };
}
