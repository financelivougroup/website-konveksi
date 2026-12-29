/**
 * Ubah error apa pun menjadi satu kalimat yang bisa dimengerti.
 *
 * Pesan dari server biasanya sudah kalimat bahasa Indonesia, jadi diteruskan
 * apa adanya. Terjemahkan kode bisnis dan galat teknis yang dikenali.
 */
const OFFLINE = /failed to fetch|fetch failed|networkerror|network request failed|load failed|err_internet|err_network|err_connection/i;
const EXPIRED = /jwt expired|invalid jwt|refresh token/i;
const TECHNICAL = /^(typeerror|referenceerror|syntaxerror|rangeerror)\b/i;

export const OFFLINE_MESSAGE = 'Koneksi terputus. Coba lagi.';
export const EXPIRED_MESSAGE = 'Sesi berakhir. Muat ulang halaman lalu masuk lagi.';

export function friendlyError(error: unknown, fallback = 'Terjadi kesalahan. Coba lagi.'): string {
  const raw = typeof error === 'string'
    ? error
    : error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message ?? '')
      : '';
  const message = raw.trim();
  if (!message) return fallback;
  if (/\bRECONCILED_LOCKED\b/.test(message)) {
    return 'Transaksi ini sudah direkonsiliasi. Lepas pasangannya dulu di Rekonsiliasi.';
  }
  if (OFFLINE.test(message)) return OFFLINE_MESSAGE;
  if (EXPIRED.test(message)) return EXPIRED_MESSAGE;
  if (TECHNICAL.test(message) || (error instanceof Error && /^(Type|Reference|Syntax|Range)Error$/.test(error.name))) return fallback;
  return message;
}
