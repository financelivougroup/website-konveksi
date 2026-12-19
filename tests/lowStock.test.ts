import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildLowStock, filterLowStockRows, stockBrand, stockKey } from '../src/lib/lowStock.ts';
import type { LowStockSnapshot } from '../src/types/lowStock.ts';

test('setiap tabel Low Stock mulai dari 10 baris, pilihan 10/20/50 dan kembali ke halaman pertama saat ukuran berubah', () => {
  const page = readFileSync(new URL('../src/pages/StockMonitoringPage.tsx', import.meta.url), 'utf8');
  const table = page.slice(page.indexOf('function BrandTable'), page.indexOf('export default function'));
  assert.match(table, /const \[pageSize, setPageSize\] = useState\(10\)/);
  assert.ok(table.includes("className={pageSize > 10 ? '[&>div]:max-h-96' : undefined}"),
    'hanya halaman 20/50 yang membatasi tinggi area gulir tabel');
  assert.match(table, /pageSizes=\{\[10, 20, 50\]\}/);
  assert.match(table, /onPageSizeChange=\{size => \{ setPageSize\(size\); setPage\(1\); \}\}/);
});

const product = { id: 'p', custom_id: 'LVU-01', name: 'Test Shirt', brand_name: 'Livou' };
const variant = { id: 'v', product_id: 'p', display_id: 'LVU-01-BLK-M', sellable: 5,
  fields: [{ name: 'Size', value: 'M' }, { name: 'Colour', value: 'Black' }] };
const work = { id: 'w', source_order_id: 'o', brand: 'Livou', product_id: 'LVU-01',
  variation_id: variant.display_id, warna: 'Black', size: 'M', prod_status: 'PROGRESS' };
const data: LowStockSnapshot = {
  products: [product], variants: [variant], orders: [{ id: 'o', status: 'PULLED' }],
  workOrders: [work], cutting: [{ work_order_id: 'w', total_cutting: 10 }], sewing: [],
};

test('sellable <20 untuk kedua bagian, negatif dan nol valid, null bukan nol', () => {
  for (const workOrders of [[], [work]]) {
    const variants = [20, 0, null, -1, '19', '', 'abc', 21].map((sellable, i) => ({ ...variant, id: String(i), sellable }));
    const result = buildLowStock({ ...data, workOrders, variants });
    const rows = workOrders.length ? result.inProduction : result.waitingProduction;
    assert.deepEqual(rows.map(r => r.sellable), [-1, 0, 19]);
    assert.equal(result.inProduction.length + result.waitingProduction.length, 3);
  }
});

test('hanya Produk Pancake yang lolos supplier: WO dan varian yatim tidak menambah stok', () => {
  assert.deepEqual(buildLowStock({ ...data, products: [] }), { inProduction: [], waitingProduction: [] });
  assert.equal(stockBrand(null, 'CSC-TOP-20'), 'CASSCA');
  assert.equal(stockBrand('  ', 'LVU-01'), 'LIVOU');
  assert.equal(stockBrand('Lain', 'CSC-TOP-20'), null);
  assert.equal(stockBrand(null, 'CSCOTHER'), null);
});

test('identitas lengkap, tanpa wildcard, pemisah aman, bukan nama produk', () => {
  assert.equal(stockKey('Livou', ' A ', 'Dark   Blue', 'M'), stockKey('LIVOU', 'a', 'dark blue', 'm'));
  assert.notEqual(stockKey('Livou', 'a|b', 'c', 'M'), stockKey('Livou', 'a', 'b|c', 'M'));
  assert.equal(stockKey('Livou', 'a', '', 'M'), null);
  for (const change of [{ brand: 'Cassca' }, { product_id: 'X' }, { warna: 'Red' }, { size: 'S' },
    { size: null }, { variation_id: 'OTHER' }, { source_order_id: null }]) {
    assert.equal(buildLowStock({ ...data, workOrders: [{ ...work, ...change }] }).waitingProduction.length, 1);
  }
  assert.equal(buildLowStock({ ...data, workOrders: [{ ...work, variation_id: null }] }).inProduction.length, 1);
});

test('hanya WO aktif, sudah dipotong dan masih ada antrean jahit per WO', () => {
  for (const status of ['DRAFT', 'CANCELLED', 'DUMMY TEST']) {
    assert.equal(buildLowStock({ ...data, orders: [{ id: 'o', status }] }).inProduction.length, 0);
  }
  for (const prod_status of ['FINISHED', 'INVOICED']) {
    assert.equal(buildLowStock({ ...data, workOrders: [{ ...work, prod_status }] }).inProduction.length, 0);
  }
  assert.equal(buildLowStock({ ...data, cutting: [] }).inProduction.length, 0);
  const sewing = [4, 5].map(qty_selesai => ({ work_order_id: 'w', qty_selesai }));
  assert.equal(buildLowStock({ ...data, sewing }).inProduction.length, 1);
  sewing.push({ work_order_id: 'w', qty_selesai: 2 });
  assert.equal(buildLowStock({ ...data, sewing }).waitingProduction.length, 1);
  const result = buildLowStock({ ...data, sewing, workOrders: [work, { ...work, id: 'w2' }],
    cutting: [...data.cutting, { work_order_id: 'w2', total_cutting: 1 }] });
  assert.equal(result.inProduction.length, 1);
  assert.equal(result.inProduction[0].sellable, 5);
});

test('pencarian dan filter produk, warna, size, status stok tidak mengubah daftar asal', () => {
  const rows = buildLowStock(data).inProduction;
  for (const search of ['shirt', 'lvU-01', 'blk-m', 'black', ' M ']) {
    assert.equal(filterLowStockRows(rows, { search }).length, 1);
  }
  for (const filter of [{ product: 'Dress' }, { color: 'Red' }, { size: 'L' }, { stock: 'Habis' }]) {
    assert.equal(filterLowStockRows(rows, filter).length, 0);
  }
  assert.equal(filterLowStockRows(rows, { product: 'Test Shirt', size: 'M', color: 'Black', stock: 'Rendah' }).length, 1);
  assert.equal(rows.length, 1);
});
