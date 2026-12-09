#!/usr/bin/env node
// Pancake POS -> local PostgreSQL mirror (products, variations, stock-in purchases).
//
// Credentials come from a file OUTSIDE the repo (default
// /home/ubuntu/.config/konveksi-lean/env, mode 600) and are never logged.
// Override the path with PANCAKE_ENV_FILE. Connection settings can be overridden
// with PGHOST/PGPORT/PGUSER/PGDATABASE/PG_PASSWORD.
//
// Usage:
//   node scripts/pancake-sync.mjs            # fetch + upsert
//   node scripts/pancake-sync.mjs --dry-run  # fetch + verify counts, no DB writes
//
// The run is a single transaction: a failed/partial fetch neither writes rows nor
// soft-deletes anything, so the mirror never ends up half-empty.

import fs from 'node:fs';
import pg from 'pg';

const API_BASE = 'https://pos.pages.fm/api/v1';
const PAGE_SIZE = 100;
// Per-collection page parallelism; three collections run at once, so the
// default keeps ~18 requests in flight against the Pancake API.
const CONCURRENCY = Math.max(1, Number(process.env.PANCAKE_CONCURRENCY || 6));
const MAX_PAGES = 5000; // safety valve against a runaway paginator
const DRY_RUN = process.argv.includes('--dry-run');
const ENV_FILE = process.env.PANCAKE_ENV_FILE || '/home/ubuntu/.config/konveksi-lean/env';
// Cutoff for mirrored purchases (stock-in history) and their products. A product
// referenced by a kept purchase stays even when it is older than the cutoff.
// Rows outside the INHOUSE scope are purged from the mirror, so a later run
// cannot bring them back.
const PANCAKE_MIN_DATE = '2024-12-01';
// Scope of the mirror. Products carry no tags in the API; the tag lives on the
// purchase, so only purchases tagged "🔵 INHOUSE" (Pancake purchase tag id) are
// mirrored and only the products/variations their line items reference are kept.
// Everything else is purged, so the date cutoff is a secondary filter, not the
// scope: a referenced product older than PANCAKE_MIN_DATE still stays.
const PURCHASE_TAG_INHOUSE = '1229000046';

const T0 = Date.now();

/* ------------------------------------------------------------------ config */

function loadEnvFile(file) {
  const out = {};
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[m[1]] = value;
  }
  return out;
}

const fileEnv = loadEnvFile(ENV_FILE);
const pick = (name) => process.env[name] || fileEnv[name];
const API_KEY = pick('PANCAKE_API_KEY');
const SHOP_ID = pick('PANCAKE_SHOP_ID');
if (!API_KEY || !SHOP_ID) {
  console.error(`pancake-sync: PANCAKE_API_KEY / PANCAKE_SHOP_ID missing in ${ENV_FILE}`);
  process.exit(78);
}

const dbConfig = {
  host: pick('PGHOST') || '127.0.0.1',
  port: Number(pick('PGPORT') || 55432),
  user: pick('PGUSER') || 'konveksi_local_admin',
  database: pick('PGDATABASE') || 'konveksi_local',
  password: pick('PG_PASSWORD'),
  application_name: 'pancake-sync',
  max: 2,
};

function redact(message) {
  let msg = String(message ?? 'unknown error');
  for (const secret of [API_KEY, encodeURIComponent(API_KEY), dbConfig.password]) {
    if (secret) msg = msg.split(secret).join('[redacted]');
  }
  return msg.slice(0, 900);
}

/* ------------------------------------------------------------------- http */

function apiUrl(endpoint, page) {
  // Never log or throw this string: it carries the api_key query parameter.
  return (
    `${API_BASE}/shops/${encodeURIComponent(SHOP_ID)}/${endpoint}` +
    `?api_key=${encodeURIComponent(API_KEY)}&page_number=${page}&page_size=${PAGE_SIZE}`
  );
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchPage(endpoint, page) {
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const res = await fetch(apiUrl(endpoint, page), {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(120_000),
      });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`${endpoint} page ${page}: HTTP ${res.status}`);
        await sleep(400 * attempt * attempt);
        continue;
      }
      if (!res.ok) throw new Error(`${endpoint} page ${page}: HTTP ${res.status}`);
      const body = await res.json();
      if (!body || body.success !== true || !Array.isArray(body.data)) {
        throw new Error(`${endpoint} page ${page}: unexpected payload`);
      }
      return body;
    } catch (err) {
      lastErr = err;
      if (attempt === 4) break;
      await sleep(400 * attempt * attempt);
    }
  }
  throw lastErr;
}

/**
 * GET /shops/{shop}/brand -> Map(brand id -> brand name). The list is small
 * (about a dozen rows) and has no total_entries, so it is paginated until a
 * short page. Fetched once per run and reused for every product.
 */
async function fetchBrands() {
  const byId = new Map();
  for (let page = 1; page <= 50; page += 1) {
    const body = await fetchPage('brand', page);
    const rows = body.data || [];
    for (const b of rows) {
      const id = str(b && b.id);
      const name = str(b && b.name);
      if (id && name) byId.set(id, name);
    }
    if (rows.length < PAGE_SIZE) break;
  }
  return byId;
}

/**
 * Fetch every page of a collection. Stops when a page comes back empty or short.
 * Returns rows de-duplicated by `id`, plus whether the fetched set matches the
 * API's reported total_entries (used to gate soft deletes).
 */
async function fetchCollection(endpoint) {
  const first = await fetchPage(endpoint, 1);
  const totalEntries = Number(first.total_entries) || 0;
  const totalPages = Math.min(Number(first.total_pages) || 1, MAX_PAGES);
  const byId = new Map();
  let pagesFetched = 0;
  let hitEnd = false;

  const add = (rows) => {
    for (const row of rows) {
      if (row && row.id !== undefined && row.id !== null) byId.set(String(row.id), row);
    }
  };
  add(first.data);
  pagesFetched += 1;

  let nextPage = 2;
  const worker = async () => {
    while (!hitEnd) {
      const page = nextPage;
      nextPage += 1;
      if (page > totalPages) return;
      const body = await fetchPage(endpoint, page);
      pagesFetched += 1;
      const rows = body.data || [];
      if (rows.length === 0) {
        hitEnd = true;
        return;
      }
      add(rows);
      if (rows.length < PAGE_SIZE) {
        hitEnd = true;
        return;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, Math.max(0, totalPages - 1)) }, worker),
  );

  const rows = [...byId.values()];
  return {
    rows,
    pagesFetched,
    totalEntries,
    complete: totalEntries === 0 ? rows.length === 0 : rows.length === totalEntries,
  };
}

/* ---------------------------------------------------------------- mapping */

const str = (v) => (v === undefined || v === null || v === '' ? null : String(v));
const num = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const int = (v) => {
  const n = num(v);
  return n === null ? null : Math.trunc(n);
};
const bool = (v) => (typeof v === 'boolean' ? v : null);
const ts = (v) => str(v);
const json = (v, fallback) => (v === undefined || v === null ? fallback : v);
// A purchase line's note is user-entered free text; surrounding whitespace is
// noise, and a blank note must be NULL rather than an empty/space string.
const noteText = (v) => {
  const s = str(v);
  if (s === null) return null;
  const trimmed = s.trim();
  return trimmed === '' ? null : trimmed;
};

// Variation dimensions are stored as separate columns, so a single-dimension
// variation leaves the other one NULL instead of collapsing into one string.
const COLOUR_FIELDS = ['colour', 'color', 'warna'];
const SIZE_FIELDS = ['size', 'ukuran'];

function fieldValue(fields, names) {
  if (!Array.isArray(fields)) return null;
  for (const f of fields) {
    if (!f || typeof f !== 'object') continue;
    const key = str(f.name ?? f.key);
    if (!key || !names.includes(key.trim().toLowerCase())) continue;
    const value = str(f.value ?? f.label);
    if (value) return value;
  }
  return null;
}

// Product identity. `brand_id` is the Pancake uuid kept verbatim; `brand_name`
// is the human-readable name resolved from GET /shops/{shop}/brand. An id that
// is not in the brand list leaves the name NULL — the uuid is never stored as a
// name. Products without a brand_id fall back to a brand/Brand attribute
// (product_attributes is an array of {name, values} groups, but an object shape
// is tolerated so a future payload change cannot throw).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function brandAttribute(p) {
  const attrs = p.product_attributes;
  if (Array.isArray(attrs)) {
    for (const a of attrs) {
      if (!a || typeof a !== 'object') continue;
      const key = str(a.name ?? a.key);
      if (!key || key.toLowerCase() !== 'brand') continue;
      const value = Array.isArray(a.values) ? a.values[0] : a.values;
      const found = str(a.value ?? value);
      if (found) return found;
    }
    return null;
  }
  if (attrs && typeof attrs === 'object') {
    return str(attrs.brand ?? attrs.Brand);
  }
  return null;
}

function brandFields(p, brandLookup) {
  const brandId = str(p.brand_id);
  let name = brandId ? brandLookup.get(brandId) ?? null : brandAttribute(p);
  // Belt and braces: a name column must never carry an id.
  if (name && UUID_RE.test(name)) name = null;
  return { brand_id: brandId, brand_name: name };
}

// purchases.tags is an array of tag ids (numbers). An object shape ({id, name})
// is tolerated so a payload change cannot silently empty the mirror.
function purchaseTagIds(purchase) {
  const tags = purchase && purchase.tags;
  if (!Array.isArray(tags)) return [];
  return tags
    .map((t) => (t && typeof t === 'object' ? t.id : t))
    .filter((v) => v !== undefined && v !== null)
    .map(String);
}

const hasInhouseTag = (purchase) => purchaseTagIds(purchase).includes(PURCHASE_TAG_INHOUSE);

// Product ids a purchase's line items point at. The embedded variation.product
// is only a partial payload (id + name are not always both present), so the
// variation's product_id is preferred.
function purchaseProductIds(purchase) {
  const ids = [];
  for (const item of Array.isArray(purchase && purchase.items) ? purchase.items : []) {
    if (!item) continue;
    const variation = item.variation && typeof item.variation === 'object' ? item.variation : {};
    const id = str(
      variation.product_id ?? (variation.product && variation.product.id) ?? item.product_id,
    );
    if (id) ids.push(id);
  }
  return ids;
}

const statusProduct = (published) =>
  published === true ? 'Published' : published === false ? 'Draft' : null;

// variations_warehouses is one entry per warehouse. The flat columns are a SUM
// over all of them; an empty/absent array means "no warehouse stock" and must
// stay NULL rather than collapse to 0 (= sold out).
// Only stock, sellable and total_received are mirrored. incoming, shipping,
// pending_shipment and returning are deliberately not derived any more: their
// source fields are not trustworthy in the POS export, so the columns were
// dropped (see 2026-12-11-pancake-variation-drop-unused-stock-columns.sql).
const WAREHOUSE_TOTALS = {
  stock: 'remain_quantity',
  sellable: 'actual_remain_quantity',
  total_received: 'total_quantity',
};

function warehouseTotals(list) {
  const out = {};
  const rows = Array.isArray(list) ? list.filter((w) => w && typeof w === 'object') : [];
  for (const [column, key] of Object.entries(WAREHOUSE_TOTALS)) {
    if (rows.length === 0) {
      out[column] = null;
      continue;
    }
    let sum = 0;
    let seen = false;
    for (const w of rows) {
      const n = num(w[key]);
      if (n === null) continue;
      sum += n;
      seen = true;
    }
    out[column] = seen ? Math.round(sum) : null;
  }
  return out;
}

const productRow = (p, brandLookup = new Map()) => ({
  id: String(p.id),
  name: str(p.name),
  custom_id: str(p.custom_id),
  display_id: int(p.display_id),
  is_published: bool(p.is_published),
  note: str(p.note ?? p.note_product),
  categories: json(p.categories, []),
  product_attributes: json(p.product_attributes, []),
  ...brandFields(p, brandLookup),
  source: 'pancake',
  status_product: statusProduct(bool(p.is_published)),
  pancake_inserted_at: ts(p.inserted_at),
  raw: p,
});

const variationRow = (v) => ({
  id: String(v.id),
  product_id: str(v.product_id ?? v.product?.id),
  product_name: str(v.product?.name),
  display_id: str(v.display_id),
  barcode: str(v.barcode),
  retail_price: num(v.retail_price),
  last_imported_price: num(v.last_imported_price),
  remain_quantity: num(v.remain_quantity),
  weight: num(v.weight),
  is_hidden: bool(v.is_hidden),
  is_composite: bool(v.is_composite),
  fields: json(v.fields, []),
  warehouses: json(v.variations_warehouses, []),
  ...warehouseTotals(v.variations_warehouses),
  pancake_inserted_at: ts(v.inserted_at),
  pancake_updated_at: ts(v.updated_at),
  raw: v,
});

const purchaseRow = (p) => ({
  id: String(p.id),
  display_id: int(p.display_id),
  custom_id: str(p.custom_id),
  type_of_transaction: str(p.type_of_transaction),
  status: int(p.status),
  supplier_id: int(p.supplier?.id ?? p.supplier_products_id),
  supplier_name: str(p.supplier?.name),
  warehouse_id: str(p.warehouse?.id ?? p.warehouse_id),
  warehouse_name: str(p.warehouse?.name),
  transaction_id: str(p.transaction_id),
  total_price: num(p.total_price),
  total_quantity: num(p.total_quantity),
  total_gross_price: num(p.total_gross_price),
  transport_fee: num(p.transport_fee),
  discount: num(p.discount),
  pancake_inserted_at: ts(p.inserted_at),
  pancake_updated_at: ts(p.updated_at),
  raw: p,
});

function stockItemRows(purchases, productById = new Map(), brandLookup = new Map()) {
  const rows = [];
  for (const p of purchases) {
    if (!p || !Array.isArray(p.items)) continue;
    for (const item of p.items) {
      if (!item || item.id === undefined || item.id === null) continue;
      const variation =
        item.variation && typeof item.variation === 'object' ? item.variation : {};
      // The line item's variation carries a partial product; the full product
      // payload from the products fetch wins so note/brand are complete.
      const productId = str(
        variation.product_id ?? (variation.product && variation.product.id) ?? item.product_id,
      );
      const embedded =
        variation.product && typeof variation.product === 'object'
          ? variation.product
          : null;
      const product = (productId && productById.get(productId)) || embedded;
      const brand = product ? brandFields(product, brandLookup) : { brand_name: null };
      const fields = Array.isArray(variation.fields)
        ? variation.fields
        : Array.isArray(item.variation_fields)
          ? item.variation_fields
          : [];
      rows.push({
        id: String(item.id),
        purchase_id: String(p.id),
        variation_id: str(item.variation_id ?? variation.id),
        product_id: productId,
        product_custom_id: product ? str(product.custom_id) : null,
        product_name: str(item.product_name ?? variation.product?.name),
        // The note belongs to this purchase line, not the product: product.note
        // is usually blank or repeats the product name.
        product_note: noteText(item.note_purchase),
        brand_name: brand.brand_name,
        colour: fieldValue(fields, COLOUR_FIELDS),
        size: fieldValue(fields, SIZE_FIELDS),
        quantity: num(item.quantity),
        remain_quantity: num(item.remain_quantity),
        gross_price: num(item.gross_price),
        discount: num(item.discount),
        tax_rate: num(item.tax_rate),
        tax_amount: num(item.tax_amount),
        sellable: warehouseTotals(variation.variations_warehouses).sellable,
        purchase_total_quantity: num(p.total_quantity),
        date_request: ts(p.inserted_at),
        variation_fields: json(variation.fields ?? item.variation_fields, []),
        pancake_inserted_at: ts(item.inserted_at),
        raw: item,
      });
    }
  }
  return rows;
}

/* -------------------------------------------------------------------- db */

const COLUMNS = {
  pancake_products: Object.keys(productRow({ id: 1 })),
  pancake_variations: Object.keys(variationRow({ id: 1 })),
  pancake_purchases: Object.keys(purchaseRow({ id: 1 })),
  pancake_stock_items: Object.keys(
    stockItemRows([{ id: 1, items: [{ id: 1 }] }])[0],
  ),
};

// Column types for jsonb_to_recordset: one JSON parameter per batch instead of
// thousands of bind parameters, which keeps a full 78k-row refresh fast.
const COLUMN_TYPES = {
  pancake_products: {
    id: 'text',
    name: 'text',
    custom_id: 'text',
    display_id: 'bigint',
    is_published: 'boolean',
    note: 'text',
    categories: 'jsonb',
    product_attributes: 'jsonb',
    brand_id: 'text',
    brand_name: 'text',
    source: 'text',
    status_product: 'text',
    pancake_inserted_at: 'timestamp',
    raw: 'jsonb',
  },
  pancake_variations: {
    id: 'text',
    product_id: 'text',
    product_name: 'text',
    display_id: 'text',
    barcode: 'text',
    retail_price: 'numeric',
    last_imported_price: 'numeric',
    remain_quantity: 'numeric',
    weight: 'numeric',
    is_hidden: 'boolean',
    is_composite: 'boolean',
    fields: 'jsonb',
    warehouses: 'jsonb',
    stock: 'integer',
    sellable: 'integer',
    total_received: 'integer',
    pancake_inserted_at: 'timestamp',
    pancake_updated_at: 'timestamp',
    raw: 'jsonb',
  },
  pancake_purchases: {
    id: 'text',
    display_id: 'bigint',
    custom_id: 'text',
    type_of_transaction: 'text',
    status: 'integer',
    supplier_id: 'bigint',
    supplier_name: 'text',
    warehouse_id: 'text',
    warehouse_name: 'text',
    transaction_id: 'text',
    total_price: 'numeric',
    total_quantity: 'numeric',
    total_gross_price: 'numeric',
    transport_fee: 'numeric',
    discount: 'numeric',
    pancake_inserted_at: 'timestamp',
    pancake_updated_at: 'timestamp',
    raw: 'jsonb',
  },
  pancake_stock_items: {
    id: 'text',
    purchase_id: 'text',
    variation_id: 'text',
    product_id: 'text',
    product_custom_id: 'text',
    product_name: 'text',
    product_note: 'text',
    brand_name: 'text',
    colour: 'text',
    size: 'text',
    quantity: 'numeric',
    remain_quantity: 'numeric',
    gross_price: 'numeric',
    discount: 'numeric',
    tax_rate: 'numeric',
    tax_amount: 'numeric',
    sellable: 'integer',
    purchase_total_quantity: 'numeric',
    date_request: 'timestamp',
    variation_fields: 'jsonb',
    pancake_inserted_at: 'timestamp',
    raw: 'jsonb',
  },
};

const CONFLICT = {
  pancake_products: 'id',
  pancake_variations: 'id',
  pancake_purchases: 'id',
  pancake_stock_items: 'id',
};

// Skip untouched rows so a 60s full refresh does not rewrite 30k identical rows.
// The derived columns are compared too: a row whose payload never changed still
// needs its projection filled on the first run after a schema addition.
const UPDATE_WHERE = {
  pancake_products:
    'pancake_products.deleted_at IS NOT NULL OR pancake_products.raw IS DISTINCT FROM EXCLUDED.raw ' +
    'OR pancake_products.brand_id IS DISTINCT FROM EXCLUDED.brand_id ' +
    'OR pancake_products.brand_name IS DISTINCT FROM EXCLUDED.brand_name ' +
    'OR pancake_products.source IS DISTINCT FROM EXCLUDED.source ' +
    'OR pancake_products.status_product IS DISTINCT FROM EXCLUDED.status_product',
  pancake_variations:
    'pancake_variations.deleted_at IS NOT NULL OR pancake_variations.raw IS DISTINCT FROM EXCLUDED.raw ' +
    'OR pancake_variations.stock IS DISTINCT FROM EXCLUDED.stock ' +
    'OR pancake_variations.sellable IS DISTINCT FROM EXCLUDED.sellable ' +
    'OR pancake_variations.total_received IS DISTINCT FROM EXCLUDED.total_received',
  pancake_purchases: 'pancake_purchases.raw IS DISTINCT FROM EXCLUDED.raw',
  pancake_stock_items:
    'pancake_stock_items.raw IS DISTINCT FROM EXCLUDED.raw ' +
    'OR pancake_stock_items.product_id IS DISTINCT FROM EXCLUDED.product_id ' +
    'OR pancake_stock_items.product_custom_id IS DISTINCT FROM EXCLUDED.product_custom_id ' +
    'OR pancake_stock_items.product_note IS DISTINCT FROM EXCLUDED.product_note ' +
    'OR pancake_stock_items.brand_name IS DISTINCT FROM EXCLUDED.brand_name ' +
    'OR pancake_stock_items.colour IS DISTINCT FROM EXCLUDED.colour ' +
    'OR pancake_stock_items.size IS DISTINCT FROM EXCLUDED.size ' +
    'OR pancake_stock_items.sellable IS DISTINCT FROM EXCLUDED.sellable ' +
    'OR pancake_stock_items.purchase_total_quantity IS DISTINCT FROM EXCLUDED.purchase_total_quantity ' +
    'OR pancake_stock_items.date_request IS DISTINCT FROM EXCLUDED.date_request',
};

const BATCH_SIZE = {
  pancake_products: 1000,
  pancake_variations: 2000,
  pancake_purchases: 400,
  pancake_stock_items: 2000,
};

async function upsertRows(client, table, rows) {
  if (rows.length === 0) return 0;
  const cols = COLUMNS[table];
  // `returning` is a reserved word in PostgreSQL, so every identifier is quoted.
  const q = (c) => `"${c.replace(/"/g, '""')}"`;
  const colList = cols.map(q).join(', ');
  const selectList = cols.map((c) => `x.${q(c)}`).join(', ');
  const recordset = cols.map((c) => `${q(c)} ${COLUMN_TYPES[table][c]}`).join(', ');
  const updateSet = cols
    .filter((c) => c !== CONFLICT[table])
    .map((c) => `${q(c)} = EXCLUDED.${q(c)}`)
    .join(', ');
  let affected = 0;
  const size = BATCH_SIZE[table];

  for (let offset = 0; offset < rows.length; offset += size) {
    const payload = JSON.stringify(rows.slice(offset, offset + size));
    const sql =
      `INSERT INTO public.${table} (${colList}) ` +
      `SELECT ${selectList} FROM jsonb_to_recordset($1::jsonb) AS x(${recordset}) ` +
      `ON CONFLICT (${q(CONFLICT[table])}) DO UPDATE SET ${updateSet}, ` +
      `synced_at = clock_timestamp(), updated_at = clock_timestamp() ` +
      `WHERE ${UPDATE_WHERE[table]}`;
    const res = await client.query(sql, [payload]);
    affected += res.rowCount || 0;
  }
  return affected;
}

async function markMissingDeleted(client, table, ids) {
  const tmp = `tmp_seen_${table}`;
  await client.query(`CREATE TEMP TABLE ${tmp} (id text PRIMARY KEY) ON COMMIT DROP`);
  if (ids.length > 0) {
    await client.query(`INSERT INTO ${tmp} (id) SELECT unnest($1::text[])`, [ids]);
  }
  const res = await client.query(
    `UPDATE public.${table} t SET deleted_at = clock_timestamp(), updated_at = clock_timestamp() ` +
      `WHERE t.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM ${tmp} s WHERE s.id = t.id)`,
  );
  return res.rowCount || 0;
}

async function pruneStockItems(client, purchaseIds, itemIds) {
  await client.query(
    'CREATE TEMP TABLE tmp_seen_purchases (id text PRIMARY KEY) ON COMMIT DROP',
  );
  await client.query(
    'CREATE TEMP TABLE tmp_seen_stock_items (id text PRIMARY KEY) ON COMMIT DROP',
  );
  if (purchaseIds.length > 0) {
    await client.query('INSERT INTO tmp_seen_purchases (id) SELECT unnest($1::text[])', [
      purchaseIds,
    ]);
  }
  if (itemIds.length > 0) {
    await client.query('INSERT INTO tmp_seen_stock_items (id) SELECT unnest($1::text[])', [
      itemIds,
    ]);
  }
  const res = await client.query(
    `DELETE FROM public.pancake_stock_items s ` +
      `WHERE EXISTS (SELECT 1 FROM tmp_seen_purchases p WHERE p.id = s.purchase_id) ` +
      `AND NOT EXISTS (SELECT 1 FROM tmp_seen_stock_items i WHERE i.id = s.id)`,
  );
  return res.rowCount || 0;
}

/**
 * Purchases are the scope, so everything outside the kept set is removed
 * outright (there is no deleted_at on this table): other tags, older rows, and
 * rows deleted upstream. pancake_stock_items cascades on purchase_id.
 */
async function purgeOutOfScopePurchases(client, keptIds) {
  await client.query('CREATE TEMP TABLE tmp_kept_purchases (id text PRIMARY KEY) ON COMMIT DROP');
  if (keptIds.length > 0) {
    await client.query('INSERT INTO tmp_kept_purchases (id) SELECT unnest($1::text[])', [keptIds]);
  }
  const res = await client.query(
    `DELETE FROM public.pancake_purchases p
     WHERE NOT EXISTS (SELECT 1 FROM tmp_kept_purchases k WHERE k.id = p.id)`,
  );
  return res.rowCount || 0;
}

/**
 * Only products referenced by a kept purchase stay mirrored. Out-of-scope rows
 * are removed outright rather than soft-deleted: a row that no longer exists
 * cannot be resurrected by a later fetch. The date filter does NOT apply here,
 * so a referenced product inserted before PANCAKE_MIN_DATE is kept.
 */
async function purgeOutOfScopeProducts(client, keptIds) {
  await client.query('CREATE TEMP TABLE tmp_kept_scope_products (id text PRIMARY KEY) ON COMMIT DROP');
  if (keptIds.size > 0) {
    await client.query('INSERT INTO tmp_kept_scope_products (id) SELECT unnest($1::text[])', [
      [...keptIds],
    ]);
  }
  const res = await client.query(
    `DELETE FROM public.pancake_products p
     WHERE NOT EXISTS (SELECT 1 FROM tmp_kept_scope_products k WHERE k.id = p.id)`,
  );
  return res.rowCount || 0;
}

/**
 * pancake_variations has no FK to pancake_products (checked in pg_constraint),
 * so variations of an out-of-scope product must be deleted by product_id.
 */
async function purgeOutOfScopeVariations(client) {
  const res = await client.query(
    `DELETE FROM public.pancake_variations v
     WHERE v.product_id IS NULL
        OR NOT EXISTS (SELECT 1 FROM tmp_kept_scope_products k WHERE k.id = v.product_id)`,
  );
  return res.rowCount || 0;
}

/**
 * pancake_variations has no FK to pancake_products (checked in pg_constraint),
 * so variations of a purged product must be deleted by product_id. Any
 * variation whose product is gone is unreachable in the UI and is removed.
 */
async function purgeOrphanVariations(client) {
  const res = await client.query(
    `DELETE FROM public.pancake_variations v
     WHERE v.product_id IS NULL
        OR NOT EXISTS (SELECT 1 FROM public.pancake_products p WHERE p.id = v.product_id)`,
  );
  return res.rowCount || 0;
}

/** Last-resort brand names when GET /brand is unavailable for a run. */
async function loadExistingBrandNames(client) {
  const res = await client.query(
    'SELECT id, brand_name FROM public.pancake_products WHERE brand_name IS NOT NULL',
  );
  const byId = new Map();
  for (const row of res.rows) {
    if (row.id && row.brand_name) byId.set(String(row.id), row.brand_name);
  }
  return byId;
}

/* ------------------------------------------------------------------- main */

async function main() {
  // Start all four fetches at once: each pg fetch spends most of its time
  // waiting on HTTP, so the DB writes for products overlap with the variation
  // and purchase downloads instead of adding to them.
  const fetchPromises = {
    products: fetchCollection('products'),
    variations: fetchCollection('variations'),
    purchases: fetchCollection('purchases'),
  };
  const brandsPromise = fetchBrands();
  for (const promise of [...Object.values(fetchPromises), brandsPromise]) promise.catch(() => {});

  const logFetch = (name, c, startedAt) =>
    console.log(
      `pancake-sync fetch ${name}: rows=${c.rows.length} pages=${c.pagesFetched} ` +
        `reported=${c.totalEntries} complete=${c.complete} ` +
        `${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
    );

  const recent = (row) => {
    const insertedAt = ts(row.inserted_at);
    return insertedAt !== null && insertedAt >= PANCAKE_MIN_DATE;
  };

  if (DRY_RUN) {
    const fetched = {};
    for (const [name, promise] of Object.entries(fetchPromises)) {
      fetched[name] = await promise;
      logFetch(name, fetched[name], T0);
    }
    const brandLookup = await brandsPromise.catch(() => new Map());
    const purchaseRows = fetched.purchases.rows.filter((p) => recent(p) && hasInhouseTag(p));
    const scopeIds = new Set();
    for (const p of purchaseRows) for (const id of purchaseProductIds(p)) scopeIds.add(id);
    const productRows = fetched.products.rows.filter(
      (p) => p && p.id !== undefined && p.id !== null && scopeIds.has(String(p.id)),
    );
    const keptIds = new Set(productRows.map((p) => String(p.id)));
    const variationRows = fetched.variations.rows.filter((v) =>
      keptIds.has(String(v.product_id ?? '')),
    );
    const productById = new Map();
    for (const p of fetched.products.rows) {
      if (p && p.id !== undefined && p.id !== null) productById.set(String(p.id), p);
    }
    const summary = {
      brands: brandLookup.size,
      products: productRows.length,
      products_below_min_date: productRows.filter((p) => !recent(p)).length,
      referenced_products: scopeIds.size,
      variations: variationRows.length,
      purchases: purchaseRows.length,
      stock_items: stockItemRows(purchaseRows, productById, brandLookup).length,
    };
    console.log(
      `pancake-sync dry-run ok: ${JSON.stringify(summary)} tag=${PURCHASE_TAG_INHOUSE} ` +
        `min_date=${PANCAKE_MIN_DATE} duration=${((Date.now() - T0) / 1000).toFixed(1)}s`,
    );
    return;
  }

  const client = new pg.Client(dbConfig);
  await client.connect();
  let committed = false;
  try {
    await client.query(
      'UPDATE public.pancake_sync_state SET last_started_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = 1',
    );
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '600s'");

    const written = { products: 0, variations: 0, purchases: 0, stock_items: 0 };
    const mark = (label, startedAt) =>
      console.log(`pancake-sync db ${label}: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);

    // ---- stock-in scope (purchases) -----------------------------------------
    // The tag decides scope: only purchases tagged 🔵 INHOUSE and on/after the
    // cutoff are mirrored, and their line items decide which products exist.
    const purchasesFetch = await fetchPromises.purchases;
    logFetch('purchases', purchasesFetch, T0);
    const keptPurchaseRows = purchasesFetch.rows.filter((p) => recent(p) && hasInhouseTag(p));
    console.log(
      `pancake-sync filter purchases: kept=${keptPurchaseRows.length} ` +
        `skipped=${purchasesFetch.rows.length - keptPurchaseRows.length} ` +
        `tag=${PURCHASE_TAG_INHOUSE} min_date=${PANCAKE_MIN_DATE}`,
    );
    const scopeProductIds = new Set();
    for (const p of keptPurchaseRows) {
      for (const id of purchaseProductIds(p)) scopeProductIds.add(id);
    }
    console.log(
      `pancake-sync scope: purchases=${keptPurchaseRows.length} ` +
        `referenced_products=${scopeProductIds.size}`,
    );

    // ---- products -----------------------------------------------------------
    const productsFetch = await fetchPromises.products;
    logFetch('products', productsFetch, T0);
    // The date cutoff does NOT apply to referenced products: a product bought
    // before PANCAKE_MIN_DATE still shows up in the current stock list.
    const inScopeProductRows = productsFetch.rows.filter(
      (p) => p && p.id !== undefined && p.id !== null && scopeProductIds.has(String(p.id)),
    );
    console.log(
      `pancake-sync filter products: kept=${inScopeProductRows.length} ` +
        `skipped=${productsFetch.rows.length - inScopeProductRows.length} ` +
        `referenced=${scopeProductIds.size} ` +
        `below_min_date=${inScopeProductRows.filter((p) => !recent(p)).length}`,
    );
    let brandLookup;
    try {
      brandLookup = await brandsPromise;
      console.log(`pancake-sync brands: resolved=${brandLookup.size}`);
    } catch (err) {
      console.warn(
        `pancake-sync warn: brand list unavailable (${redact(err)}); keeping stored names`,
      );
      brandLookup = await loadExistingBrandNames(client);
    }
    const products = inScopeProductRows.map((p) => productRow(p, brandLookup));
    const keptProductIds = new Set(products.map((r) => r.id));
    // Every product payload, including ones outside the scope that stay
    // unmirrored: stock-in rows still need a name for display fallbacks.
    const productById = new Map();
    for (const p of productsFetch.rows) {
      if (p && p.id !== undefined && p.id !== null) productById.set(String(p.id), p);
    }
    let phaseAt = Date.now();
    written.products = await upsertRows(client, 'pancake_products', products);
    mark('products upsert', phaseAt);
    phaseAt = Date.now();
    // Destructive purges run only on a complete purchase fetch: a truncated page
    // sequence would shrink the scope and delete rows that are still in scope.
    let purgedProducts = 0;
    let purgedVariations = 0;
    if (purchasesFetch.complete) {
      purgedProducts = await purgeOutOfScopeProducts(client, scopeProductIds);
      purgedVariations = await purgeOutOfScopeVariations(client);
      if (productsFetch.complete) purgedVariations += await purgeOrphanVariations(client);
    } else {
      console.warn('pancake-sync warn: purchases fetch incomplete; skipping product purges');
    }
    mark('products purge', phaseAt);

    // ---- variations ---------------------------------------------------------
    const variationsFetch = await fetchPromises.variations;
    logFetch('variations', variationsFetch, T0);
    // Only variations of mirrored products: the rest belong to out-of-scope
    // products and were deleted above.
    const keptVariationRows = variationsFetch.rows.filter((v) =>
      keptProductIds.has(String(v.product_id ?? '')),
    );
    console.log(
      `pancake-sync filter variations: kept=${keptVariationRows.length} ` +
        `skipped=${variationsFetch.rows.length - keptVariationRows.length}`,
    );
    const variations = keptVariationRows.map(variationRow);
    phaseAt = Date.now();
    written.variations = await upsertRows(client, 'pancake_variations', variations);
    mark('variations upsert', phaseAt);

    // ---- stock-in (purchases + line items) ----------------------------------
    const purchases = keptPurchaseRows.map(purchaseRow);
    const stockItems = stockItemRows(keptPurchaseRows, productById, brandLookup);
    phaseAt = Date.now();
    written.purchases = await upsertRows(client, 'pancake_purchases', purchases);
    mark('purchases upsert', phaseAt);
    phaseAt = Date.now();
    written.stock_items = await upsertRows(client, 'pancake_stock_items', stockItems);
    mark('stock items upsert', phaseAt);

    const summary = {
      products: products.length,
      variations: variations.length,
      purchases: purchases.length,
      stock_items: stockItems.length,
    };

    // Soft delete only when the fetch matched the API's own total: a truncated
    // page sequence must never retire live products/variations.
    const deleted = { products: 0, variations: 0 };
    if (productsFetch.complete) {
      deleted.products = await markMissingDeleted(
        client,
        'pancake_products',
        products.map((r) => r.id),
      );
    } else {
      console.warn('pancake-sync warn: products fetch incomplete; skipping soft delete');
    }
    if (variationsFetch.complete) {
      deleted.variations = await markMissingDeleted(
        client,
        'pancake_variations',
        variations.map((r) => r.id),
      );
    } else {
      console.warn('pancake-sync warn: variations fetch incomplete; skipping soft delete');
    }

    const prunedItems = await pruneStockItems(
      client,
      purchases.map((r) => r.id),
      stockItems.map((r) => r.id),
    );
    const prunedPurchases = purchasesFetch.complete
      ? await purgeOutOfScopePurchases(
          client,
          purchases.map((r) => r.id),
        )
      : 0;
    if (!purchasesFetch.complete) {
      console.warn('pancake-sync warn: purchases fetch incomplete; skipping purchase purge');
    }

    const counts = await client.query(
      `SELECT
         (SELECT count(*) FROM public.pancake_products WHERE deleted_at IS NULL) AS products,
         (SELECT count(*) FROM public.pancake_variations WHERE deleted_at IS NULL) AS variations,
         (SELECT count(*) FROM public.pancake_purchases) AS purchases,
         (SELECT count(*) FROM public.pancake_stock_items) AS stock_items`,
    );
    const totals = counts.rows[0];
    const itemsSynced =
      Number(totals.products) +
      Number(totals.variations) +
      Number(totals.purchases) +
      Number(totals.stock_items);
    const durationMs = Date.now() - T0;

    await client.query(
      `UPDATE public.pancake_sync_state SET
         last_success_at = clock_timestamp(),
         last_error = NULL,
         items_synced = $1,
         products_synced = $2,
         variations_synced = $3,
         purchases_synced = $4,
         stock_items_synced = $5,
         duration_ms = $6,
         updated_at = clock_timestamp()
       WHERE id = 1`,
      [
        itemsSynced,
        Number(totals.products),
        Number(totals.variations),
        Number(totals.purchases),
        Number(totals.stock_items),
        durationMs,
      ],
    );
    await client.query('COMMIT');
    committed = true;

    console.log(
      `pancake-sync ok: fetched=${JSON.stringify(summary)} written=${JSON.stringify(written)} ` +
        `soft_deleted=${JSON.stringify(deleted)} purged_products=${purgedProducts} ` +
        `purged_variations=${purgedVariations} stock_items_pruned=${prunedItems} ` +
        `purchases_purged=${prunedPurchases} ` +
        `tables=${JSON.stringify(totals)} items_synced=${itemsSynced} ` +
        `duration=${(durationMs / 1000).toFixed(1)}s`,
    );
  } catch (err) {
    if (!committed) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* connection may already be broken */
      }
    }
    const msg = redact(err && err.stack ? err.message : err);
    try {
      await client.query(
        'UPDATE public.pancake_sync_state SET last_error = $1, updated_at = clock_timestamp() WHERE id = 1',
        [msg],
      );
    } catch {
      /* state write is best effort */
    }
    console.error(`pancake-sync failed: ${msg}`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error(`pancake-sync failed: ${redact(err && err.stack ? err.message : err)}`);
  process.exit(1);
});
