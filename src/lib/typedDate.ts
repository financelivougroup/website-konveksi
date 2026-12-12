/**
 * Helper murni untuk input tanggal terketik (dd/MM/yyyy) pada AppDatePicker.
 *
 * Tanpa DOM dan tanpa konversi zona waktu: tanggal dibaca sebagai komponen
 * lokal (hari/bulan/tahun) apa adanya, lalu dipetakan ke string ISO
 * 'YYYY-MM-DD'. Tanggal yang tidak ada di kalender (mis. 31/02) ditolak.
 */

export type ParseTypedDateResult =
  | { status: 'valid'; iso: string }
  | { status: 'partial' }
  | { status: 'invalid' };

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return DAYS_IN_MONTH[month - 1] ?? 0;
}

export function isRealDate(day: number, month: number, year: number): boolean {
  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)) return false;
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

/** True bila `iso` berbentuk 'YYYY-MM-DD' dan tanggalnya benar-benar ada. */
export function isValidIsoDate(iso: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return false;
  return isRealDate(Number(match[3]), Number(match[2]), Number(match[1]));
}

/** 'YYYY-MM-DD' -> 'DD/MM/YYYY' ('' bila kosong/rusak). Tanpa zona waktu. */
export function formatDisplayDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return '';
  if (!isRealDate(Number(match[3]), Number(match[2]), Number(match[1]))) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Parses typed date text.
 *
 * Accepted valid forms: `12122026`, `12-12-2026`, `12/12/2026`
 * (pemecah `/`, `-`, `.`, atau spasi; hari/bulan boleh 1–2 digit pada bentuk
 * berpemisah). Status:
 * - `valid`   — tepat 8 digit dan membentuk tanggal nyata -> `iso`.
 * - `partial` — masih bisa dilengkapi menjadi tanggal (termasuk kosong).
 * - `invalid` — tidak mungkin menjadi tanggal apa pun (huruf, >8 digit,
 *   bulan 13, hari 00, 31/02, dsb.).
 */
export function parseTypedDate(text: string): ParseTypedDateResult {
  const raw = text.trim();
  if (raw === '') return { status: 'partial' };

  // Bentuk lengkap berpemisah: dd/mm/yyyy (hari/bulan 1–2 digit).
  const separated = /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})$/.exec(raw);
  if (separated) {
    const day = Number(separated[1]);
    const month = Number(separated[2]);
    const year = Number(separated[3]);
    if (!isRealDate(day, month, year)) return { status: 'invalid' };
    const dd = String(day).padStart(2, '0');
    const mm = String(month).padStart(2, '0');
    return { status: 'valid', iso: `${separated[3]}-${mm}-${dd}` };
  }

  // Selain itu hanya digit dan pemisah yang boleh muncul.
  if (!/^[\d/.\- ]+$/.test(raw)) return { status: 'invalid' };

  const digits = raw.replace(/\D/g, '');
  if (digits.length > 8) return { status: 'invalid' };

  // Periksa awalan yang sudah mustahil agar error muncul sedini mungkin:
  // hari 00, bulan 00/13, dan kombinasi mustahil seperti 31/02.
  if (digits.length >= 2 && digits.slice(0, 2) === '00') return { status: 'invalid' };
  if (digits.length >= 4) {
    const day = Number(digits.slice(0, 2));
    const month = Number(digits.slice(2, 4));
    if (month < 1 || month > 12) return { status: 'invalid' };
    // Tahun belum lengkap: pakai tahun kabisat agar 29/02 tetap "partial".
    if (digits.length < 8 && day > daysInMonth(2024, month)) return { status: 'invalid' };
    if (digits.length === 8) {
      const year = Number(digits.slice(4, 8));
      if (!isRealDate(day, month, year)) return { status: 'invalid' };
      return { status: 'valid', iso: `${digits.slice(4, 8)}-${digits.slice(2, 4)}-${digits.slice(0, 2)}` };
    }
  }
  return { status: 'partial' };
}

/** Nama bulan pendek Indonesia mengikuti urutan Jan..Des (indeks 0–11). */
export const MONTH_LABELS_SHORT_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
] as const;

/** Nama bulan panjang Indonesia mengikuti urutan Januari..Desember. */
export const MONTH_LABELS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
] as const;

export const WEEKDAY_LABELS_SHORT_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const;
