/**
 * Hitungan tabel "GELAR KAIN" pada sheet Prepare.
 *
 * Semua fungsi murni (tanpa IO) supaya bisa diuji langsung. Nilai input berupa
 * angka; nilai yang belum diisi diwakili `null`, bukan 0 — 0 akan terbaca
 * sebagai "sudah diukur" padahal barisnya masih kosong.
 */

/** Bulatkan ke 2 desimal tanpa jebakan floating point (sama dengan output marker). */
const roundTo2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** String input → angka; kosong / bukan angka menjadi null. */
export function gelarNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/**
 * Satu baris tabel GELAR KAIN dalam bentuk draft (string input).
 * Angka disimpan sebagai teks supaya kolom kosong tetap kosong, bukan 0.
 */
export interface GelarDraftRow {
  color: string;
  workCode: string;
  panjangPerGelar: string;
  jumlahGelar: string;
  sisaKain: string;
  notes: string;
}

/** Baris baru untuk satu warna rencana; semua isian masih kosong. */
export const blankGelarRow = (color: string): GelarDraftRow => ({
  color, workCode: '', panjangPerGelar: '', jumlahGelar: '', sisaKain: '', notes: '',
});

export interface GelarNumbers {
  readonly panjangPerGelar: number | null;
  readonly jumlahGelar: number | null;
}

export interface GelarTotals {
  /** Total lembar (jumlah gelar) seluruh baris yang valid. */
  readonly lembar: number;
  /** Total meter (panjang × jumlah) seluruh baris yang valid. */
  readonly meter: number;
}

/** Bulatkan ke 2 desimal; angka bukan bilangan positif dianggap belum diisi. */
export function gelarRowTotal(row: GelarNumbers): number | null {
  const panjang = row.panjangPerGelar;
  const jumlah = row.jumlahGelar;
  if (typeof panjang !== 'number' || !Number.isFinite(panjang) || panjang <= 0) return null;
  if (typeof jumlah !== 'number' || !Number.isFinite(jumlah) || jumlah <= 0) return null;
  return roundTo2(panjang * jumlah);
}

/**
 * Footer tabel: hanya baris lengkap yang dijumlahkan.
 * Baris setengah terisi tidak boleh menambah total seolah sudah digelar.
 */
export function gelarTotals(rows: readonly GelarNumbers[]): GelarTotals {
  let lembar = 0;
  let meter = 0;
  for (const row of rows) {
    const total = gelarRowTotal(row);
    if (total == null) continue;
    lembar += row.jumlahGelar as number;
    meter = roundTo2(meter + total);
  }
  return { lembar, meter };
}

/**
 * Konsumsi kain per pcs diturunkan dari gelar: total panjang ÷ total pcs.
 *
 * Marker manual sudah tidak ada, jadi satu-satunya sumber angka konsumsi
 * adalah kain yang benar-benar digelar. Tanpa baris lengkap hasilnya `null`
 * supaya tabel output menampilkan ajakan mengisi gelar, bukan 0 m/pcs.
 */
export function gelarMetresPerPiece(
  rows: readonly GelarNumbers[],
  totalPcs: number | null | undefined,
): number | null {
  if (typeof totalPcs !== 'number' || !Number.isFinite(totalPcs) || totalPcs <= 0) return null;
  const totals = gelarTotals(rows);
  if (totals.lembar <= 0 || totals.meter <= 0) return null;
  return totals.meter / totalPcs;
}
