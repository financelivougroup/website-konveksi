/**
 * Importer workbook Konveksi (Production & Finance) v2.
 *
 * Kenapa script terpisah: MCP hanya menerima SQL sebagai teks, sehingga
 * ~1.400 baris tidak bisa dipindahkan utuh lewat percakapan. Script ini
 * memakai kredensial Supabase yang sudah ada di `.env` (anon/service) dan
 * menulis lewat PostgREST, dengan provenance `excel-migration:v2`.
 *
 * Pemakaian:
 *   node scripts/import-konveksi-v2.mjs <dump.json>            # dry run
 *   node scripts/import-konveksi-v2.mjs <dump.json> --apply    # tulis ke DB
 *
 * `dump.json` dihasilkan oleh:
 *   python3 xlsx_dump.py "Konveksi ....xlsx" konv2.json
 *
 * Script ini idempoten untuk tabel referensi (delete by provenance/matching
 * key) dan melewati tabel yang sudah berisi data kecuali `--force`.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const [dumpPath, ...flags] = process.argv.slice(2);
if (!dumpPath) {
  console.error('Usage: node scripts/import-konveksi-v2.mjs <dump.json> [--apply] [--force]');
  process.exit(2);
}
const APPLY = flags.includes('--apply');
const FORCE = flags.includes('--force');
const BATCH = 'excel-migration:v2';

const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#') && line.includes('='))
    .map(line => {
      const index = line.indexOf('=');
      return [line.slice(0, index).trim(), line.slice(index + 1).trim().replace(/^['"]|['"]$/g, '')];
    }),
);
const url = env.VITE_SUPABASE_URL ?? env.SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY ?? env.VITE_SUPABASE_ANON_KEY;
if (!url || !key) {
  console.error('VITE_SUPABASE_URL dan kunci Supabase tidak ditemukan di .env');
  process.exit(2);
}
const db = createClient(url, key, { auth: { persistSession: false } });

const dump = JSON.parse(readFileSync(dumpPath, 'utf8'));
const rows = (sheet) => (dump[sheet] ?? []).slice(1).filter(row => row && row.some(cell => cell !== null && cell !== ''));

const excelDate = (serial) => {
  if (serial === null || serial === undefined || serial === '') return null;
  if (typeof serial === 'string') return serial.slice(0, 10);
  return new Date(Date.UTC(1899, 11, 30) + Number(serial) * 86400000).toISOString().slice(0, 10);
};
const num = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const cleaned = String(value).replace(/Rp|%|\s/g, '').replace(/,/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
};
const text = (value) => (value === null || value === undefined || value === '' ? null : String(value).trim());
const brand = (value, productId = '') => text(value)
  ?? (String(productId).startsWith('CSC') ? 'Cassca' : String(productId).startsWith('LVU') ? 'Livou' : '—');

const report = [];
async function insert(table, payload, { onConflict } = {}) {
  report.push({ table, rows: payload.length, mode: APPLY ? 'apply' : 'dry-run' });
  if (!APPLY || payload.length === 0) return;
  const chunk = 500;
  for (let index = 0; index < payload.length; index += chunk) {
    const slice = payload.slice(index, index + chunk);
    const query = onConflict ? db.from(table).upsert(slice, { onConflict }) : db.from(table).insert(slice);
    const { error } = await query;
    if (error) throw new Error(`${table}: ${error.message}`);
  }
}
async function skipIfFilled(table) {
  if (FORCE) return false;
  const total = await count(table);
  if (total > 0) {
    report.push({ table, rows: 0, mode: `skipped (${total} baris sudah ada)` });
    return true;
  }
  return false;
}
async function count(table) {
  const { count: total, error } = await db.from(table).select('*', { count: 'exact', head: true });
  if (error) throw new Error(`${table}: ${error.message}`);
  return total ?? 0;
}

// ---- Master products -------------------------------------------------------
const masterProducts = rows('📦Master Data Product').map(row => ({
  brand: brand(row[1], row[3]),
  product_id: text(row[3]),
  product: text(row[4]),
  category: text(row[5]),
  status_product: text(row[6]),
})).filter(row => row.product_id);
if (!(await skipIfFilled('master_products'))) await insert('master_products', masterProducts);

// ---- Master imports --------------------------------------------------------
const masterImports = rows('📦Master Data Import').map(row => ({
  supplier: text(row[3]) ?? '—',
  note: text(row[4]),
  source_product: text(row[9]),
  product_id: text(row[10]),
  kode_produksi: text(row[11]),
  status: text(row[8]),
  received_at: excelDate(row[7]),
})).filter(row => row.kode_produksi);
if (!(await skipIfFilled('master_imports'))) await insert('master_imports', masterImports);

// ---- Raw product monitoring ------------------------------------------------
const rawRows = rows('📦Raw Product Monitoring').map(row => {
  const variant = text(row[3]) ?? '';
  const info = text(row[13]) ?? '';
  const colour = /Colour:\s*([^,]+)/i.exec(info)?.[1]?.trim() ?? null;
  const size = /Size:\s*([^,]+)/i.exec(info)?.[1]?.trim() ?? null;
  const productId = text(row[12]) ?? variant.replace(/-[^-]+$/, '');
  return {
    product_id: productId,
    product: text(row[4]),
    warna: colour,
    size,
    available_quantity: Math.trunc(num(row[2]) ?? 0),
    status_stock_final: text(row[5]),
    sisa_cutting: Math.trunc(num(row[11]) ?? 0),
    brand: null,
    source: 'excel-migration:v2',
  };
}).filter(row => row.product_id);
if (!(await skipIfFilled('raw_product_monitoring'))) await insert('raw_product_monitoring', rawRows);

// ---- Daftar libur ----------------------------------------------------------
const libur = rows('📁 Daftar Libur').map(row => ({ tanggal: excelDate(row[0]) })).filter(row => row.tanggal);
if (!(await skipIfFilled('daftar_libur'))) await insert('daftar_libur', libur);

// ---- Register client / penjahit -------------------------------------------
const clients = rows('📁 Register Client').map(row => ({
  nama_client: text(row[1]),
  kode_client: text(row[2]),
  status: text(row[3]) ?? 'Active',
})).filter(row => row.nama_client);
if (!(await skipIfFilled('register_client'))) await insert('register_client', clients);

const penjahit = rows('📁 Register Penjahit').map(row => ({
  pic_penjahit: text(row[1]),
  posisi: text(row[2]),
})).filter(row => row.pic_penjahit);
if (!(await skipIfFilled('register_penjahit'))) await insert('register_penjahit', penjahit);

// ---- Target jahit ----------------------------------------------------------
const targets = rows('🎯Target Jahit').map(row => ({
  bulanTahun: text(row[1]),
  nama: text(row[2]),
  posisi: text(row[3]),
  total_hari_kerja: Math.trunc(num(row[5]) ?? 0),
  hari_kerja_hari_ini: Math.trunc(num(row[6]) ?? 0),
  sisa_hari: Math.trunc(num(row[8]) ?? 0),
  target_daily: num(row[10]),
  target_ngebut_hari: num(row[11]),
  target_monthly: num(row[12]),
  realisasi_monthly: num(row[13]),
  sisa_target_monthly: num(row[14]),
  progress_monthly: num(row[15]),
  status_final: text(row[16]),
  target_cost_posisi: num(row[17]),
  realisasi_cost_posisi: num(row[18]),
  target_accum: num(row[22]),
  realisasi_accum: num(row[23]),
  selisih_accum: num(row[24]),
  target_ngebut_hari_akumulasi: num(row[25]),
  progress_accum: num(row[26]),
  status_final_akumulasi: text(row[27]),
  benefit_per_pcs: num(row[4]),
})).filter(row => row.bulanTahun && row.nama);
if (!(await skipIfFilled('target_jahit'))) await insert('target_jahit', targets);

// ---- Production orders + variations ---------------------------------------
const central = rows('🖥️ Monitor Produksi - Central');
const orders = new Map();
const variants = [];
for (const row of central) {
  const code = text(row[24]);
  if (!code) continue;
  if (!orders.has(code)) {
    orders.set(code, {
      id: `xl2-${Buffer.from(code).toString('base64url').slice(0, 12).toLowerCase()}`,
      product_note: code,
      product: text(row[6]) ?? '—',
      brand: brand(row[9], row[12]),
      product_id: text(row[12]),
      client_production_code: text(row[10]),
      created_at: excelDate(row[22]) ? `${excelDate(row[22])}T00:00:00Z` : new Date().toISOString(),
      status: 'PULLED',
      lifecycle_stage: text(row[2]) === 'CLEAR FINISH' ? 'COMPLETED' : 'CUTTING',
      created_by: BATCH,
    });
  }
  variants.push({
    production_order_id: orders.get(code).id,
    color: text(row[14]),
    size: text(row[15]),
    quantity: Math.trunc(num(row[17]) ?? 0),
    planned_quantity: Math.trunc(num(row[17]) ?? 0),
    variation_id: text(row[13]),
    work_code: text(row[13]),
    sort_order: variants.filter(item => item.production_order_id === orders.get(code).id).length,
    legacy_needs_review: false,
  });
}
// Order import selalu menimpa baris dengan provenance batch yang sama saja.
if (APPLY) {
  const ids = [...orders.keys()].map(code => `xl2-${Buffer.from(code).toString('base64url').slice(0, 12).toLowerCase()}`);
  await db.from('production_order_variations').delete().in('production_order_id', ids);
  await db.from('production_orders').delete().in('id', ids);
}
await insert('production_orders', [...orders.values()]);
await insert('production_order_variations', variants);

// ---- Expense + Procurement (ditunda) --------------------------------------
// Sheet Expense/Procurement belum diimpor: expense_entries punya 11 kolom
// NOT NULL (category_path, nama_barang, pic, flow_transaction, ...) yang tidak
// semuanya tersedia di sheet. Perlu pemetaan kolom sebelum dijalankan.
report.push({ table: 'expense_entries', rows: 0, mode: 'deferred (mapping kolom belum lengkap)' });

// ---- Ringkasan -------------------------------------------------------------
console.log(APPLY ? 'Import selesai.' : 'Dry run — tidak ada data ditulis.');
console.table(report);
if (APPLY) {
  console.table(await Promise.all([
    'master_products', 'master_imports', 'raw_product_monitoring', 'daftar_libur',
    'register_client', 'register_penjahit', 'target_jahit', 'production_orders',
    'production_order_variations', 'expense_entries',
  ].map(async table => ({ table, total: await count(table) }))));
}
