import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import {
  isMissingColumnError,
  normalizeVariants,
  pancakeVariantSchema,
  type PancakeVariant,
} from '@/lib/pancakeVariants';
import {
  normalizeStockInItems,
  pancakeStockInRowSchema,
  type PancakeStockInRow,
} from '@/lib/pancakeStockIn';

/**
 * Baca-saja data Pancake POS yang disalin skrip sinkronisasi ke Supabase.
 *
 * Halaman TIDAK memanggil API Pancake dan TIDAK menulis apa pun. Tabel salinan
 * diisi `scripts/pancake-sync.mjs`; grant anon hanya SELECT.
 *
 * Kontrak kolom mengikuti tabel yang benar-benar ada (diperiksa 2026-12-09):
 * - `pancake_purchases`   : id, type_of_transaction, supplier_name,
 *                           warehouse_name, total_quantity, pancake_inserted_at
 * - `pancake_stock_items` : id, purchase_id, product_name, variation_id,
 *                           quantity, remain_quantity, variation_fields, plus
 *                           brand_name, product_note, product_id, colour, size,
 *                           sellable, purchase_total_quantity, date_request
 * - `pancake_products`    : id, name, custom_id, display_id, categories (jsonb),
 *                           pancake_inserted_at, brand_name (hasil resolve
 *                           brand_id), source, status_product
 * - `pancake_variations`  : id, product_id, product_name, fields (jsonb),
 *                           stock, sellable, total_received
 *                           (warna & size dibaca dari `fields`, bukan kolom)
 * - `pancake_sync_state`  : singleton id=1, last_success_at, last_error, ...
 *
 * Kedua tabel dipaginasi di server: `range(from, to)` + `count: 'exact'`,
 * jadi halaman tidak pernah menarik 26 ribu baris. Tab Stock In = satu baris
 * per item penerimaan; 50 baris terbaru menurut `date_request` (kosong
 * diletakkan di akhir), lalu `pancake_inserted_at`. Tab Produk dipaginasi per
 * BARIS VARIAN (urutan `pancake_variations.pancake_inserted_at` menurun), jadi
 * satu halaman selalu berisi 50 varian — produk dengan banyak varian boleh
 * muncul di beberapa halaman — dan totalnya jumlah varian, bukan produk.
 *
 * Alias tetap ditoleransi supaya perubahan nama kolom di sisi sync tidak
 * langsung memerahkan halaman. Yang TIDAK dilakukan: menebak nilai. Kolom yang
 * tidak ada dibaca lewat daftar kolom lama (SQLSTATE 42703) dan UI
 * menampilkannya sebagai "—", dengan banner yang mengatakan kenapa.
 *
 * Kolom `raw` (jsonb besar) tidak pernah diambil.
 */

const TABLE_PURCHASES = 'pancake_purchases';
const TABLE_STOCK_ITEMS = 'pancake_stock_items';
const TABLE_PRODUCTS = 'pancake_products';
const TABLE_VARIATIONS = 'pancake_variations';
const TABLE_SYNC_STATE = 'pancake_sync_state';

/** Pilihan baris per halaman yang ditawarkan UI. */
export const PANCAKE_PAGE_SIZES = [50, 100] as const;
export const PANCAKE_DEFAULT_PAGE_SIZE = 50;
/** `in.(...)` dipecah agar URL PostgREST tidak melebihi batas gateway. */
const IN_CHUNK = 50;

const PURCHASE_COLUMNS = 'id,supplier_name,pancake_inserted_at,type_of_transaction,warehouse_name';
const STOCK_IN_COLUMNS = 'id,purchase_id,product_id,variation_id,product_name,brand_name,product_note,colour,size,sellable,purchase_total_quantity,quantity,remain_quantity,variation_fields,date_request,pancake_inserted_at';
const PRODUCT_COLUMNS = 'id,name,custom_id,display_id,categories,brand_name,source,status_product,pancake_inserted_at';
const VARIATION_COLUMNS = 'id,product_id,product_name,display_id,barcode,fields,deleted_at,stock,sellable,total_received,remain_quantity';
/** ID manusia untuk kolom Variant ID di tab Stock In. */
const STOCK_IN_VARIATION_COLUMNS = 'id,display_id,barcode';
/** Dipakai hanya bila kolom baru belum termigrasi — halaman tetap terbaca. */
const LEGACY_STOCK_IN_COLUMNS = 'id,purchase_id,variation_id,product_name,quantity,remain_quantity,variation_fields,pancake_inserted_at';
const LEGACY_PRODUCT_COLUMNS = 'id,name,pancake_inserted_at';
const LEGACY_VARIATION_COLUMNS = 'id,product_id,product_name,fields,deleted_at,remain_quantity';
const SYNC_COLUMNS = 'id,last_success_at,last_error,updated_at,last_started_at,items_synced,products_synced,variations_synced,purchases_synced,stock_items_synced';

export const pancakeSyncResourceSchema = z.strictObject({
  resource: z.string().min(1),
  lastSyncedAt: z.string().min(1).nullable(),
  status: z.enum(['ok', 'error', 'unknown']),
  error: z.string().min(1).nullable(),
});

export const pancakeSyncStateSchema = z.strictObject({
  lastSyncedAt: z.string().min(1).nullable(),
  status: z.enum(['ok', 'error', 'unknown']),
  error: z.string().min(1).nullable(),
  resources: z.array(pancakeSyncResourceSchema),
});

/** Satu baris tabel Stock In = satu item penerimaan (schema tinggal di lib agar bisa diuji). */
export type { PancakeStockInRow };
/** Satu baris tabel Produk = satu varian (schema tinggal di lib agar bisa diuji). */
export type { PancakeVariant };
export type PancakeSyncResource = z.infer<typeof pancakeSyncResourceSchema>;
export type PancakeSyncState = z.infer<typeof pancakeSyncStateSchema>;

export type PancakeSource = 'purchases' | 'products' | 'sync';

export interface PancakeSourceError {
  source: PancakeSource;
  message: string;
}

export interface PancakePageQuery {
  page: number;
  pageSize: number;
}

/** Permintaan satu putaran muat; tiap tab punya halaman sendiri. */
export interface PancakeOverviewQuery {
  stockIn?: PancakePageQuery;
  products?: PancakePageQuery;
}

/** Metadata halaman yang benar-benar dikirim ke tabel. */
export interface PancakePageInfo {
  page: number;
  pageSize: number;
  /** Jumlah baris di database (count exact), bukan jumlah di halaman. */
  total: number;
  /** Jumlah baris tabel yang tampil di halaman ini. */
  loaded: number;
}

export interface PancakeOverview {
  /** Baris tabel Stock In: satu item penerimaan per baris. */
  stockItems: PancakeStockInRow[];
  /** Baris tabel Produk: satu varian per baris, produk sudah di-join. */
  variants: PancakeVariant[];
  sync: PancakeSyncState;
  totals: { stockItems: number; products: number; variants: number };
  pages: { stockIn: PancakePageInfo; products: PancakePageInfo };
  errors: PancakeSourceError[];
  /**
   * Catatan degradasi kolom Stock In (belum termigrasi). UI menampilkannya
   * sebagai banner, bukan galat merah: datanya tetap terbaca.
   */
  stockInNote: string | null;
}

type DbRow = Record<string, unknown>;

interface ReadResult {
  rows: DbRow[];
  total: number;
}

interface ReadOrder {
  column: string;
  ascending: boolean;
  /** `nullsFirst: false` = NULLS LAST; penting agar baris tanpa tanggal di akhir. */
  nullsFirst?: boolean;
}

interface ReadOptions {
  table: string;
  columns: string;
  orders?: ReadOrder[];
  limit?: number;
  /** `range(from, to)` inklusif, dipakai untuk paginasi server. */
  range?: { from: number; to: number };
  /** Filter `col is null`, dipakai untuk membuang baris yang sudah dihapus di sumber. */
  isNull?: string;
  /** Filter `col in (...)`, dipecah otomatis per `IN_CHUNK` nilai. */
  in?: { column: string; values: string[] };
  /** Query join tidak butuh `count`; mematikannya menghemat satu hitungan penuh. */
  ignoreCount?: boolean;
}

function text(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function pick(row: DbRow, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = row[key];
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return null;
}

/** Halaman minimal 1 dan ukuran halaman minimal 1; nilai aneh tidak pernah menghasilkan range negatif. */
function normalizePage(request: PancakePageQuery | undefined): PancakePageQuery {
  const pageSize = Math.max(1, Math.trunc(request?.pageSize ?? PANCAKE_DEFAULT_PAGE_SIZE));
  const page = Math.max(1, Math.trunc(request?.page ?? 1));
  return { page, pageSize };
}

function rangeOf(page: PancakePageQuery): { from: number; to: number } {
  const from = (page.page - 1) * page.pageSize;
  return { from, to: from + page.pageSize - 1 };
}

async function readChunk(options: ReadOptions, values?: string[]): Promise<ReadResult> {
  let query = supabase
    .from(options.table)
    .select(options.columns, options.ignoreCount ? {} : { count: 'exact' });
  if (options.isNull) query = query.is(options.isNull, null);
  if (options.in && values) query = query.in(options.in.column, values);
  for (const order of options.orders ?? []) {
    query = query.order(order.column, {
      ascending: order.ascending,
      ...(order.nullsFirst === undefined ? {} : { nullsFirst: order.nullsFirst }),
    });
  }
  if (options.range) query = query.range(options.range.from, options.range.to);
  else if (options.limit) query = query.limit(options.limit);
  const { data, error, count } = await query;
  if (error) throw new Error(error.message);
  if (!Array.isArray(data)) throw new Error('Respons tabel tidak berbentuk daftar.');
  return { rows: data as unknown as DbRow[], total: typeof count === 'number' ? count : data.length };
}

async function readRows(options: ReadOptions): Promise<ReadResult> {
  if (!options.in) return readChunk(options);
  const values = options.in.values;
  if (values.length === 0) return { rows: [], total: 0 };
  const chunks: string[][] = [];
  for (let i = 0; i < values.length; i += IN_CHUNK) chunks.push(values.slice(i, i + IN_CHUNK));
  const results = await Promise.all(chunks.map(chunk => readChunk(options, chunk)));
  return {
    rows: results.flatMap(result => result.rows),
    // Filter `in` sudah membatasi ke id yang diminta, jadi count per chunk
    // dijumlahkan tanpa risiko baris ganda.
    total: results.reduce((sum, result) => sum + result.total, 0),
  };
}

function normalizeStatus(value: unknown): 'ok' | 'error' | 'unknown' {
  const status = text(value)?.toLowerCase() ?? '';
  if (['ok', 'success', 'successful', 'synced', 'done', 'selesai'].includes(status)) return 'ok';
  if (['error', 'failed', 'failure', 'gagal'].includes(status)) return 'error';
  return 'unknown';
}

function normalizeSync(rows: DbRow[]): PancakeSyncState {
  if (rows.length === 0) {
    return { lastSyncedAt: null, status: 'unknown', error: null, resources: [] };
  }

  const resources = rows.map((row): PancakeSyncResource => {
    const error = text(pick(row, 'error_message', 'last_error', 'error', 'message'));
    const explicitStatus = normalizeStatus(pick(row, 'status', 'state', 'result'));
    const lastSyncedAt = text(pick(row, 'last_success_at', 'last_synced_at', 'last_sync_at', 'synced_at', 'updated_at', 'created_at'));
    // `pancake_sync_state` adalah singleton heartbeat: tidak ada kolom status.
    // Status diturunkan dari ada/tidaknya error dan keberhasilan terakhir.
    const status = error !== null
      ? 'error'
      : explicitStatus !== 'unknown'
        ? explicitStatus
        : lastSyncedAt !== null
          ? 'ok'
          : 'unknown';
    return {
      resource: text(pick(row, 'resource', 'scope', 'entity', 'name')) ?? 'Pancake POS',
      lastSyncedAt,
      status,
      error,
    };
  });

  resources.sort((a, b) => (b.lastSyncedAt ?? '').localeCompare(a.lastSyncedAt ?? ''));
  const headline = resources[0];
  if (!headline) return { lastSyncedAt: null, status: 'unknown', error: null, resources: [] };

  const firstError = resources.find(resource => resource.error !== null)?.error ?? null;
  const anyError = resources.some(resource => resource.status === 'error');
  return {
    lastSyncedAt: headline.lastSyncedAt,
    status: anyError ? 'error' : headline.status,
    error: firstError,
    resources,
  };
}

async function readSource<T>(
  source: PancakeSource,
  read: () => Promise<T>,
  errors: PancakeSourceError[],
  fallback: T,
): Promise<T> {
  try {
    return await read();
  } catch (cause) {
    errors.push({ source, message: message(cause) });
    return fallback;
  }
}

/**
 * Satu halaman item Stock In. `date_request` menurun dengan NULLS LAST supaya
 * batas halaman stabil meski sebagian baris belum punya tanggal permintaan;
 * di dalam halaman, `normalizeStockInItems` merapikan urutan (fallback
 * `pancake_inserted_at`, lalu nama produk).
 */
async function readStockItemPage(
  request: PancakePageQuery,
  degradation: { note: string | null },
  errors: PancakeSourceError[],
): Promise<ReadResult> {
  const range = rangeOf(request);
  return readSource(
    'purchases',
    async () => {
      try {
        return await readRows({
          table: TABLE_STOCK_ITEMS,
          columns: STOCK_IN_COLUMNS,
          orders: [
            { column: 'date_request', ascending: false, nullsFirst: false },
            { column: 'pancake_inserted_at', ascending: false, nullsFirst: false },
            { column: 'product_name', ascending: true },
          ],
          range,
        });
      } catch (cause) {
        const causeMessage = message(cause);
        if (!isMissingColumnError(causeMessage)) throw cause;
        // brand/colour/size/sellable/date_request belum ada: item lama tetap
        // terbaca, kolom baru "—", dan banner menjelaskan kenapa.
        degradation.note = `Kolom brand/catatan/ID/warna/size/stok/date request belum ada di tabel salinan item (${causeMessage}). Kolom itu ditampilkan "—" sampai migrasi mendarat.`;
        return readRows({
          table: TABLE_STOCK_ITEMS,
          columns: LEGACY_STOCK_IN_COLUMNS,
          orders: [
            { column: 'pancake_inserted_at', ascending: false, nullsFirst: false },
            { column: 'product_name', ascending: true },
          ],
          range,
        });
      }
    },
    errors,
    { rows: [], total: 0 } as ReadResult,
  );
}

/**
 * Satu halaman varian terbaru — paginasi per BARIS VARIAN, bukan per produk.
 * Produk yang punya banyak varian boleh muncul di beberapa halaman, dan
 * `total` di sini adalah jumlah varian seluruh tabel (338 pada data nyata).
 * Urutan: `pancake_inserted_at` varian menurun (NULLS LAST), lalu id supaya
 * batas halaman stabil.
 */
async function readVariantPage(
  request: PancakePageQuery,
  degradation: { note: string | null },
  errors: PancakeSourceError[],
): Promise<ReadResult> {
  const range = rangeOf(request);
  return readSource(
    'products',
    async () => {
      const options = {
        table: TABLE_VARIATIONS,
        orders: [
          { column: 'pancake_inserted_at', ascending: false, nullsFirst: false },
          { column: 'id', ascending: true },
        ],
        range,
        isNull: 'deleted_at',
      };
      try {
        return await readRows({ ...options, columns: VARIATION_COLUMNS });
      } catch (cause) {
        const causeMessage = message(cause);
        if (!isMissingColumnError(causeMessage)) throw cause;
        // Kolom stok/status baru belum ada di tabel salinan. Variannya tetap
        // ditampilkan dengan "—" dan alasannya dilaporkan di banner.
        degradation.note = `Kolom stok/brand/status belum ada di tabel salinan (${causeMessage}). Kolom itu ditampilkan "—" sampai migrasi mendarat.`;
        return readRows({ ...options, columns: LEGACY_VARIATION_COLUMNS });
      }
    },
    errors,
    { rows: [], total: 0 } as ReadResult,
  );
}

/**
 * Produk untuk id yang benar-benar ada di halaman ini (dipakai brand, source,
 * status, dan nama cadangan). Dibaca sekali lewat `in.(...)`; kegagalan kolom
 * baru jatuh ke kolom lama, bukan mengosongkan baris.
 */
async function readProductsByIds(
  ids: string[],
  degradation: { note: string | null },
  errors: PancakeSourceError[],
): Promise<ReadResult> {
  if (ids.length === 0) return { rows: [], total: 0 };
  return readSource(
    'products',
    async () => {
      const options = {
        table: TABLE_PRODUCTS,
        in: { column: 'id', values: ids },
        ignoreCount: true,
      };
      try {
        return await readRows({ ...options, columns: PRODUCT_COLUMNS });
      } catch (cause) {
        const causeMessage = message(cause);
        if (!isMissingColumnError(causeMessage)) throw cause;
        degradation.note = degradation.note
          ?? `Kolom brand/status produk belum ada di tabel salinan (${causeMessage}). Kolom itu ditampilkan "—" sampai migrasi mendarat.`;
        return readRows({ ...options, columns: LEGACY_PRODUCT_COLUMNS });
      }
    },
    errors,
    { rows: [], total: 0 } as ReadResult,
  );
}

/**
 * Muat data halaman dalam satu putaran. Tidak pernah melempar: sumber yang
 * gagal dicatat di `errors` dan sumber lain tetap dipakai, supaya satu tabel
 * yang belum termigrasi tidak mengosongkan seluruh halaman.
 */
export async function loadPancakeOverview(request: PancakeOverviewQuery = {}): Promise<PancakeOverview> {
  const stockInPage = normalizePage(request.stockIn);
  const productPage = normalizePage(request.products);
  const errors: PancakeSourceError[] = [];
  /** Catatan sekali-jalan bila kolom Produk belum ada; null saat skema lengkap. */
  const degradation: { note: string | null } = { note: null };
  /** Khusus Stock In: ditampilkan sebagai banner kuning, bukan galat merah. */
  const stockInDegradation: { note: string | null } = { note: null };

  const [itemRead, variantRead, productCountRead, syncRead] = await Promise.all([
    readStockItemPage(stockInPage, stockInDegradation, errors),
    // Tab Produk dipaginasi per baris varian; `variantRead.total` = jumlah
    // varian seluruh tabel, bukan jumlah produk.
    readVariantPage(productPage, degradation, errors),
    // Jumlah produk (bukan varian) untuk ringkasan; tab Produk memakai
    // `variantRead.total` supaya label dan footer sepakat.
    readSource(
      'products',
      () => readRows({ table: TABLE_PRODUCTS, columns: 'id', limit: 1, isNull: 'deleted_at' }),
      errors,
      { rows: [], total: 0 } as ReadResult,
    ),
    readSource(
      'sync',
      () => readRows({ table: TABLE_SYNC_STATE, columns: SYNC_COLUMNS, limit: 5 }),
      errors,
      { rows: [], total: 0 } as ReadResult,
    ),
  ]);

  const purchaseIds = [...new Set(
    itemRead.rows.map(row => text(pick(row, 'purchase_id', 'pancake_purchase_id'))).filter((value): value is string => value !== null),
  )];
  const variationIds = [...new Set(
    itemRead.rows.map(row => text(pick(row, 'variation_id'))).filter((value): value is string => value !== null),
  )];
  const purchaseRead = await readSource(
    'purchases',
    () => readRows({
      table: TABLE_PURCHASES,
      columns: PURCHASE_COLUMNS,
      in: { column: 'id', values: purchaseIds },
      ignoreCount: true,
    }),
    errors,
    { rows: [], total: 0 } as ReadResult,
  );

  // Variant ID = display_id varian, jadi id varian di halaman ini di-join dulu.
  // Bila kolomnya belum ada / gagal dibaca, baris tetap tampil dengan UUID
  // sebagai jalan terakhir dan alasannya dicatat.
  let stockVariations: DbRow[] = [];
  if (variationIds.length > 0) {
    try {
      stockVariations = (await readRows({
        table: TABLE_VARIATIONS,
        columns: STOCK_IN_VARIATION_COLUMNS,
        in: { column: 'id', values: variationIds },
        ignoreCount: true,
      })).rows;
    } catch (cause) {
      const causeMessage = message(cause);
      if (!isMissingColumnError(causeMessage)) {
        stockInDegradation.note = stockInDegradation.note
          ?? `display_id varian tidak bisa dibaca (${causeMessage}); Variant ID memakai UUID.`;
      }
    }
  }

  // Produk yang dirujuk baris di halaman ini (varian untuk brand/source/status,
  // item Stock In untuk brand) diambil sekali; yang tidak ada tetap "—".
  const productIds = [...new Set([
    ...variantRead.rows.map(row => text(pick(row, 'product_id'))),
    ...itemRead.rows.map(row => text(pick(row, 'product_id'))),
  ].filter((value): value is string => value !== null))];
  const productRead = await readProductsByIds(productIds, degradation, errors);

  if (degradation.note !== null) errors.push({ source: 'products', message: degradation.note });

  let stockItems: PancakeStockInRow[] = [];
  let variants: PancakeVariant[] = [];
  try {
    stockItems = z.array(pancakeStockInRowSchema).parse(
      normalizeStockInItems({
        items: itemRead.rows,
        purchases: purchaseRead.rows,
        products: productRead.rows,
        variations: stockVariations,
      }, itemRead.rows.length),
    );
  } catch (cause) {
    errors.push({ source: 'purchases', message: `Data Stock In tidak sesuai bentuk yang diharapkan: ${message(cause)}` });
  }
  try {
    // Halaman ini sudah berisi tepat satu halaman baris varian; jangan
    // dipotong lagi (limit = jumlah baris yang diminta ke server).
    variants = z.array(pancakeVariantSchema).parse(
      normalizeVariants(variantRead.rows, productRead.rows, variantRead.rows.length),
    );
  } catch (cause) {
    errors.push({ source: 'products', message: `Data produk tidak sesuai bentuk yang diharapkan: ${message(cause)}` });
  }

  const sync = pancakeSyncStateSchema.parse(normalizeSync(syncRead.rows));
  return {
    stockItems,
    variants,
    sync,
    totals: { stockItems: itemRead.total, products: productCountRead.total, variants: variantRead.total },
    pages: {
      stockIn: { ...stockInPage, total: itemRead.total, loaded: stockItems.length },
      products: { ...productPage, total: variantRead.total, loaded: variantRead.rows.length },
    },
    errors,
    stockInNote: stockInDegradation.note,
  };
}
