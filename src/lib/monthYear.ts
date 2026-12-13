const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

// Nama bulan (huruf kecil) -> nomor bulan 1-12, Inggris + Indonesia.
const MONTH_NUMBER_BY_NAME: Readonly<Record<string, number>> = {
  januari: 1, january: 1, jan: 1,
  februari: 2, february: 2, feb: 2,
  maret: 3, march: 3, mar: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, june: 6, jun: 6,
  juli: 7, july: 7, jul: 7,
  agustus: 8, august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, october: 10, oct: 10, okt: 10,
  november: 11, nov: 11,
  desember: 12, december: 12, dec: 12, des: 12,
};

function padMonth(month: number): string {
  return String(month).padStart(2, '0');
}

/**
 * Normalisasi semua format bulan yang mungkin muncul menjadi kunci kanonik
 * 'YYYY-MM' (`'2026-11'`).
 *
 * Diterima: '2026-11', '2026-11-30', timestamp '2026-11-30T…' (prefix
 * YYYY-MM), '2026/11', '2026/11/30', teks bulan Inggris ('November 2026'),
 * teks bulan Indonesia ('November 2026', 'Mei 2026'), nama bulan singkatan,
 * bentuk berhari ('30 November 2026', 'November 30, 2026'), bentuk terbalik
 * ('2026 November'), spasi berlebih dan kapitalisasi apa pun, serta `Date`
 * yang valid. Nilai yang tak dikenal / tak berbentuk bulan (termasuk
 * '2026', '09-2026', bulan 00/13, null, bukan string) menghasilkan '' —
 * supaya pemanggil bisa membedakan "tidak terbaca" dari bulan yang salah.
 *
 * Latar belakang: kolom `target_jahit.bulanTahun` dan `invoices.month_year`
 * di DB berisi teks Inggris ('April 2026'..'November 2026'), bukan
 * 'YYYY-MM', jadi perbandingan string mentah (termasuk localeCompare)
 * salah urut secara kronologis dan tidak pernah cocok dengan kunci gaji /
 * tanggal laporan yang berformat 'YYYY-MM'.
 */
export function monthKey(value: unknown): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : `${value.getFullYear()}-${padMonth(value.getMonth() + 1)}`;
  }
  if (typeof value !== 'string') return '';
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) return '';

  // Numerik YYYY-MM / YYYY/MM, opsional hari dan/trailing timestamp.
  const numeric = text.match(/^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?(?:[T ].*)?$/);
  if (numeric) {
    const month = Number(numeric[2]);
    return month >= 1 && month <= 12 ? `${numeric[1]}-${padMonth(month)}` : '';
  }

  const lower = text.toLowerCase();

  // '30 November 2026'
  const dayFirst = lower.match(/^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/);
  if (dayFirst) {
    const month = MONTH_NUMBER_BY_NAME[dayFirst[2]];
    const day = Number(dayFirst[1]);
    return month && day >= 1 && day <= 31 ? `${dayFirst[3]}-${padMonth(month)}` : '';
  }

  // 'November 2026', 'November 30, 2026', 'November 30 2026'
  const monthFirst = lower.match(/^([a-z]+)(?:\s+(\d{1,2}),?)?\s+(\d{4})$/);
  if (monthFirst) {
    const month = MONTH_NUMBER_BY_NAME[monthFirst[1]];
    if (!month) return '';
    if (monthFirst[2] !== undefined) {
      const day = Number(monthFirst[2]);
      if (day < 1 || day > 31) return '';
    }
    return `${monthFirst[3]}-${padMonth(month)}`;
  }

  // '2026 November'
  const yearFirst = lower.match(/^(\d{4})\s+([a-z]+)$/);
  if (yearFirst) {
    const month = MONTH_NUMBER_BY_NAME[yearFirst[2]];
    return month ? `${yearFirst[1]}-${padMonth(month)}` : '';
  }

  return '';
}

export function formatMonthYear(dateStr: string): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return '';
  const month = MONTHS_ID[d.getMonth()];
  return `${month} ${d.getFullYear()}`;
}

// 'YYYY-MM' (format input type="month" / kolom bulan_target) → 'September 2026'.
// Juga menerima teks bulan Inggris/Indonesia ('November 2026', 'May 2026')
// dan format bulan lain yang dikenali `monthKey`; hasilnya selalu label
// Indonesia kanonik, bukan input mentah. Nilai tak dikenal menghasilkan ''.
export function formatMonthYearFromYm(ym: string): string {
  if (!ym) return '';
  const key = monthKey(ym);
  if (!key) return '';
  const m = key.match(/^(\d{4})-(\d{2})$/);
  if (!m) return '';
  const month = MONTHS_ID[Number(m[2]) - 1];
  return month ? `${month} ${m[1]}` : '';
}
