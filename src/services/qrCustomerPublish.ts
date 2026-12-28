/**
 * Owner-only publication of one finished piece to the customer page.
 * Calls `qr_customer_publish(p_product_token uuid)`; the RPC enforces the
 * owner role (`profiles.role = 'owner'`), the operator activation gate, and
 * verified sewing + finishing evidence server-side. This module only maps
 * the outcome onto honest UI states — it never invents a token and never
 * reports success unless the RPC returned boolean true.
 */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type QrCustomerPublishStatus =
  | 'published'
  | 'forbidden'
  | 'proof-required'
  | 'held'
  | 'revoked'
  | 'error';

export type QrCustomerPublishResult = { status: QrCustomerPublishStatus; message: string };

export type QrCustomerPublishRpc = (
  name: 'qr_customer_publish',
  args: { p_product_token: string },
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

const ERROR_MESSAGES: Record<Exclude<QrCustomerPublishStatus, 'published' | 'error'>, string> = {
  forbidden: 'Hanya owner yang dapat menerbitkan halaman produk.',
  'proof-required': 'Belum ada video Jahit dan Finishing terverifikasi untuk pcs ini.',
  held: 'Penerbitan belum aktif.',
  revoked: 'Halaman produk pcs ini sudah dicabut.',
};

const ERROR_CODES: Record<Exclude<QrCustomerPublishStatus, 'published' | 'error'>, string> = {
  forbidden: 'QR_PUBLICATION_FORBIDDEN',
  'proof-required': 'QR_PUBLICATION_PROOF_REQUIRED',
  held: 'QR_PUBLICATION_HELD',
  revoked: 'QR_PUBLICATION_REVOKED',
};

const UNKNOWN_MESSAGE = 'Penerbitan belum terkonfirmasi. Coba lagi.';

export function classifyQrCustomerPublishError(message: string): QrCustomerPublishResult {
  for (const status of Object.keys(ERROR_CODES) as Array<keyof typeof ERROR_CODES>) {
    if (message.includes(ERROR_CODES[status])) return { status, message: ERROR_MESSAGES[status] };
  }
  return { status: 'error', message: UNKNOWN_MESSAGE };
}

export function createQrCustomerPublishService(rpc: QrCustomerPublishRpc) {
  async function publishQrCustomerPublication(productToken: string): Promise<QrCustomerPublishResult> {
    const normalized = typeof productToken === 'string' ? productToken.trim().toLowerCase() : '';
    if (!UUID_SHAPE.test(normalized)) return { status: 'error', message: 'Token produk tidak valid.' };
    let outcome: Awaited<ReturnType<QrCustomerPublishRpc>>;
    try {
      outcome = await rpc('qr_customer_publish', { p_product_token: normalized });
    } catch {
      return { status: 'error', message: UNKNOWN_MESSAGE };
    }
    if (outcome.error) return classifyQrCustomerPublishError(outcome.error.message);
    // The RPC returns boolean true only after publishing or replaying an
    // already-active publication; anything else is unconfirmed, never success.
    return outcome.data === true
      ? { status: 'published', message: 'Sudah terbit — customer dapat memutar video.' }
      : { status: 'error', message: UNKNOWN_MESSAGE };
  }
  return { publishQrCustomerPublication };
}

export type QrCustomerPublishService = ReturnType<typeof createQrCustomerPublishService>;

export type HistoryPublication = { reservationId: string; serial: number } & (
  | { status: 'pending'; productToken: string }
  | { status: 'published' | 'expired' | 'revoked'; productToken: null }
);

export async function readHistoryPublication(id: string, rpc: (
  name: 'qr_history_publication', args: { p_reservation_id: string },
) => PromiseLike<{ data: unknown; error: unknown }>): Promise<HistoryPublication | null> {
  if (!UUID_SHAPE.test(id)) return null;
  try {
    const { data, error } = await rpc('qr_history_publication', { p_reservation_id: id });
    if (error || !data || typeof data !== 'object') return null;
    const { reservationId, serial, status, productToken } = data as Record<string, unknown>;
    if (reservationId !== id || typeof serial !== 'number' || !Number.isSafeInteger(serial) || serial < 1) return null;
    if (status === 'pending' && typeof productToken === 'string' && UUID_SHAPE.test(productToken)) {
      return { reservationId, serial, status, productToken };
    }
    if (productToken === null && (status === 'published' || status === 'expired' || status === 'revoked')) {
      return { reservationId, serial, status, productToken };
    }
  } catch { /* Never expose raw RPC errors or tokens in the dialog. */ }
  return null;
}
