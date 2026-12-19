/**
 * Format tanggal seragam untuk seluruh UI: **DD/MM/YYYY**.
 *
 * Ini satu-satunya sumber format tanggal tampilan. Jangan membuat formatter
 * lokal baru di komponen — impor dari sini supaya seragam.
 *
 * Aturan:
 * - `YYYY-MM-DD` polos (kolom `date` DB / `input type="date"`) dibaca apa adanya
 *   lewat pemotongan string, supaya tidak bergeser gara-gara zona waktu.
 * - Timestamp ISO (dengan jam/zona) dikonversi ke waktu lokal browser.
 * - Nilai kosong / tidak valid menghasilkan `—`.
 */

const EMPTY = '—';

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

type DateInput = string | Date | null | undefined;

function toValidDate(value: string | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Compact date for the Sampling and Production kanban footers. */
export function formatCardDate(value: DateInput): string {
  const [day, month, year] = formatDate(value).split('/');
  const name = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'][Number(month) - 1];
  return name && year ? `${day} ${name} ${year}` : EMPTY;
}

/** `DD/MM/YYYY` untuk kolom dan label tanggal. */
export function formatDate(value: DateInput): string {
  if (!value) return EMPTY;

  if (typeof value === 'string') {
    const match = DATE_ONLY.exec(value.trim());
    if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  }

  const date = toValidDate(value);
  if (!date) return EMPTY;
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/** `DD/MM/YYYY HH:mm` untuk field yang menyimpan tanggal sekaligus jam. */
export function formatDateTime(value: DateInput): string {
  if (!value) return EMPTY;

  const date = toValidDate(value);
  if (!date) return EMPTY;
  return `${formatDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * `DD-MM-YYYY` khusus nama file unduhan.
 *
 * Garis miring tidak sah di nama file (dibaca sebagai pemisah direktori),
 * jadi urutan hari-dulu dipertahankan dengan tanda hubung.
 */
export function formatDateForFilename(value: DateInput = new Date()): string {
  return formatDate(value).replaceAll('/', '-');
}
