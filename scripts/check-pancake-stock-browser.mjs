// Render headless halaman Pancake lewat App asli (sidebar + tab + empty state)
// dengan Supabase palsu. Tidak menyentuh database, tidak butuh login, dan
// memblokir seluruh permintaan https supaya fixture tidak bisa "lolos" ke API.
//
// Jalankan: CHROME_PATH=... node scripts/check-pancake-stock-browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';

const scratch = await mkdtemp(path.join(tmpdir(), 'konveksi-pancake-'));
const browser = spawn(process.env.CHROME_PATH || 'chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
  '--remote-debugging-port=0', `--user-data-dir=${scratch}`, 'about:blank',
], { stdio: 'ignore' });
let browserError;
browser.on('error', error => { browserError = error; });
const servers = [];
let socket;

async function until(fn, label) {
  for (let i = 0; i < 400; i++) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out: ${label}`);
}

const secondsAgo = seconds => new Date(Date.now() - seconds * 1000).toISOString();

const STOCK_ITEM_NEW_COLUMNS = ['brand_name', 'product_note', 'product_id', 'colour', 'size', 'sellable', 'purchase_total_quantity', 'date_request'];

function fixture(mode) {
  if (mode === 'full') {
    return {
      tables: {
        pancake_purchases: [
          { id: 'pur-1', pancake_inserted_at: '2024-12-08T08:00:00', type_of_transaction: 'Import', supplier_name: 'PT Kain Jaya', warehouse_name: 'Gudang Utama', total_quantity: '120.0000' },
          { id: 'pur-2', pancake_inserted_at: '2024-12-07T08:00:00', type_of_transaction: 'Purchase', supplier_name: 'CV Benang', warehouse_name: 'Gudang Bahan', total_quantity: null },
        ],
        pancake_stock_items: [
          { id: 'it-1', purchase_id: 'pur-1', product_id: 'prd-1', variation_id: 'var-1', product_name: 'Kemeja Linen', brand_name: 'Livou', product_note: 'PDFF_CSC-TOP-12_B-04_PRDN', colour: 'Olive', size: 'M', sellable: '60.0000', purchase_total_quantity: '120.0000', quantity: '70.0000', date_request: '2024-12-08', pancake_inserted_at: '2024-12-08T08:05:00' },
          { id: 'it-2', purchase_id: 'pur-1', product_id: 'prd-1', variation_id: 'var-2', product_name: 'Kemeja Linen', brand_name: 'Livou', product_note: null, colour: 'Olive', size: 'L', sellable: '50.0000', purchase_total_quantity: '120.0000', quantity: '50.0000', date_request: '2024-12-08', pancake_inserted_at: '2024-12-08T08:05:00' },
          { id: 'it-3', purchase_id: 'pur-2', product_id: 'prd-2', variation_id: 'var-3', product_name: 'Kaos Polos', brand_name: null, product_note: null, colour: null, size: null, sellable: null, purchase_total_quantity: null, quantity: '40.0000', date_request: null, pancake_inserted_at: '2024-12-07T08:10:00' },
        ],
        pancake_products: [
          { id: 'prd-1', name: 'Kemeja Linen', custom_id: 'CSC-TOP-12', display_id: 'Kemeja Linen Olive', categories: [{ name: 'Atasan' }], brand_name: 'Livou', source: 'pancake', status_product: 'published', pancake_inserted_at: '2026-12-05T08:00:00' },
          { id: 'prd-2', name: 'Kaos Polos', custom_id: null, display_id: 'KP-002', categories: [{ name: 'Atasan' }], brand_name: null, source: 'manual', status_product: 'draft', pancake_inserted_at: '2026-12-01T08:00:00' },
        ],
        pancake_variations: [
          { id: 'var-1', product_id: 'prd-1', product_name: 'Kemeja Linen', display_id: 'CSC-TOP-12-LWE-L', fields: [{ name: 'Colour', value: 'Olive' }, { name: 'Size', value: 'M' }], stock: 70, incoming: 10, sellable: 60, shipping: 5, pending_shipment: null, returning: null, total_received: 100 },
          { id: 'var-2', product_id: 'prd-1', product_name: 'Kemeja Linen', display_id: 'CSC-TOP-12-LWE-XL', fields: [{ name: 'Size', value: 'L' }], stock: 50, incoming: null, sellable: 50, shipping: null, pending_shipment: 1, returning: 2, total_received: 80 },
          { id: 'var-3', product_id: 'prd-2', product_name: null, display_id: null, barcode: null, fields: [], stock: 15, incoming: 0, sellable: null, shipping: null, pending_shipment: null, returning: null, total_received: null },
        ],
        pancake_sync_state: [
          { resource: 'purchases', last_synced_at: secondsAgo(90), status: 'ok', error_message: null },
          { resource: 'products', last_synced_at: secondsAgo(80), status: 'ok', error_message: null },
        ],
      },
      errors: {},
    };
  }
  if (mode === 'live') {
    // Bentuk baris diambil apa adanya dari tabel Supabase (2026-12-09):
    // numeric dikirim sebagai string, varian/kategori berupa jsonb array,
    // dan pancake_sync_state adalah singleton tanpa kolom status.
    return {
      tables: {
        pancake_purchases: [{ id: 'p1', type_of_transaction: 'adjustment', supplier_name: 'Lituhayu', warehouse_name: 'LIVOUGROUP_WAREHOUSE', total_quantity: '120.0000', pancake_inserted_at: '2024-12-04T12:19:48.000Z' }],
        pancake_stock_items: [{ id: 'i1', purchase_id: 'p1', product_id: 'pr1', variation_id: 'v1', product_name: 'Alaia Tee', brand_name: 'Livou', product_note: 'Kaos katun', colour: 'Two Tone Grey', size: 'S', sellable: '5.0000', purchase_total_quantity: '120.0000', quantity: '5.0000', date_request: '2024-12-04', pancake_inserted_at: '2024-12-04T12:19:48.000Z', variation_fields: [{ name: 'Colour', value: 'Two Tone Grey' }, { name: 'Size', value: 'S' }] }],
        pancake_products: [{ id: 'pr1', name: 'Alaia Tee', custom_id: 'LVU-TOP-14', display_id: 11129, categories: [{ id: 1228063556, name: 'Top' }], brand_name: 'Livou', source: 'pancake', status_product: 'published', pancake_inserted_at: '2024-12-04T12:19:48', deleted_at: null }],
        pancake_variations: [{ id: 'v1', product_id: 'pr1', product_name: 'Alaia Tee', display_id: 'LVU-TOP-14-S', stock: '5.0000', incoming: '0.0000', sellable: '5.0000', shipping: null, pending_shipment: null, returning: null, total_received: '12.0000', fields: [{ name: 'Size', value: 'S' }], deleted_at: null }],
        pancake_sync_state: [{ id: 1, last_success_at: secondsAgo(120), last_error: null, updated_at: secondsAgo(60), last_started_at: secondsAgo(60) }],
      },
      errors: {},
    };
  }
  if (mode === 'paged') {
    // 120 baris supaya paginasi server (50/100) bisa diuji sungguhan: tabel
    // fixture sudah dalam urutan yang sama dengan ORDER BY di service.
    const day = offset => new Date(Date.UTC(2024, 11, 31) - offset * 86_400_000).toISOString().slice(0, 10);
    const items = Array.from({ length: 120 }, (_, index) => ({
      id: `it-${String(index).padStart(3, '0')}`,
      purchase_id: 'pur-9',
      product_id: `prd-${String(index).padStart(3, '0')}`,
      variation_id: `var-${String(index).padStart(3, '0')}`,
      product_name: `Produk ${String(index).padStart(3, '0')}`,
      brand_name: 'Livou',
      product_note: null,
      colour: index % 2 === 0 ? 'Hitam' : null,
      size: 'M',
      sellable: String(100 - index),
      purchase_total_quantity: '200',
      quantity: '10',
      date_request: day(index),
      pancake_inserted_at: `${day(index)}T08:00:00`,
    }));
    return {
      tables: {
        pancake_purchases: [{ id: 'pur-9', supplier_name: 'PT Kain Jaya', type_of_transaction: 'Import', warehouse_name: 'Gudang Utama', pancake_inserted_at: '2024-12-31T08:00:00' }],
        pancake_stock_items: items,
        pancake_products: items.map(item => ({
          id: item.product_id,
          name: item.product_name,
          custom_id: `CSC-${item.product_name.slice(-3)}`,
          brand_name: 'Livou',
          source: 'pancake',
          status_product: 'published',
          categories: [],
          pancake_inserted_at: '2024-12-31T08:00:00',
        })),
        // 338 varian pada 120 produk: membuktikan paginasi per BARIS VARIAN —
        // produk boleh berulang di beberapa baris/halaman.
        pancake_variations: Array.from({ length: 338 }, (_, index) => {
          const product = items[index % items.length];
          return {
            id: `var-${String(index).padStart(3, '0')}`,
            product_id: product.product_id,
            product_name: product.product_name,
            display_id: `CSC-${String(index).padStart(3, '0')}-M`,
            fields: [{ name: 'Size', value: 'M' }],
            stock: '5.0000',
            sellable: '5.0000',
            total_received: '10.0000',
            deleted_at: null,
          };
        }),
        pancake_sync_state: [{ id: 1, last_success_at: secondsAgo(30), last_error: null }],
      },
      errors: {},
    };
  }
  if (mode === 'legacy') {
    // Kolom baru belum termigrasi: SELECT yang menyebutnya ditolak PostgREST.
    return {
      tables: {
        pancake_purchases: [{ id: 'pur-1', supplier_name: 'PT Kain Jaya', type_of_transaction: 'Import', warehouse_name: 'Gudang Utama', pancake_inserted_at: '2024-12-08T08:00:00' }],
        pancake_stock_items: [
          { id: 'i1', purchase_id: 'pur-1', variation_id: 'v1', product_name: 'Kemeja Linen', quantity: '70.0000', remain_quantity: '10.0000', variation_fields: [{ name: 'Colour', value: 'Olive' }, { name: 'Size', value: 'M' }], pancake_inserted_at: '2024-12-08T08:05:00' },
          { id: 'i2', purchase_id: 'pur-1', variation_id: 'v2', product_name: 'Kemeja Linen', quantity: '50.0000', remain_quantity: null, variation_fields: [{ name: 'Size', value: 'L' }], pancake_inserted_at: '2024-12-07T08:05:00' },
        ],
        pancake_products: [{ id: 'pr1', name: 'Alaia Tee', pancake_inserted_at: '2026-12-04T12:19:48', deleted_at: null }],
        pancake_variations: [
          { id: 'v1', product_id: 'pr1', product_name: 'Alaia Tee', fields: [{ name: 'Size', value: 'S' }], remain_quantity: '5.0000', deleted_at: null },
          { id: 'v2', product_id: 'pr1', product_name: 'Alaia Tee', fields: [{ name: 'Size', value: 'M' }], remain_quantity: '2.0000', deleted_at: null },
        ],
        pancake_sync_state: [{ id: 1, last_success_at: secondsAgo(120), last_error: null }],
      },
      missingColumns: {
        pancake_stock_items: STOCK_ITEM_NEW_COLUMNS,
        pancake_variations: ['stock', 'incoming', 'sellable', 'shipping', 'pending_shipment', 'returning', 'total_received'],
        pancake_products: ['brand_name', 'source', 'status_product'],
      },
      errors: {},
    };
  }
  if (mode === 'error') {
    return {
      tables: { pancake_sync_state: [{ resource: 'purchases', last_synced_at: secondsAgo(600), status: 'error', error_message: 'Pancake API 401: invalid api key' }] },
      errors: { pancake_products: 'relation "public.pancake_products" does not exist' },
    };
  }
  return { tables: {}, errors: {} };
}

function html(url) {
  const mode = new URL(url, 'http://fixture.invalid').searchParams.get('mode') || 'empty';
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pancake fixture</title></head><body style="margin:0"><div id="root"></div><script>window.__pancakeFixture = ${JSON.stringify(fixture(mode))};</script><script type="module" src="/scripts/pancake-stock-browser-fixture.tsx"></script></body></html>`;
}

const supabaseStub = `
function rowsFor(state) {
  const { table, columns } = state;
  window.__pancakeCalls = window.__pancakeCalls || {};
  window.__pancakeCalls[table] = (window.__pancakeCalls[table] || 0) + 1;
  const fixture = window.__pancakeFixture || {};
  const error = (fixture.errors || {})[table];
  const missing = ((fixture.missingColumns || {})[table] || []);
  const requested = String(columns || '').split(',').map(part => part.trim().split(':')[0]);
  const absent = missing.find(column => requested.includes(column));
  if (!error && absent) {
    return { data: null, error: { message: 'column ' + table + '.' + absent + ' does not exist', code: '42703' } };
  }
  if (error) return { data: null, error: { message: error } };
  let rows = ((fixture.tables || {})[table] || []).slice();
  if (state.isColumn) rows = rows.filter(row => row[state.isColumn] === null || row[state.isColumn] === undefined);
  if (state.inColumn) rows = rows.filter(row => state.inValues.includes(row[state.inColumn]));
  for (const order of state.orders) {
    const { column, ascending, nullsFirst } = order;
    const first = nullsFirst === undefined ? !ascending : nullsFirst;
    rows.sort((a, b) => {
      const av = a[column], bv = b[column];
      const an = av === null || av === undefined, bn = bv === null || bv === undefined;
      if (an || bn) {
        if (an && bn) return 0;
        return an ? (first ? -1 : 1) : (first ? 1 : -1);
      }
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv));
      return ascending ? cmp : -cmp;
    });
  }
  const total = rows.length;
  if (state.from !== null) rows = rows.slice(state.from, state.to + 1);
  else if (state.limit !== null) rows = rows.slice(0, state.limit);
  return { data: rows, error: null, count: total };
}
function query(table) {
  const state = { table, columns: '', orders: [], limit: null, from: null, to: null, isColumn: null, inColumn: null, inValues: [] };
  const result = () => Promise.resolve(rowsFor(state));
  const chain = {
    select(requested) { state.columns = requested; return chain; },
    order(column, options) { state.orders.push({ column, ascending: options ? options.ascending !== false : true, nullsFirst: options ? options.nullsFirst : undefined }); return chain; },
    limit(value) { state.limit = value; return chain; },
    eq() { return chain; },
    neq() { return chain; },
    gt() { return chain; },
    gte() { return chain; },
    in(column, values) { state.inColumn = column; state.inValues = values; return chain; },
    is(column) { state.isColumn = column; return chain; },
    or() { return chain; },
    range(from, to) { state.from = from; state.to = to; (window.__pancakeRanges = window.__pancakeRanges || []).push([from, to]); return chain; },
    abortSignal() { return chain; },
    maybeSingle() { return result().then(r => ({ ...r, data: r.data && r.data[0] ? r.data[0] : null })); },
    single() { return result().then(r => ({ ...r, data: r.data && r.data[0] ? r.data[0] : null })); },
    then(resolve, reject) { return result().then(resolve, reject); },
  };
  return chain;
}
export const supabase = {
  from(table) { return query(table); },
  rpc() { return query('rpc'); },
  channel() { return { on() { return this; }, subscribe() { return this; } }; },
  removeChannel() {},
  auth: {
    getSession: async () => ({ data: { session: null }, error: null }),
    getUser: async () => ({ data: { user: null }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signInWithPassword: async () => ({ data: {}, error: { message: 'fixture' } }),
    signOut: async () => ({ error: null }),
  },
  storage: { from() { return { upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: '' } }) }; } },
};
`;

const authGateStub = `
import React from 'react';
import { AuthProvider } from '@/contexts/AuthContext';
export function AuthGate({ children }) {
  const profile = { id: '11111111-1111-4111-8111-111111111111', username: 'fixture', displayName: 'TEST Owner', role: 'owner', orangId: null };
  return React.createElement(AuthProvider, { value: { profile, signOut: async () => {} } }, children);
}
`;

let cdp;
let js;

try {
  const vite = await createServer({
    configFile: false,
    envFile: false,
    cacheDir: path.join(scratch, 'vite-cache'),
    optimizeDeps: { entries: ['scripts/pancake-stock-browser-fixture.tsx'] },
    plugins: [react(), {
      name: 'pancake-fixture',
      enforce: 'pre',
      load(id) {
        if (id === path.resolve('src/lib/supabase.ts')) return supabaseStub;
        if (id === path.resolve('src/components/Auth/AuthGate.tsx')) return authGateStub;
      },
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (!req.headers.accept?.includes('text/html')) return next();
          res.setHeader('Content-Type', 'text/html');
          res.end(await server.transformIndexHtml(req.url, html(req.url)));
        });
      },
    }],
    resolve: { alias: { '@': path.resolve('src') } },
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  servers.push(vite);
  await vite.listen(0);
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;

  const port = await until(async () => {
    if (browserError || browser.exitCode !== null) throw browserError || new Error(`Chrome exited: ${browser.exitCode}`);
    return (await readFile(path.join(scratch, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0];
  }, 'Chrome CDP');
  const tab = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(target => target.type === 'page'), 'Chrome page');
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const pending = new Map();
  const external = [];
  const logged = [];
  let id = 0;
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(Error(data.error.message)); else resolve(data.result);
    }
    if (data.method === 'Network.requestWillBeSent' && /^https?:/.test(data.params.request.url) && !data.params.request.url.startsWith(`${origin}/`)) external.push(data.params.request.url);
    if (data.method === 'Runtime.consoleAPICalled') logged.push(...data.params.args.map(arg => String(arg.value ?? arg.description ?? '')));
  });
  cdp = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  js = async (expression, userGesture = false) => {
    const response = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  };
  const go = url => cdp('Page.navigate', { url });
  const text = () => js('document.body?.innerText || ""');
  const see = label => until(async () => (await text()).includes(label), label);
  const clickExact = label => js(`(() => { const b = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === ${JSON.stringify(label)}); if (!b) throw new Error('Tombol tidak ada: ' + ${JSON.stringify(label)}); b.click(); return true; })()`, true);
  const openPancake = async () => {
    await js(`(() => { const sidebar = document.querySelector('[data-sidebar="sidebar"]'); const b = [...sidebar.querySelectorAll('button')].find(el => el.textContent.trim() === 'Data Pancake'); if (!b) throw new Error('Nav Data Pancake tidak ada'); b.click(); return true; })()`, true);
    await until(() => js(`document.querySelector('h1')?.textContent === 'Data Pancake'`), 'halaman Data Pancake');
  };
  const tabLabels = () => js(`[...document.querySelectorAll('[role="tab"]')].map(el => el.textContent.trim())`);
  const activeTab = () => js(`document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim() || ''`);
  const headers = () => js(`[...document.querySelectorAll('thead th')].map(el => el.textContent.trim()).filter(Boolean)`);
  const rows = () => js(`[...document.querySelectorAll('tbody tr')].map(tr => [...tr.cells].filter(td => td.getAttribute('aria-hidden') !== 'true').map(td => td.innerText.trim()))`);
  const typeIn = (label, value) => js(`(() => { const input = document.querySelector('input[aria-label="${label}"]'); const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setter.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`, true);

  const STOCK_IN_HEADERS = ['Brand', 'Product note', 'Products', 'Product ID', 'Variant ID', 'Color', 'Size', 'Sellable stock', 'Total quantity', 'Supplier', 'Quantity', 'Date Request'];
  const VARIANT_HEADERS = ['Nama Produk', 'Variant ID', 'Color', 'Size', 'Stock', 'Sellable', 'Total received', 'Brand', 'Source', 'Status Product'];

  await cdp('Runtime.enable');
  await cdp('Network.enable');
  await cdp('Network.setBlockedURLs', { urls: ['https://*'] });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  // 1) Empty state jujur + navigasi + tab.
  await go(`${origin}/`);
  await see('Production Order');
  const nav = await js(`(() => {
    const items = [...document.querySelectorAll('[data-sidebar="sidebar"] button')].map(el => el.textContent.trim());
    const label = [...document.querySelectorAll('[data-sidebar="sidebar"] *')].find(el => el.textContent.trim() === 'Master Data');
    const group = label?.closest('[data-sidebar="group"]');
    return { items, masterData: group ? [...group.querySelectorAll('button')].map(el => el.textContent.trim()) : [] };
  })()`);
  assert.ok(nav.masterData.includes('Data Pancake'), 'Data Pancake harus ada di grup Master Data');
  assert.ok(nav.masterData.includes('Register Product'), 'grup Master Data lain tidak boleh hilang');
  assert.ok(nav.masterData.includes('Register Material'));
  assert.ok(nav.masterData.includes('Contact'));
  assert.equal(await js('window.__pancakeCalls?.pancake_purchases || 0'), 0, 'halaman lain tidak boleh polling Pancake');

  await openPancake();
  assert.deepEqual(await tabLabels(), ['Stock In (0)', 'Produk (0)']);
  assert.equal(await activeTab(), 'Stock In (0)');
  await see('Belum ada data — sinkronisasi belum berjalan.');
  const pageText = await text();
  assert.ok(!pageText.includes('Terakhir sinkron'), 'status sinkron tidak lagi tampil');
  assert.ok(!pageText.includes('Sumber:'), 'label sumber tidak lagi tampil');
  assert.deepEqual(await headers(), STOCK_IN_HEADERS);
  assert.equal((await rows()).length, 1, 'empty state hanya satu baris, tanpa data palsu');

  await clickExact('Produk (0)');
  await until(async () => (await activeTab()) === 'Produk (0)', 'tab Produk aktif');
  await see('Belum ada data — sinkronisasi belum berjalan.');
  assert.deepEqual(await headers(), VARIANT_HEADERS);
  assert.equal((await rows()).length, 1);

  // 2) Data terisi + auto-refresh 30 detik.
  await go(`${origin}/?mode=full`);
  await see('Production Order');
  await openPancake();
  await see('Kemeja Linen');
  assert.deepEqual(await headers(), STOCK_IN_HEADERS);
  const stockRows = await rows();
  assert.equal(stockRows.length, 3, 'satu baris per item penerimaan, bukan per pembelian');
  assert.deepEqual(stockRows[0], [
    'Livou', 'PDFF_CSC-TOP-12_B-04_PRDN', 'Kemeja Linen', 'CSC-TOP-12', 'CSC-TOP-12-LWE-L', 'Olive', 'M', '60', '120', 'PT Kain Jaya', '70', '8 Des 2024',
  ], 'warna & size terpisah, angka apa adanya, tanggal Indonesia ringkas');
  assert.deepEqual(stockRows[1], [
    'Livou', '—', 'Kemeja Linen', 'CSC-TOP-12', 'CSC-TOP-12-LWE-XL', 'Olive', 'L', '50', '120', 'PT Kain Jaya', '50', '8 Des 2024',
  ]);
  assert.deepEqual(stockRows[2], [
    '—', '—', 'Kaos Polos', '—', 'var-3', '—', '—', '—', '—', 'CV Benang', '40', '7 Des 2024',
  ], 'kolom kosong tetap "—", tanggal jatuh ke pancake_inserted_at');

  // Product note utuh (tidak terpotong ellipsis) & Color satu baris.
  const cellFit = await js(`(() => {
    const tds = [...document.querySelectorAll('table tbody tr:first-child td')];
    const note = tds[1], colour = tds[5];
    const probe = el => ({ text: el.innerText.trim(), sw: el.scrollWidth, cw: el.clientWidth, whiteSpace: getComputedStyle(el).whiteSpace });
    const noteRect = note.getBoundingClientRect(), productsRect = tds[2].getBoundingClientRect();
    return { note: probe(note), colour: probe(colour), gapToProducts: productsRect.left - noteRect.right };
  })()`);
  assert.equal(cellFit.note.text, 'PDFF_CSC-TOP-12_B-04_PRDN');
  assert.ok(cellFit.note.sw <= cellFit.note.cw + 1, `Product note tidak boleh terpotong (${cellFit.note.sw} > ${cellFit.note.cw})`);
  assert.equal(cellFit.note.whiteSpace, 'nowrap');
  assert.equal(cellFit.colour.whiteSpace, 'nowrap');
  assert.ok(cellFit.colour.sw <= cellFit.colour.cw + 1, 'Color muat dalam satu baris');
  // Footer langsung menempel di bawah tabel (tanpa jarak kosong).
  const footerGap = await js(`(() => {
    const wrap = document.querySelector('[data-testid="table-scroll"]');
    const footer = document.querySelector('[data-testid="page-footer"]');
    return footer.getBoundingClientRect().top - wrap.getBoundingClientRect().bottom;
  })()`);
  assert.ok(Math.abs(footerGap) <= 1, `footer harus menempel tabel (gap ${footerGap}px)`);
  assert.ok(cellFit.gapToProducts <= 1, `Product note & Products harus menempel (gap ${cellFit.gapToProducts}px)`);

  // Variant ID tampil penuh (CSC-TOP-12-LWE-L), bukan terpotong.
  const variantIdFit = await js(`(() => {
    const td = document.querySelector('table tbody tr:first-child td:nth-child(5)');
    const span = td.querySelector('span');
    return { text: td.innerText.trim(), sw: td.scrollWidth, cw: td.clientWidth, whiteSpace: span ? getComputedStyle(span).whiteSpace : '', spanSw: span?.scrollWidth, spanCw: span?.clientWidth };
  })()`);
  assert.equal(variantIdFit.text, 'CSC-TOP-12-LWE-L');
  assert.ok(variantIdFit.sw <= variantIdFit.cw + 1, `Variant ID tidak boleh terpotong (${variantIdFit.sw} > ${variantIdFit.cw})`);
  assert.equal(variantIdFit.whiteSpace, 'nowrap');

  // Lebar & tipografi: wrapper scroll, tabel min-w, header 13px/h-8, sel 12px.
  const tableLayout = await js(`(() => {
    const table = document.querySelector('table');
    const wrapper = table.closest('[data-testid="table-scroll"]');
    const th = table.querySelector('thead th');
    const td = table.querySelector('tbody td');
    const cs = el => getComputedStyle(el);
    const idCell = table.querySelector('tbody tr td:nth-child(4) span');
    return {
      wrapperOverflowX: cs(wrapper).overflowX,
      wrapperOverflowY: cs(wrapper).overflowY,
      wrapperMaxHeight: cs(wrapper).maxHeight,
      tableMinWidth: cs(table).minWidth,
      tableLayoutStyle: cs(table).tableLayout,
      tableWidth: table.getBoundingClientRect().width,
      headerFontSize: cs(th).fontSize,
      headerHeight: th.getBoundingClientRect().height,
      headerWeight: cs(th).fontWeight,
      headerPosition: cs(th).position,
      headerTop: cs(th).top,
      headerZ: cs(th).zIndex,
      headerBackground: cs(th).backgroundColor,
      bodyFontSize: cs(td).fontSize,
      idFontSize: idCell ? cs(idCell).fontSize : null,
      idWidth: idCell ? idCell.getBoundingClientRect().width : null,
      wrapperFlex: cs(document.querySelector('[data-testid="table-scroll"]')).flex,
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  })()`);
  assert.equal(tableLayout.wrapperOverflowX, 'auto', 'wrapper overflow-x-auto');
  assert.equal(tableLayout.wrapperOverflowY, 'auto', 'wrapper overflow-y-auto');
  assert.equal(tableLayout.wrapperFlex, '1 1 0%', 'wrapper mengisi sisa tinggi (flex-1)');
  assert.equal(tableLayout.tableLayoutStyle, 'auto', 'tabel memakai layout otomatis, bukan table-fixed');
  assert.ok(tableLayout.tableWidth > 600, `tabel punya lebar nyata (${tableLayout.tableWidth}px)`);
  assert.equal(tableLayout.headerFontSize, '13px');
  assert.equal(tableLayout.headerHeight, 32, 'header h-8');
  assert.equal(tableLayout.headerWeight, '400', 'header font-normal');
  assert.equal(tableLayout.headerPosition, 'sticky', 'header tabel sticky');
  assert.equal(tableLayout.headerTop, '0px', 'header menempel di atas');
  assert.ok(Number(tableLayout.headerZ) >= 10, `header di atas sel (z-index ${tableLayout.headerZ})`);
  assert.notEqual(tableLayout.headerBackground, 'rgba(0, 0, 0, 0)', 'latar header solid, bukan transparan');
  assert.equal(tableLayout.bodyFontSize, '12px');
  assert.equal(tableLayout.idFontSize, '12px', 'ID memakai ukuran sel yang sama');
  assert.ok(tableLayout.idWidth <= 113, `Product ID dipotong di dalam kolomnya (${tableLayout.idWidth})`);

  // Font sel seragam: semua td 12px, semua th 13px, tidak ada font mono.
  const fonts = await js(`(() => {
    const cells = [...document.querySelectorAll('tbody td')];
    const heads = [...document.querySelectorAll('thead th')];
    return {
      cellSizes: [...new Set(cells.map(el => getComputedStyle(el).fontSize))],
      headSizes: [...new Set(heads.map(el => getComputedStyle(el).fontSize))],
      families: [...new Set([...cells, ...heads].map(el => getComputedStyle(el).fontFamily))],
    };
  })()`);
  assert.deepEqual(fonts.cellSizes, ['12px'], 'semua sel 12px');
  assert.deepEqual(fonts.headSizes, ['13px'], 'semua header 13px');
  assert.equal(fonts.families.some(family => /mono/i.test(family)), false, `tidak ada font mono (${fonts.families.join(' | ')})`);
  assert.ok(tableLayout.pageOverflow <= 1, `tabel harus discroll di dalam wrapper, bukan melebarkan halaman (overflow ${tableLayout.pageOverflow})`);

  // Pencarian menyaring baris Stock In, dan tanpa hasil tetap jujur.
  await typeIn('Cari item Stock In', 'kaos');
  await until(async () => (await rows()).length === 1, 'filter pencarian Stock In');
  assert.deepEqual((await rows())[0].slice(0, 3), ['—', '—', 'Kaos Polos']);
  await typeIn('Cari item Stock In', 'tidak-ada');
  await see('Tidak ada item yang cocok dengan pencarian');
  await typeIn('Cari item Stock In', '');

  await clickExact('Produk (3)');
  await until(async () => (await activeTab()) === 'Produk (3)', 'tab Produk terisi');
  await see('Kemeja Linen');
  assert.deepEqual(await headers(), VARIANT_HEADERS);
  const variantRows = await rows();
  assert.equal(variantRows.length, 3, 'satu baris per varian, bukan per produk');
  // Kemeja Linen dibuat 5 Des, Kaos Polos 1 Des → Kemeja dulu walau abjadnya
  // belakangan. Urutan = tanggal dibuat produk terbaru dulu.
  assert.deepEqual(variantRows[0], [
    'Kemeja Linen', 'CSC-TOP-12-LWE-L', 'Olive', 'M', '70', '60', '100', 'Livou', 'pancake', 'Published',
  ]);
  assert.deepEqual(variantRows[1], [
    'Kemeja Linen', 'CSC-TOP-12-LWE-XL', '—', 'L', '50', '50', '80', 'Livou', 'pancake', 'Published',
  ]);
  assert.deepEqual(variantRows[2], [
    'Kaos Polos', 'var-3', '—', '—', '15', '—', '—', '—', 'manual', 'Draft',
  ], 'null tetap "—", angka 0 tetap 0, nama produk jatuh ke hasil join');

  // Pencarian tab Produk tidak boleh ikut terhapus oleh pencarian Stock In.
  await typeIn('Cari varian produk', 'kaos');
  await until(async () => (await rows()).length === 1, 'filter pencarian Produk');
  assert.deepEqual((await rows())[0].slice(0, 3), ['Kaos Polos', 'var-3', '—']);
  await typeIn('Cari varian produk', 'tidak-ada');
  await see('Tidak ada varian yang cocok dengan pencarian');
  await typeIn('Cari varian produk', '');
  await until(async () => (await rows()).length === 3, 'filter dibersihkan');

  const before = await js('window.__pancakeCalls.pancake_purchases');
  await clickExact('Stock In (3)');
  assert.ok(before >= 1);
  await delay(31_000);
  const after = await js('window.__pancakeCalls.pancake_purchases');
  assert.ok(after > before, 'halaman harus menyegarkan data sendiri setelah 30 detik');

  // 2b) Paginasi server: 50 → 100 baris per halaman, Next memuat halaman 2.
  const setPageSize = value => js(`(() => { const sel = document.querySelector('select[aria-label="Baris per halaman"]'); const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set; setter.call(sel, ${JSON.stringify(value)}); sel.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`, true);
  const clickNextPage = () => js(`(() => { const b = document.querySelector('button[aria-label="Halaman berikutnya"]'); if (!b || b.disabled) throw new Error('Next tidak bisa diklik'); b.click(); return true; })()`, true);
  const pageState = () => js(`(() => {
    const prev = document.querySelector('button[aria-label="Halaman sebelumnya"]');
    const next = document.querySelector('button[aria-label="Halaman berikutnya"]');
    const page = document.querySelector('[data-testid="page-number"]');
    const select = document.querySelector('select[aria-label="Baris per halaman"]');
    return {
      prevDisabled: prev.disabled,
      nextDisabled: next.disabled,
      pageLabel: page?.getAttribute('aria-label'),
      pageText: page?.textContent.trim(),
      pageSize: select.value,
      options: [...select.options].map(option => option.textContent.trim()),
    };
  })()`);

  await go(`${origin}/?mode=paged`);
  await see('Production Order');
  await openPancake();
  await see('Produk 000');
  assert.deepEqual(await tabLabels(), ['Stock In (120)', 'Produk (338)']);
  assert.equal((await rows()).length, 50, 'default 50 baris per halaman');
  assert.deepEqual(await js('window.__pancakeRanges?.[0]'), [0, 49], 'halaman pertama diminta lewat range(0, 49) ke server');
  await see('Menampilkan 1–50 dari 120 item');
  const firstPage = await pageState();
  assert.equal(firstPage.prevDisabled, true, 'Prev disabled di halaman pertama');
  assert.equal(firstPage.nextDisabled, false);
  assert.equal(firstPage.pageText, '1');
  assert.equal(firstPage.pageSize, '50');
  assert.deepEqual(firstPage.options, ['50 / page', '100 / page']);

  await setPageSize('100');
  await until(async () => (await rows()).length === 100, '100 baris per halaman');
  await see('Menampilkan 1–100 dari 120 item');
  assert.equal((await pageState()).pageSize, '100');

  // Header benar-benar menempel saat digulir, bukan hanya punya kelas sticky.
  const stickyProbe = await js(`(() => {
    const table = document.querySelector('table');
    const wrapper = table.closest('[data-testid="table-scroll"]');
    const th = table.querySelector('thead th');
    const offset = () => th.getBoundingClientRect().top - wrapper.getBoundingClientRect().top;
    const before = offset();
    wrapper.scrollTop = 300;
    const scrolled = wrapper.scrollTop;
    const after = offset();
    wrapper.scrollTop = 0;
    return { before, after, scrolled, wrapperHeight: wrapper.clientHeight, scrollHeight: wrapper.scrollHeight };
  })()`);
  assert.ok(stickyProbe.scrolled > 100, `wadah bisa digulir (${stickyProbe.scrolled})`);
  assert.ok(stickyProbe.scrollHeight > stickyProbe.wrapperHeight);
  assert.ok(Math.abs(stickyProbe.after - stickyProbe.before) < 1, `header tetap menempel saat digulir (${stickyProbe.before} → ${stickyProbe.after})`);

  await clickNextPage();
  await until(async () => (await rows()).length === 20, 'halaman 2 Stock In');
  await see('Menampilkan 101–120 dari 120 item');
  const secondPage = await pageState();
  assert.equal(secondPage.pageText, '2', 'nomor halaman ikut berubah');
  assert.equal(secondPage.pageLabel, 'Halaman 2 dari 2');
  assert.equal(secondPage.nextDisabled, true, 'Next disabled di halaman terakhir');
  assert.equal(secondPage.prevDisabled, false);

  // Tab Produk dipaginasi per BARIS VARIAN (bukan per produk, bukan ikut
  // halaman Stock In); footer menghitung varian.
  await clickExact('Produk (338)');
  await until(async () => (await activeTab()) === 'Produk (338)', 'tab Produk paginasi');
  await until(async () => (await rows()).length === 50, 'Produk default 50 baris');
  await see('Menampilkan 1–50 dari 338 varian');
  await setPageSize('100');
  await until(async () => (await rows()).length === 100, 'Produk 100 baris per halaman');
  await clickNextPage();
  await until(async () => (await rows()).length === 100, 'halaman 2 Produk');
  await see('Menampilkan 101–200 dari 338 varian');
  assert.equal((await pageState()).pageText, '2');

  // Footer paginasi duduk di dasar kartu (bukan sticky) dan tabel mengisi lebar wadah.
  const layoutProbe = await js(`(() => {
    const footer = document.querySelector('[data-testid="page-footer"]');
    const scroll = document.querySelector('[data-testid="table-scroll"]');
    const table = scroll ? scroll.querySelector('table') : null;
    const card = footer ? footer.parentElement : null;
    return {
      footerPosition: footer ? getComputedStyle(footer).position : 'none',
      footerBottom: footer ? footer.getBoundingClientRect().bottom : 0,
      cardBottom: card ? card.getBoundingClientRect().bottom : 0,
      tableWidth: table ? table.getBoundingClientRect().width : 0,
      scrollWidth: scroll ? scroll.clientWidth : 0,
      viewport: window.innerHeight,
    };
  })()`);
  assert.notEqual(layoutProbe.footerPosition, 'sticky', 'footer bukan sticky, tapi anak flex terakhir');
  assert.ok(Math.abs(layoutProbe.footerBottom - layoutProbe.cardBottom) <= 1, `footer menempel di dasar kartu (${layoutProbe.footerBottom} vs ${layoutProbe.cardBottom})`);
  assert.ok(layoutProbe.tableWidth >= layoutProbe.scrollWidth - 1, `tabel mengisi lebar wadah (${layoutProbe.tableWidth} vs ${layoutProbe.scrollWidth})`);
  assert.ok(layoutProbe.cardBottom <= layoutProbe.viewport + 1, 'kartu tidak melewati tinggi layar');

  // 3) Bentuk baris nyata: numeric string, jsonb, singleton sync.
  await go(`${origin}/?mode=live`);
  await see('Production Order');
  await openPancake();
  await see('Alaia Tee');
  const liveRows = await rows();
  assert.deepEqual(liveRows[0], [
    'Livou', 'Kaos katun', 'Alaia Tee', 'LVU-TOP-14', 'LVU-TOP-14-S', 'Two Tone Grey', 'S', '5', '120', 'Lituhayu', '5', '4 Des 2024',
  ], 'numeric string dibaca sebagai angka, kolom kosong tetap "—"');
  await clickExact('Produk (1)');
  await until(async () => (await activeTab()) === 'Produk (1)', 'tab Produk data nyata');
  assert.deepEqual(await headers(), VARIANT_HEADERS);
  const liveVariant = (await rows())[0];
  assert.deepEqual(liveVariant, [
    'Alaia Tee', 'LVU-TOP-14-S', '—', 'S', '5', '5', '12', 'Livou', 'pancake', 'Published',
  ], 'numeric string dibaca sebagai angka, kolom kosong tetap "—"');

  // 3b) Kolom baru belum termigrasi: item Stock In & varian tetap tampil,
  //     kolom baru "—", dan alasannya dikatakan lewat banner.
  await go(`${origin}/?mode=legacy`);
  await see('Production Order');
  await openPancake();
  await see('Kemeja Linen');
  assert.deepEqual(await headers(), STOCK_IN_HEADERS);
  const legacyStock = await rows();
  assert.equal(legacyStock.length, 2, 'item tetap terbaca walau kolom baru belum ada');
  assert.deepEqual(legacyStock[0], [
    '—', '—', 'Kemeja Linen', '—', 'v1', '—', '—', '—', '—', 'PT Kain Jaya', '70', '8 Des 2024',
  ], 'kolom baru yang belum ada tampil "—", kolom lama tetap terbaca');
  assert.deepEqual(legacyStock[1].slice(3, 5), ['—', 'v2']);
  await see('Kolom brand/catatan/ID/warna/size/stok/date request belum ada di tabel salinan item');
  const banner = await js(`(() => { const el = [...document.querySelectorAll('[role="status"]')].find(node => /Kolom brand/.test(node.textContent)); return el ? getComputedStyle(el).backgroundColor : null; })()`);
  assert.ok(banner, 'banner degradasi harus tampil');

  await clickExact('Produk (2)');
  await until(async () => (await activeTab()) === 'Produk (2)', 'tab Produk mode legacy');
  const legacyRows = await rows();
  assert.equal(legacyRows.length, 2, 'varian tetap terbaca walau kolom baru belum ada');
  assert.deepEqual(legacyRows[0], ['Alaia Tee', 'v2', '—', 'M', '2', '—', '—', '—', '—', '—']);
  assert.deepEqual(legacyRows[1], ['Alaia Tee', 'v1', '—', 'S', '5', '—', '—', '—', '—', '—']);
  await see('Kolom stok/brand/status belum ada di tabel salinan');

  // 4) Error sinkronisasi + tabel produk belum ada ditampilkan apa adanya.
  await go(`${origin}/?mode=error`);
  await see('Production Order');
  await openPancake();
  await see('Produk belum bisa dibaca');
  assert.match(await text(), /relation "public\.pancake_products" does not exist/);
  await see('Belum ada data — sinkronisasi belum berjalan.');

  assert.deepEqual(external, [], 'tidak boleh ada permintaan jaringan selain server fixture');
  assert.ok(logged.every(message => !/Uncaught|TypeError|is not a function/.test(message)), `console error: ${logged.join(' | ')}`);
  console.log('Pancake browser fixture passed: nav Master Data, dua tab, empty state jujur, 12 kolom Stock In + 10 kolom Produk, paginasi per varian (50/100), data nyata, dan auto-refresh 30 detik.');
} finally {
  socket?.close();
  await Promise.all(servers.map(server => server.close()));
  if (browser.exitCode === null && browser.pid) {
    const exited = new Promise(resolve => browser.once('exit', resolve));
    browser.kill();
    await exited;
  }
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
}
