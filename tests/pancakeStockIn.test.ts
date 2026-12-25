import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  formatStockInDate,
  formatStockInNumber,
  matchesStockInQuery,
  normalizeStockInItems,
  PANCAKE_STOCK_IN_COLUMNS,
  pancakeStockInRowSchema,
  stockInDateKey,
} from '../src/lib/pancakeStockIn.ts';

const purchases = [
  { id: 'pur-1', supplier_name: 'PT Kain Jaya', pancake_inserted_at: '2024-12-01T08:00:00' },
  { id: 'pur-2', supplier_name: 'CV Benang', pancake_inserted_at: '2024-12-09T09:00:00' },
];

const products = [
  { id: 'prd-1', name: 'Kemeja Linen', brand_name: 'Livou', custom_id: 'CSC-TOP-12' },
  { id: 'prd-2', name: 'Kaos Polos', brand_name: null, custom_id: null },
];

const variations = [
  { id: 'var-1', display_id: 'CSC-TOP-12-LWE-L' },
  { id: 'var-2', display_id: 'CSC-TOP-12-LWE-XL' },
  { id: 'var-3', display_id: null, barcode: null },
];

const rows = [
  {
    id: 'it-1', purchase_id: 'pur-1', product_id: 'prd-1', variation_id: 'var-1',
    product_name: 'Kemeja Linen', brand_name: 'Livou', product_note: 'PDFF_CSC-TOP-12_B-04_PRDN',
    colour: 'Olive', size: 'M', sellable: '60.0000', purchase_total_quantity: '120.0000',
    quantity: '70.0000', date_request: '2024-12-07', pancake_inserted_at: '2024-12-08T10:00:00',
  },
  {
    id: 'it-2', purchase_id: 'pur-1', product_id: 'prd-1', variation_id: 'var-2',
    product_name: 'Kemeja Linen', colour: null, size: null, sellable: null,
    purchase_total_quantity: null, quantity: '50.0000', date_request: '2024-12-07',
    pancake_inserted_at: '2024-12-08T10:00:00',
  },
  {
    id: 'it-3', purchase_id: 'pur-2', product_id: 'prd-2', variation_id: 'var-3',
    product_name: 'Kaos Polos', quantity: null, date_request: null,
    pancake_inserted_at: '2024-12-09T09:00:00',
  },
];

const build = (items: Record<string, unknown>[], limit = 200) =>
  normalizeStockInItems({ items, purchases, products, variations }, limit);

test('tab Stock In punya 12 header dengan urutan yang disepakati', () => {
  assert.deepEqual(PANCAKE_STOCK_IN_COLUMNS, [
    'Brand', 'Product note', 'Products', 'Product ID',    'Variant ID', 'Color', 'Size',
    'Sellable stock', 'Total quantity', 'Supplier', 'Quantity', 'Date Request',
  ]);
  assert.equal(new Set(PANCAKE_STOCK_IN_COLUMNS).size, 12);
  assert.ok(!PANCAKE_STOCK_IN_COLUMNS.includes('Variation information' as never));
});

test('satu baris = satu item, warna dan size dari kolom terpisah', () => {
  const items = build(rows);
  assert.equal(items.length, 3, 'tiga item jadi tiga baris, bukan satu pembelian bergabung');
  const first = items.find(item => item.id === 'it-1');
  assert.ok(first);
  assert.equal(first.colour, 'Olive');
  assert.equal(first.size, 'M');
  assert.equal(first.productNote, 'PDFF_CSC-TOP-12_B-04_PRDN');
  assert.equal(first.supplier, 'PT Kain Jaya');
  assert.equal(first.totalQuantity, 120);

  const second = items.find(item => item.id === 'it-2');
  assert.ok(second);
  assert.equal(second.colour, null, 'warna kosong tetap null — bukan dirangkai dari variation_fields');
  assert.equal(second.size, null);
  assert.equal(second.brand, 'Livou', 'brand jatuh ke produk ter-join');
  assert.equal(second.productNote, null, 'catatan kosong tidak diisi nama produk');
});

test('Product ID memakai custom_id, Variant ID memakai display_id (bukan UUID)', () => {
  const items = build(rows);
  const first = items.find(item => item.id === 'it-1');
  const second = items.find(item => item.id === 'it-2');
  const third = items.find(item => item.id === 'it-3');
  assert.ok(first && second && third);
  assert.equal(first.productId, 'CSC-TOP-12');
  assert.equal(first.variationId, 'CSC-TOP-12-LWE-L');
  assert.equal(second.variationId, 'CSC-TOP-12-LWE-XL');
  assert.equal(third.productId, null, 'produk tanpa custom_id tidak menampilkan UUID');
  assert.equal(third.variationId, 'var-3', 'UUID hanya dipakai bila display_id dan barcode kosong');
});

test('product_note hanya dibaca dari kolom catatan, bukan nama produk', () => {
  const [item] = normalizeStockInItems({
    items: [{ id: 'x', product_name: 'Kemeja Linen', note_purchase: 'PDFF_X_B-04', quantity: 1 }],
  }, 10);
  assert.equal(item.productNote, 'PDFF_X_B-04', 'alias note_purchase masih diterima');

  const [plain] = normalizeStockInItems({ items: [{ id: 'y', product_name: 'Kemeja Linen', quantity: 1 }] }, 10);
  assert.equal(plain.productNote, null);
});

test('urutan date_request terbaru dulu, cadangan pancake_inserted_at, lalu nama produk', () => {
  const items = build(rows);
  assert.deepEqual(items.map(item => item.id), ['it-3', 'it-1', 'it-2']);
  assert.equal(stockInDateKey(items[0]), '2024-12-09T09:00:00');
  assert.equal(stockInDateKey(items[1]), '2024-12-07');

  // Dua item dengan tanggal sama diurutkan nama produk A–Z.
  const tied = normalizeStockInItems({
    items: [
      { id: 'b', product_name: 'Zebra', date_request: '2024-12-07', quantity: 1 },
      { id: 'a', product_name: 'Anak', date_request: '2024-12-07', quantity: 1 },
    ],
  }, 200);
  assert.deepEqual(tied.map(item => item.id), ['a', 'b']);

  // Tanpa tanggal sama sekali → paling akhir, bukan dianggap baru.
  const undated = normalizeStockInItems({
    items: [
      { id: 'none', product_name: 'Tanpa Tanggal', quantity: 1 },
      { id: 'old', product_name: 'Lama', date_request: '2024-01-01', quantity: 1 },
    ],
  }, 200);
  assert.deepEqual(undated.map(item => item.id), ['old', 'none']);
});

test('angka memakai titik ribuan; null jadi "—", 0 tetap 0', () => {
  assert.equal(formatStockInNumber(null), '—');
  assert.equal(formatStockInNumber(0), '0');
  assert.equal(formatStockInNumber(120), '120');
  assert.equal(formatStockInNumber(1250), '1.250');
  assert.equal(formatStockInNumber(5.5), '5,5');
  const items = build(rows);
  const second = items.find(item => item.id === 'it-2');
  assert.ok(second);
  assert.equal(second.sellable, null);
  assert.equal(second.totalQuantity, null);
  assert.equal(formatStockInNumber(second.quantity), '50');
});

test('tanggal Indonesia ringkas tanpa jam dan tanpa geser zona waktu', () => {
  assert.equal(formatStockInDate('2024-12-07'), '7 Des 2024');
  assert.equal(formatStockInDate('2024-12-07T23:30:00.000Z'), '7 Des 2024');
  assert.equal(formatStockInDate('2024-08-01T00:00:00'), '1 Agu 2024');
  assert.equal(formatStockInDate('2024-05-31'), '31 Mei 2024');
  assert.equal(formatStockInDate(null), '—');
  assert.equal(formatStockInDate('bukan-tanggal'), '—');
});

test('pembatasan baris halaman berlaku setelah pengurutan', () => {
  const many = Array.from({ length: 60 }, (_, index) => ({
    id: `it-${index}`,
    product_name: `Produk ${index}`,
    date_request: `2024-01-${String((index % 28) + 1).padStart(2, '0')}`,
    quantity: 1,
  }));
  assert.equal(normalizeStockInItems({ items: many }, 50).length, 50);
});

test('pencarian mencocokkan brand, produk, ID, warna, size, supplier, dan tanggal', () => {
  const items = build(rows);
  const first = items.find(item => item.id === 'it-1');
  assert.ok(first);
  assert.equal(matchesStockInQuery(first, ''), true);
  assert.equal(matchesStockInQuery(first, 'livou'), true);
  assert.equal(matchesStockInQuery(first, 'olive'), true);
  assert.equal(matchesStockInQuery(first, 'CSC-TOP-12-LWE-L'), true);
  assert.equal(matchesStockInQuery(first, 'kain jaya'), true);
  assert.equal(matchesStockInQuery(first, '7 des 2024'), true);
  assert.equal(matchesStockInQuery(first, 'tidak-ada'), false);
});

test('schema menolak baris yang kehilangan kolom angka', () => {
  const items = build(rows);
  assert.doesNotThrow(() => items.forEach(item => pancakeStockInRowSchema.parse(item)));
  const broken = { ...items[0] } as Record<string, unknown>;
  delete broken.sellable;
  assert.throws(() => pancakeStockInRowSchema.parse(broken));
});

test('header kedua tabel sticky dan wadah scroll mengisi sisa tinggi halaman', () => {
  const page = readFileSync(new URL('../src/pages/PancakeStockPage.tsx', import.meta.url), 'utf8');
  const th = /const TABLE_TH = '([^']+)'/.exec(page)?.[1] ?? '';
  assert.match(th, /sticky/, 'header harus position sticky');
  assert.match(th, /top-0/, 'header menempel di atas');
  assert.match(th, /z-10/, 'header di atas sel');
  assert.match(th, /bg-background/, 'latar header solid');
  assert.equal((page.match(/TABLE_TH/g) ?? []).length >= 2, true);
  assert.equal((page.match(/data-testid="table-scroll"/g) ?? []).length, 2, 'kedua tabel punya wadah scroll');
  assert.match(page, /min-h-0 flex-1 overflow-auto/, 'wadah scroll mengisi tinggi tersisa');
  assert.match(page, /flex h-full min-h-0 flex-1 flex-col/, 'halaman mengisi tinggi layar');
  assert.doesNotMatch(page, /max-h-\[60vh\]/, 'tinggi tabel tidak dibatasi 60vh');
});
