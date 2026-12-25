import { z } from 'zod';

/**
 * Satu baris tabel Stock In = satu item penerimaan Pancake.
 *
 * Modul ini bebas dari Supabase supaya aturan tampilan (12 kolom, Color & Size
 * dari kolom terpisah, angka apa adanya, null → "—", urutan tanggal) bisa
 * diuji tanpa database dan tanpa browser.
 *
 * Kolom `colour` dan `size` datang dari `pancake_stock_items` sebagai kolom
 * sendiri. Nilainya TIDAK dirangkai ulang dari `variation_fields`: kolom
 * gabungan "Variation information" sengaja tidak ditampilkan lagi. Bila kolom
 * terpisah kosong (atau belum termigrasi), selnya "—" — bukan tebakan.
 *
 * ID yang tampil adalah kode manusia, bukan UUID:
 * - Product ID  = `pancake_products.custom_id` (mis. `CSC-TOP-12`).
 * - Variant ID  = `pancake_variations.display_id` (mis. `CSC-TOP-12-LWE-L/XL`),
 *                 lalu `barcode`; UUID varian hanya dipakai bila keduanya kosong.
 * - Product note = `product_note` (catatan pembelian, mis.
 *                 `PDFF_CSC-TOP-12_B-04_PRDN`), TIDAK pernah diisi nama produk.
 */

const nullableNumber = z.number().nullable();

export const pancakeStockInRowSchema = z.strictObject({
  id: z.string().min(1),
  purchaseId: z.string().min(1).nullable(),
  brand: z.string().min(1).nullable(),
  productNote: z.string().min(1).nullable(),
  productName: z.string().min(1),
  productId: z.string().min(1).nullable(),
  variationId: z.string().min(1).nullable(),
  colour: z.string().min(1).nullable(),
  size: z.string().min(1).nullable(),
  sellable: nullableNumber,
  totalQuantity: nullableNumber,
  supplier: z.string().min(1).nullable(),
  quantity: nullableNumber,
  dateRequest: z.string().min(1).nullable(),
  /** `pancake_inserted_at` item/pembelian: cadangan saat `date_request` kosong. */
  insertedAt: z.string().min(1).nullable(),
});

export type PancakeStockInRow = z.infer<typeof pancakeStockInRowSchema>;

/** Urutan header tabel Stock In; dipakai UI, tes, dan harness bersama. */
export const PANCAKE_STOCK_IN_COLUMNS = [
  'Brand',
  'Product note',
  'Products',
  'Product ID',
  'Variant ID',
  'Color',
  'Size',
  'Sellable stock',
  'Total quantity',
  'Supplier',
  'Quantity',
  'Date Request',
] as const;

type Row = Record<string, unknown>;

const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'] as const;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

function stockInText(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function stockInNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function pick(row: Row, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = row[key];
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return null;
}

/** Angka tampil apa adanya (tanpa pemisah ribuan); null → "—". */
export function formatStockInNumber(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('id-ID');
}

/**
 * `7 Des 2024` — tanggal Indonesia ringkas tanpa jam.
 *
 * Bagian tanggal diambil dari string `YYYY-MM-DD...` apa adanya supaya
 * timestamp tanpa zona (`2024-12-07T12:19:48`) tidak bergeser sehari karena
 * konversi zona waktu browser. Nilai lain dicoba lewat `Date`, dan yang tidak
 * terbaca menjadi "—".
 */
export function formatStockInDate(value: string | null): string {
  if (value === null) return '—';
  const match = ISO_DATE.exec(value.trim());
  if (match) {
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${day} ${MONTHS_ID[month - 1]} ${match[1]}`;
    }
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return `${parsed.getDate()} ${MONTHS_ID[parsed.getMonth()]} ${parsed.getFullYear()}`;
}

/** Tanggal urut: `date_request` lebih dulu, cadangan `pancake_inserted_at`. */
export function stockInDateKey(row: PancakeStockInRow): string | null {
  return row.dateRequest ?? row.insertedAt;
}

/** Sumber baris untuk satu halaman tabel Stock In. */
export interface StockInSources {
  items: Row[];
  /** Pembelian induk: supplier + tanggal. */
  purchases?: Row[];
  /** Produk ter-join: `custom_id` (Product ID), brand, nama cadangan. */
  products?: Row[];
  /** Varian ter-join: `display_id`/`barcode` untuk Variant ID. */
  variations?: Row[];
}

/**
 * Gabungkan `pancake_stock_items` dengan pembelian, produk, dan varian menjadi
 * baris tabel. Urutan: tanggal terbaru dulu (`date_request`, cadangan
 * `pancake_inserted_at`), lalu nama produk A–Z. Baris tanpa tanggal diletakkan
 * paling akhir, bukan dianggap "baru".
 */
export function normalizeStockInItems(sources: StockInSources, limit: number): PancakeStockInRow[] {
  const purchasesById = new Map<string, Row>();
  for (const row of sources.purchases ?? []) {
    const id = stockInText(pick(row, 'id'));
    if (id !== null) purchasesById.set(id, row);
  }
  const productsById = new Map<string, Row>();
  for (const row of sources.products ?? []) {
    const id = stockInText(pick(row, 'id'));
    if (id !== null) productsById.set(id, row);
  }
  const variationsById = new Map<string, Row>();
  for (const row of sources.variations ?? []) {
    const id = stockInText(pick(row, 'id'));
    if (id !== null) variationsById.set(id, row);
  }

  const entries = sources.items.map((row, index) => {
    const purchaseId = stockInText(pick(row, 'purchase_id', 'pancake_purchase_id'));
    const purchase = purchaseId !== null ? purchasesById.get(purchaseId) ?? null : null;
    const productKey = stockInText(pick(row, 'product_id'));
    const product = productKey !== null ? productsById.get(productKey) ?? null : null;
    const variationKey = stockInText(pick(row, 'variation_id'));
    const variation = variationKey !== null ? variationsById.get(variationKey) ?? null : null;
    const productName = stockInText(pick(row, 'product_name', 'name'))
      ?? (product !== null ? stockInText(pick(product, 'name')) : null)
      ?? `Item #${index + 1}`;
    const item: PancakeStockInRow = {
      id: stockInText(pick(row, 'id')) ?? `stock-item-${index + 1}`,
      purchaseId,
      brand: stockInText(pick(row, 'brand_name'))
        ?? (product !== null ? stockInText(pick(product, 'brand_name', 'brand')) : null),
      // Catatan pembelian; nama produk tidak pernah dipakai sebagai cadangan.
      productNote: stockInText(pick(row, 'product_note', 'note_purchase')),
      productName,
      // Kode produk manusia (custom_id), bukan UUID.
      productId: product !== null ? stockInText(pick(product, 'custom_id')) : null,
      // display_id varian, lalu barcode; UUID varian hanya bila keduanya kosong.
      variationId: (variation !== null
        ? stockInText(pick(variation, 'display_id', 'barcode'))
        : null) ?? variationKey,
      colour: stockInText(pick(row, 'colour', 'color')),
      size: stockInText(pick(row, 'size')),
      sellable: stockInNumber(pick(row, 'sellable')),
      totalQuantity: stockInNumber(pick(row, 'purchase_total_quantity')),
      supplier: purchase !== null ? stockInText(pick(purchase, 'supplier_name', 'supplier')) : null,
      quantity: stockInNumber(pick(row, 'quantity')),
      dateRequest: stockInText(pick(row, 'date_request')),
      insertedAt: stockInText(pick(row, 'pancake_inserted_at'))
        ?? (purchase !== null ? stockInText(pick(purchase, 'pancake_inserted_at')) : null),
    };
    return item;
  });

  entries.sort((a, b) => {
    const dateA = stockInDateKey(a);
    const dateB = stockInDateKey(b);
    if (dateA !== dateB) {
      if (dateA === null) return 1;
      if (dateB === null) return -1;
      const byDate = dateB.localeCompare(dateA);
      if (byDate !== 0) return byDate;
    }
    const byName = a.productName.localeCompare(b.productName, 'id');
    if (byName !== 0) return byName;
    return (a.variationId ?? '').localeCompare(b.variationId ?? '', 'id');
  });

  return entries.slice(0, Math.max(0, limit));
}

/** Baris yang cocok dengan kata kunci (brand, catatan, produk, ID, warna, size, supplier). */
export function matchesStockInQuery(item: PancakeStockInRow, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  const haystack = [
    item.brand,
    item.productNote,
    item.productName,
    item.productId,
    item.variationId,
    item.colour,
    item.size,
    item.supplier,
    formatStockInDate(stockInDateKey(item)),
  ];
  return haystack.some(value => value !== null && value.toLowerCase().includes(needle));
}
