// ===== Invoice per Kode Produksi Konveksi =====
// Helper murni: tidak fetch, tidak mengimpor Supabase, tidak menulis data —
// sama seperti src/lib/logDashboard.ts, supaya aturan invoicing bisa diuji
// tanpa database.
//
// Satu invoice menagih satu **Kode Produksi Konveksi** penuh, dihitung dari
// catatan tahap: qty POS tidak pernah terisi untuk order baru, dan prod_status
// bisa tertinggal dari catatannya. Trigger `production_invoice_guard` memeriksa
// aturan dan angka yang sama saat INSERT, jadi ubah keduanya bersamaan.

/** Sisa jahit terbanyak yang masih boleh ditagih lewat Generate Invoice. */
export const INVOICE_MAX_REMAINING_SEWING = 30;

/** Batch sampai jumlah ini harus selesai dijahit semua, supaya tidak tertagih sebelum dijahit. */
export const INVOICE_SMALL_BATCH_MAX_PCS = 60;

/** Satu variasi order beserta total catatan tahap Work Order-nya. */
export interface ProductionCodeVariation {
  /** null = Work Order tidak tertaut ke variasi mana pun di order ini. */
  variationId: string | null;
  /** null = variasi belum punya Work Order. */
  workOrderId: string | null;
  cutting: number;
  sewing: number;
  finishing: number;
}

export interface GroupInvoiceReadiness {
  ready: boolean;
  /** Total cutting seluruh variasi: pcs yang ditagih, termasuk yang belum dijahit. */
  totalPcs: number;
  /** Total cutting dikurangi total selesai jahit. */
  remainingPcs: number;
  variationCount: number;
  /** Syarat pertama yang belum terpenuhi. */
  blockedBy: 'links' | 'cutting' | 'stages' | 'small-batch' | 'remaining' | null;
}

/** Catatan kosong atau tak valid dihitung 0 supaya penjumlahan tidak NaN. */
const pcs = (value: number): number => (Number.isFinite(value) ? value : 0);

/**
 * Apakah satu Kode Produksi Konveksi sudah layak diinvoice, dan berapa pcs-nya.
 *
 * Sisa jahit dijumlah se-Kode Produksi, tetapi urutan tahap diperiksa **per
 * variasi**: kelebihan satu variasi tidak boleh menutupi kekurangan variasi
 * lain. Finishing bukan syarat, hanya tidak boleh melebihi selesai jahit.
 *
 * `allowRemaining` hanya untuk tombol Generate Invoice. Tanpa itu sisanya harus 0.
 */
export function checkGroupInvoiceReadiness(
  variations: readonly ProductionCodeVariation[],
  { allowRemaining = false }: { allowRemaining?: boolean } = {},
): GroupInvoiceReadiness {
  const totalPcs = variations.reduce((total, row) => total + pcs(row.cutting), 0);
  const remainingPcs = totalPcs - variations.reduce((total, row) => total + pcs(row.sewing), 0);
  const variationIds = new Set(variations.map((row) => row.variationId));

  let blockedBy: GroupInvoiceReadiness['blockedBy'] = null;
  if (variationIds.has(null) || variationIds.size !== variations.length) {
    blockedBy = 'links';
  } else if (variations.length === 0 || variations.some((row) => !row.workOrderId || pcs(row.cutting) <= 0)) {
    blockedBy = 'cutting';
  } else if (variations.some((row) => pcs(row.sewing) > pcs(row.cutting) || pcs(row.finishing) > pcs(row.sewing))) {
    blockedBy = 'stages';
  } else if (remainingPcs > 0 && totalPcs <= INVOICE_SMALL_BATCH_MAX_PCS) {
    blockedBy = 'small-batch';
  } else if (remainingPcs > (allowRemaining ? INVOICE_MAX_REMAINING_SEWING : 0)) {
    blockedBy = 'remaining';
  }

  return { ready: blockedBy === null, totalPcs, remainingPcs, variationCount: variations.length, blockedBy };
}

/** Kenapa invoice satu kode produksi belum bisa dibuat, untuk notifikasi Generate Invoice. */
export function invoiceBlockedReason({ blockedBy, remainingPcs }: GroupInvoiceReadiness): string | null {
  switch (blockedBy) {
    case 'links': return 'Work Order tidak cocok dengan variasi order.';
    case 'cutting': return 'belum semua variasi dicutting.';
    case 'stages': return 'jumlah jahit atau finishing melebihi tahap sebelumnya.';
    case 'small-batch': return `batch ${INVOICE_SMALL_BATCH_MAX_PCS} pcs ke bawah harus selesai dijahit semua.`;
    case 'remaining': return `sisa jahit ${remainingPcs} pcs, maksimal ${INVOICE_MAX_REMAINING_SEWING}.`;
    default: return null;
  }
}

/**
 * Jenis tagihan untuk satu kode produksi, dihitung dari **total pcs seluruh
 * variasi** — bukan per variasi.
 *
 * Sebelumnya perhitungan memakai qty satu work order, sehingga kode produksi
 * 400 pcs yang variasi pertamanya hanya 10 pcs bisa salah diklasifikasi
 * sebagai Sample Production.
 */
export function deriveBillingTypeForGroup(
  totalPcs: number,
  sampleThreshold: number,
): 'sample_production' | 'mass_production' {
  return totalPcs <= sampleThreshold ? 'sample_production' : 'mass_production';
}
