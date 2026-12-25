import { z } from 'zod';

/**
 * Satu baris tabel Produk = satu varian Pancake.
 *
 * Modul ini sengaja bebas dari Supabase supaya aturan tampilan (angka apa
 * adanya, null → "—", warna & size dari fields terpisah, badge status) bisa
 * diuji langsung tanpa database dan tanpa browser.
 *
 * Color dan size TIDAK pernah dirangkai menjadi satu kolom: keduanya punya
 * kolom sendiri, diambil dari `fields` varian berdasarkan nama field
 * (Colour/Color/Warna dan Size/Ukuran). Header kolomnya "Color".
 *
 * Kolom angka disimpan sebagai `number | null`. `null` berarti "sumber tidak
 * mengisi kolom ini" dan HARUS tampil "—", bukan 0 — 0 adalah nilai nyata yang
 * bisa saja berarti stok habis.
 */

const nullableNumber = z.number().nullable();

export const pancakeVariantSchema = z.strictObject({
  id: z.string().min(1),
  productId: z.string().min(1).nullable(),
  productName: z.string().min(1),
  colour: z.string().min(1).nullable(),
  size: z.string().min(1).nullable(),
  stock: nullableNumber,
  sellable: nullableNumber,
  totalReceived: nullableNumber,
  brand: z.string().min(1).nullable(),
  source: z.string().min(1).nullable(),
  status: z.string().min(1).nullable(),
});

export type PancakeVariant = z.infer<typeof pancakeVariantSchema>;

/**
 * Header tabel Produk, urut kiri→kanan. UI merender daftar ini apa adanya,
 * jadi tes cukup memeriksa satu sumber kebenaran.
 */
export const PANCAKE_VARIANT_COLUMNS = [
  'Nama Produk',
  'Variant ID',
  'Color',
  'Size',
  'Stock',
  'Sellable',
  'Total received',
  'Brand',
  'Source',
  'Status Product',
] as const;

export type PancakeVariantColumn = (typeof PANCAKE_VARIANT_COLUMNS)[number];

/** Kolom angka berurutan sesuai tabel; dipakai UI dan tes bersama. */
export const PANCAKE_VARIANT_MEASURES = [
  'stock',
  'sellable',
  'totalReceived',
] as const satisfies readonly (keyof PancakeVariant)[];

export type PancakeVariantMeasure = (typeof PANCAKE_VARIANT_MEASURES)[number];

/** Nama field varian yang dianggap "warna" — sumber memakai ejaan berbeda. */
export const COLOUR_FIELD_NAMES = ['colour', 'color', 'warna'] as const;
/** Nama field varian yang dianggap "size". */
export const SIZE_FIELD_NAMES = ['size', 'ukuran'] as const;

type Row = Record<string, unknown>;

export function variantText(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/**
 * Numeric PostgREST datang sebagai string ("5.0000"); kosong/null tetap null.
 * Nilai yang tidak bisa dibaca tidak pernah ditebak menjadi 0.
 */
export function variantNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/** Angka tampil apa adanya (tanpa pemisah ribuan); null → "—". */
export function formatVariantNumber(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('id-ID');
}

/** Teks kolom (warna/size/brand) tampil apa adanya; null → "—". */
export function formatVariantText(value: string | null): string {
  return value === null ? '—' : value;
}

/**
 * Ambil satu nilai dari `fields` varian berdasarkan nama field.
 *
 * `fields` berbentuk `[{ name: 'Colour', value: 'Two Tone Grey' }, …]` seperti
 * dikirim Pancake. Nama dicocokkan tanpa peduli huruf besar/kecil dan spasi,
 * sehingga `Colour`, `Color`, dan `Warna` sama-sama mengisi kolom Warna.
 * Field tanpa nilai dilewati; tidak ada yang cocok → null (UI menampilkan "—").
 */
export function variationFieldValue(value: unknown, names: readonly string[]): string | null {
  const wanted = new Set(names.map(name => name.trim().toLowerCase()));
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (entry === null || typeof entry !== 'object') continue;
      const row = entry as Row;
      const name = variantText(row.name ?? row.label ?? row.key ?? row.field_name);
      const fieldValue = variantText(row.value ?? row.text);
      if (name !== null && fieldValue !== null && wanted.has(name.toLowerCase())) return fieldValue;
    }
    return null;
  }
  // Sebagian sumber mengirim objek peta { Colour: 'Olive', Size: 'M' }.
  if (value !== null && typeof value === 'object') {
    for (const [key, raw] of Object.entries(value as Row)) {
      if (!wanted.has(key.trim().toLowerCase())) continue;
      const fieldValue = variantText(raw);
      if (fieldValue !== null) return fieldValue;
    }
  }
  return null;
}

/**
 * Status produk hanya dua keadaan yang dikenal: Published/Draft. Nilai lain
 * ditampilkan apa adanya (kapitalisasi dirapikan), null → "—". Badge-nya
 * netral — tidak ada warna yang mengklaim arti yang tidak diketahui.
 */
export function productStatusLabel(value: string | null): string | null {
  if (value === null) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'published' || normalized === 'publish' || normalized === 'active' || normalized === 'aktif') return 'Published';
  if (normalized === 'draft' || normalized === 'unpublished' || normalized === 'inactive' || normalized === 'nonaktif') return 'Draft';
  return value.trim();
}

/** Abjad A–Z; nilai kosong selalu di belakang supaya urutan stabil dan terbaca. */
function compareTextNullsLast(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a.localeCompare(b, 'id');
}

function pick(row: Row, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = row[key];
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return null;
}

/**
 * Gabungkan baris `pancake_variations` dengan `pancake_products` (dua query
 * lalu map) menjadi baris tabel. Urutan: **tanggal varian terbaru dulu**
 * (`pancake_inserted_at`, cadangan tanggal produk), lalu nama, color, dan size
 * A–Z supaya urutan halaman stabil. Nama produk TIDAK dipakai sendirian untuk
 * mengurutkan.
 */
export function normalizeVariants(
  variationRows: Row[],
  productRows: Row[],
  limit: number,
): PancakeVariant[] {
  const productsById = new Map<string, Row>();
  for (const row of productRows) {
    const id = variantText(pick(row, 'id'));
    if (id !== null) productsById.set(id, row);
  }

  const entries = variationRows.map((row, index) => {
    const productId = variantText(pick(row, 'product_id', 'pancake_product_id', 'pancake_products_id'));
    const product = productId !== null ? productsById.get(productId) ?? null : null;
    const name = variantText(pick(row, 'product_name', 'product', 'name'))
      ?? (product !== null ? variantText(pick(product, 'name', 'product_name')) : null)
      ?? `Varian #${index + 1}`;
    const fields = pick(row, 'fields', 'variation_fields');
    const variant: PancakeVariant = {
      // ID yang tampil = display_id varian (mis. `CSC-TOP-12-LWE-L/XL`), lalu
      // barcode; UUID varian hanya dipakai bila keduanya kosong. UUID mentah
      // tidak pernah jadi pilihan pertama di kolom ID.
      id: variantText(pick(row, 'display_id', 'barcode'))
        ?? variantText(pick(row, 'id'))
        ?? `variant-${index + 1}`,
      productId,
      productName: name,
      colour: variationFieldValue(fields, COLOUR_FIELD_NAMES),
      size: variationFieldValue(fields, SIZE_FIELD_NAMES),
      // `stock` adalah kolom baru; `remain_quantity` kolom lama tetap dibaca
      // supaya tabel tidak kosong sebelum migrasi kolom mendarat.
      stock: variantNumber(pick(row, 'stock', 'remain_quantity')),
      sellable: variantNumber(pick(row, 'sellable')),
      totalReceived: variantNumber(pick(row, 'total_received')),
      brand: product !== null ? variantText(pick(product, 'brand_name', 'brand')) : null,
      source: product !== null ? variantText(pick(product, 'source')) : null,
      status: product !== null ? variantText(pick(product, 'status_product', 'status')) : null,
    };
    // Tanggal urut: tanggal varian sendiri (yang juga dipakai server untuk
    // paginasi), lalu tanggal produk sebagai cadangan.
    const createdAt = variantText(pick(row, 'pancake_inserted_at', 'inserted_at'))
      ?? (product !== null
        ? variantText(pick(product, 'pancake_inserted_at', 'inserted_at', 'created_at'))
        : null);
    return { variant, createdAt };
  });

  entries.sort((a, b) => {
    // Tanggal dibuat produk menurun; produk tanpa tanggal diletakkan paling
    // akhir, bukan dianggap "baru".
    if (a.createdAt !== b.createdAt) {
      if (a.createdAt === null) return 1;
      if (b.createdAt === null) return -1;
      const byDate = b.createdAt.localeCompare(a.createdAt);
      if (byDate !== 0) return byDate;
    }
    const byName = a.variant.productName.localeCompare(b.variant.productName, 'id');
    if (byName !== 0) return byName;
    const byColour = compareTextNullsLast(a.variant.colour, b.variant.colour);
    if (byColour !== 0) return byColour;
    return compareTextNullsLast(a.variant.size, b.variant.size);
  });

  return entries.slice(0, Math.max(0, limit)).map(entry => entry.variant);
}

/** Baris yang cocok dengan kata kunci pencarian (nama, ID, warna, size, brand, source, status). */
export function matchesVariantQuery(variant: PancakeVariant, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  const haystack = [
    variant.productName,
    variant.id,
    variant.colour,
    variant.size,
    variant.brand,
    variant.source,
    productStatusLabel(variant.status),
  ];
  return haystack.some(value => value !== null && value.toLowerCase().includes(needle));
}

/**
 * PostgREST menolak `select` yang menyebut kolom belum ada (SQLSTATE 42703).
 * Hanya galat itu yang boleh memicu pembacaan ulang tanpa kolom baru; galat
 * lain (izin, koneksi) tetap diteruskan apa adanya.
 */
export function isMissingColumnError(message: string): boolean {
  return /42703|column .*does not exist|column .*schema cache/i.test(message);
}
