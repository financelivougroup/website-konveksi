/**
 * Hitungan tabel "GELAR KAIN" pada sheet Prepare.
 *
 * Semua fungsi murni (tanpa IO) supaya bisa diuji langsung. Nilai input berupa
 * angka; nilai yang belum diisi diwakili `null`, bukan 0 — 0 akan terbaca
 * sebagai "sudah diukur" padahal barisnya masih kosong.
 */

/** Bulatkan ke 2 desimal tanpa jebakan floating point (sama dengan output marker). */
const roundTo2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** Bulatkan ke 6 desimal, sama dengan kolom metresPerPiece dari server. */
const roundTo6 = (value: number) => Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;

/** String input → angka; kosong / bukan angka menjadi null. */
export function gelarNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export interface GelarMember {
  orderId: string;
  product: string | null;
  pcsPerGelar: number;
}

export interface GelarSharedDraft {
  orderId: string;
  pcsPerGelar: string;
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
  notes: string;
  /** Marker id milik server; null untuk baris yang belum tersimpan. */
  markerId: string | null;
  /** true = baris milik order ini (editable & dikirim saat save). */
  isOwner: boolean;
  ownerOrderId: string | null;
  /** Pcs per gelar order ini (untuk baris owner yang di-share). */
  pcsPerGelar: string;
  totalPcsPerGelar: number | null;
  metresPerPiece: number | null;
  members: GelarMember[];
  sharedWith: GelarSharedDraft[];
}

/** Baris baru untuk satu warna rencana; semua isian masih kosong. */
export const blankGelarRow = (color: string): GelarDraftRow => ({
  color,
  workCode: '',
  panjangPerGelar: '',
  jumlahGelar: '',
  notes: '',
  markerId: null,
  isOwner: true,
  ownerOrderId: null,
  pcsPerGelar: '',
  totalPcsPerGelar: null,
  metresPerPiece: null,
  members: [],
  sharedWith: [],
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

export interface GelarShareNumbers {
  readonly pcsPerGelar: number | null;
  readonly sharedWith: readonly { readonly pcsPerGelar: number | null }[];
}

/**
 * Total pcs per gelar satu marker = pcs order ini + pcs semua order bersama.
 * Semua nilai harus > 0; kalau ada yang kosong hasilnya `null` (belum lengkap).
 */
export function gelarTotalPcsPerGelar(row: GelarShareNumbers): number | null {
  const own = row.pcsPerGelar;
  if (typeof own !== 'number' || !Number.isFinite(own) || own <= 0) return null;
  let total = own;
  for (const share of row.sharedWith) {
    const value = share.pcsPerGelar;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
    total += value;
  }
  return total;
}

/** m/pcs satu baris = panjang 1 gelar ÷ total pcs/gelar marker. */
export function gelarRowMetresPerPiece(
  panjangPerGelar: number | null | undefined,
  totalPcsPerGelar: number | null | undefined,
): number | null {
  if (typeof panjangPerGelar !== 'number' || !Number.isFinite(panjangPerGelar) || panjangPerGelar <= 0) return null;
  if (typeof totalPcsPerGelar !== 'number' || !Number.isFinite(totalPcsPerGelar) || totalPcsPerGelar <= 0) return null;
  return roundTo6(panjangPerGelar / totalPcsPerGelar);
}

/** Total pcs/gelar dari draft input (teks) untuk baris ini. */
export function gelarDraftTotalPcsPerGelar(
  row: Pick<GelarDraftRow, 'pcsPerGelar' | 'sharedWith'>,
): number | null {
  return gelarTotalPcsPerGelar({
    pcsPerGelar: gelarNumber(row.pcsPerGelar),
    sharedWith: row.sharedWith.map(share => ({ pcsPerGelar: gelarNumber(share.pcsPerGelar) })),
  });
}

/** Total pcs/gelar + m/pcs draft satu baris (dipakai sebelum disimpan). */
export function gelarDraftMetrics(
  row: Pick<GelarDraftRow, 'panjangPerGelar' | 'pcsPerGelar' | 'sharedWith'>,
): { totalPcsPerGelar: number | null; metresPerPiece: number | null } {
  const totalPcsPerGelar = gelarDraftTotalPcsPerGelar(row);
  return {
    totalPcsPerGelar,
    metresPerPiece: gelarRowMetresPerPiece(gelarNumber(row.panjangPerGelar), totalPcsPerGelar),
  };
}
