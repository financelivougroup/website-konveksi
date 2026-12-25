import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  COLOUR_FIELD_NAMES,
  formatVariantNumber,
  formatVariantText,
  isMissingColumnError,
  matchesVariantQuery,
  normalizeVariants,
  PANCAKE_VARIANT_COLUMNS,
  pancakeVariantSchema,
  productStatusLabel,
  SIZE_FIELD_NAMES,
  variationFieldValue,
} from '../src/lib/pancakeVariants.ts';

const products = [
  { id: 'pr1', name: 'Alaia Tee', brand_name: 'Livou', source: 'pancake', status_product: 'published', pancake_inserted_at: '2026-12-08T09:00:00' },
  { id: 'pr2', name: 'Kaos Polos', brand_name: null, source: 'manual', status_product: 'draft', pancake_inserted_at: '2026-11-02T09:00:00' },
];

const variations = [
  { id: 'v1', product_id: 'pr1', product_name: 'Alaia Tee', fields: [{ name: 'Colour', value: 'Two Tone Grey' }, { name: 'Size', value: 'M' }], stock: '5.0000', sellable: 3, total_received: '10.0000' },
  { id: 'v2', product_id: 'pr1', product_name: 'Alaia Tee', fields: [{ name: 'Size', value: 'L' }], stock: 0, sellable: null, total_received: null },
  { id: 'v3', product_id: 'pr2', product_name: null, fields: [], stock: null, sellable: null, total_received: null },
];

const pageSource = readFileSync(new URL('../src/pages/PancakeStockPage.tsx', import.meta.url), 'utf8');
const serviceSource = readFileSync(new URL('../src/services/pancake.ts', import.meta.url), 'utf8');

test('tab Produk punya 10 header tepat dengan urutan yang disepakati', () => {
  assert.deepEqual(PANCAKE_VARIANT_COLUMNS, [
    'Nama Produk', 'Variant ID', 'Color', 'Size', 'Stock',
    'Sellable', 'Total received', 'Brand', 'Source', 'Status Product',
  ]);
  assert.equal(PANCAKE_VARIANT_COLUMNS.includes('Warna' as never), false, 'header bernama Color, bukan Warna');
  assert.equal(PANCAKE_VARIANT_COLUMNS.length, 10);
  assert.equal(new Set(PANCAKE_VARIANT_COLUMNS).size, 10, 'tidak ada header kembar');
});

test('kolom gabungan & kolom angka yang dihapus tidak muncul lagi di UI maupun service', () => {
  const forbidden = ['Variation information', 'Incoming', 'Shipping', 'Pending', 'Returning'];
  for (const label of forbidden) {
    assert.equal(PANCAKE_VARIANT_COLUMNS.includes(label as never), false, `header ${label} harus hilang`);
    assert.equal(pageSource.includes(label), false, `halaman masih menyebut ${label}`);
  }
  // Service tidak boleh lagi memilih kolom yang dihapus dari pancake_variations.
  assert.doesNotMatch(serviceSource, /\b(incoming|shipping|pending_shipment|returning)\b/);
  assert.match(serviceSource, /VARIATION_COLUMNS = '[^']*stock,sellable,total_received/);
});

test('halaman merender header dari daftar kolom, bukan susunan lepas', () => {
  assert.match(pageSource, /PANCAKE_VARIANT_COLUMNS\.map\(column =>/);
  assert.match(pageSource, /colSpan=\{VARIANT_COLUMN_COUNT\}/);
});

test('status sinkron & label sumber tidak lagi tampil; footer menyebut varian', () => {
  assert.doesNotMatch(pageSource, /Sumber:/, 'label "Sumber: salinan Pancake POS" harus hilang');
  assert.doesNotMatch(pageSource, /Terakhir sinkron/, 'badge umur sinkron harus hilang');
  assert.doesNotMatch(pageSource, /varian di halaman ini/, 'hitungan "N varian di halaman ini" harus hilang');
  assert.match(pageSource, /unit="varian"/, 'footer menghitung baris varian');
  assert.equal((pageSource.match(/<Table className="w-full min-w-\[1120px\] text-\[12px\]">/g) ?? []).length, 2, 'kedua tabel mengisi lebar dan melebar saat sempit');
  assert.doesNotMatch(pageSource, /table-fixed/, 'table-fixed memampatkan kolom kanan dan harus dibuang');
  assert.equal((pageSource.match(/'w-\[1%\] whitespace-nowrap text-right'/g) ?? []).length, 6, 'judul enam kolom jumlah ikut rata kanan');
  assert.equal((pageSource.match(/className=\{TABLE_NUM\}/g) ?? []).length, 6, 'isi enam kolom jumlah rata kanan');
  assert.doesNotMatch(pageSource, /item di halaman ini/, 'hitungan "N item di halaman ini" harus hilang');
  assert.doesNotMatch(pageSource, /varian cocok/, 'hitungan di samping search Produk harus hilang');
});

test('footer paginasi menempel di dasar kartu tanpa ruang kosong', () => {
  // Footer kini komponen bersama PageFooter (dulu definisi lokal di halaman ini);
  // testid + kelasnya tinggal di komponen bersama, halaman hanya memakainya.
  const sharedFooter = readFileSync(new URL('../src/components/Table/PageFooter.tsx', import.meta.url), 'utf8');
  assert.match(sharedFooter, /data-testid="page-footer"/);
  const footer = /data-testid="page-footer"\s+className=\{cn\(\s*'([^']+)'/.exec(sharedFooter)?.[1] ?? '';
  assert.match(footer, /shrink-0/, 'footer tidak ikut menyusut/menggantung');
  assert.match(footer, /bg-background/, 'latar footer solid supaya baris tidak tembus');
  assert.doesNotMatch(footer, /mt-auto/, 'mt-auto meninggalkan ruang kosong di atas footer');
  assert.match(pageSource, /from '@\/components\/Table\/PageFooter'/, 'halaman memakai PageFooter bersama');
  assert.match(pageSource, /pageSizes=\{PANCAKE_PAGE_SIZES\}/, 'Pancake tetap 50/100 per halaman');
  assert.match(pageSource, /flex h-full min-h-0 flex-1 flex-col/, 'halaman mengisi tinggi layar');
  assert.match(pageSource, /min-h-0 flex-1 flex-col">\s*<div data-testid="table-scroll"/, 'tabel dan footer satu kolom flex tanpa gap');
});

test('Product note & Variant ID utuh, Color/Size satu baris, font sel seragam', () => {
  const noteCell = /[^\n]*item\.productNote[^\n]*/.exec(pageSource)?.[0] ?? '';
  assert.ok(noteCell !== '', 'sel Product note harus ada');
  assert.doesNotMatch(noteCell, /truncate/, 'Product note tidak boleh dipotong ellipsis');
  assert.match(noteCell, /TABLE_TD/, 'sel memakai TABLE_TD (nowrap global)');
  assert.match(pageSource, /const TABLE_TD = 'px-3 py-2 align-middle text-\[12px\] whitespace-nowrap'/, 'semua sel nowrap + padding seimbang');
  assert.match(pageSource, /'Product note': 'w-\[1%\] whitespace-nowrap'/, 'Product note selebar isinya, bukan sisa ruang');

  const monoId = /function MonoId[\s\S]*?\n\}/.exec(pageSource)?.[0] ?? '';
  assert.ok(monoId !== '', 'komponen ID harus ada');
  assert.doesNotMatch(monoId, /truncate/, 'Variant ID tidak boleh dipotong ellipsis');
  assert.match(monoId, /whitespace-nowrap/);
  const variantIdCell = /[^\n]*title=\{variant\.id\}[^\n]*/.exec(pageSource)?.[0] ?? '';
  assert.doesNotMatch(variantIdCell, /truncate/, 'Variant ID tab Produk tampil penuh');

  assert.match(pageSource, /Color: 'w-\[1%\] whitespace-nowrap'/, 'Color selebar isi dan tidak membungkus');
  assert.equal((pageSource.match(/Size: 'w-\[1%\] whitespace-nowrap'/g) ?? []).length, 2, 'Size selebar isi, tidak memampatkan');
  assert.equal((pageSource.match(/px-3 py-2 align-middle text-\[12px\] whitespace-nowrap/g) ?? []).length, 1, 'sel: padding seimbang, nowrap, py-2');

  const tables = pageSource.match(/<Table[\s\S]*?<\/Table>/g) ?? [];
  assert.equal(tables.length, 2, 'dua tabel (Stock In & Produk)');
  for (const table of tables) {
    assert.doesNotMatch(table, /font-mono/, 'kolom ID memakai font yang sama dengan sel lain');
    assert.doesNotMatch(table, /text-\[11px\]/, 'semua sel tabel 12px');
    assert.doesNotMatch(table, /tabular-nums/, 'angka tidak memakai tabular-nums');
  }
  assert.doesNotMatch(pageSource, /font-mono/);
});

test('satu halaman = 50 baris varian walau data 338 varian', () => {
  const products338 = Array.from({ length: 338 }, (_, index) => ({
    id: `p${index}`,
    name: `Produk ${index}`,
    pancake_inserted_at: `2026-01-${String((index % 28) + 1).padStart(2, '0')}T00:00:00`,
  }));
  const variations338 = products338.map((product, index) => ({
    id: `v${index}`,
    product_id: product.id,
    product_name: product.name,
    fields: [{ name: 'Size', value: 'M' }],
  }));
  const page1 = normalizeVariants(variations338, products338, 50);
  assert.equal(page1.length, 50, 'halaman 1 berisi 50 varian, bukan semua varian produk');
  assert.equal(new Set(page1.map(row => row.id)).size, 50);
  // Server meminta range + count per baris varian, dan total halaman = 338.
  assert.match(serviceSource, /readVariantPage/);
  assert.match(serviceSource, /range,\n\s+isNull: 'deleted_at',/);
  assert.match(serviceSource, /total: variantRead\.total/);
  assert.match(serviceSource, /products: \{ \.\.\.productPage, total: variantRead\.total/);
});

test('warna dan size diambil dari fields terpisah, bukan dirangkai', () => {
  assert.deepEqual(COLOUR_FIELD_NAMES, ['colour', 'color', 'warna']);
  assert.deepEqual(SIZE_FIELD_NAMES, ['size', 'ukuran']);

  const [first, second, third] = normalizeVariants(variations, products, 200);
  assert.equal(first.colour, 'Two Tone Grey');
  assert.equal(first.size, 'M');
  assert.equal(second.colour, null, 'varian tanpa field Colour tidak mewarisi warna varian lain');
  assert.equal(second.size, 'L');
  assert.equal(third.colour, null);
  assert.equal(third.size, null);
  assert.equal('information' in first, false, 'tidak ada lagi kolom gabungan');
});

test('ejaan field Colour/Color/Warna dan Size/Ukuran sama-sama diterima', () => {
  assert.equal(variationFieldValue([{ name: 'Color', value: 'Olive' }], COLOUR_FIELD_NAMES), 'Olive');
  assert.equal(variationFieldValue([{ name: 'Warna', value: 'Hitam' }], COLOUR_FIELD_NAMES), 'Hitam');
  assert.equal(variationFieldValue([{ name: 'Ukuran', value: 'XL' }], SIZE_FIELD_NAMES), 'XL');
  assert.equal(variationFieldValue([{ name: 'colour', value: '  Navy  ' }], COLOUR_FIELD_NAMES), 'Navy');
  // Bentuk peta objek juga diterima.
  assert.equal(variationFieldValue({ Colour: 'Maroon', Size: 'L' }, COLOUR_FIELD_NAMES), 'Maroon');
  // Field tanpa nilai / nama lain / bukan daftar → null, bukan tebakan.
  assert.equal(variationFieldValue([{ name: 'Colour', value: '' }], COLOUR_FIELD_NAMES), null);
  assert.equal(variationFieldValue([{ name: 'Material', value: 'Cotton' }], COLOUR_FIELD_NAMES), null);
  assert.equal(variationFieldValue(null, COLOUR_FIELD_NAMES), null);
  assert.equal(variationFieldValue('Olive', COLOUR_FIELD_NAMES), null);
});

test('kolom kosong tampil "—", angka 0 tetap 0', () => {
  assert.equal(formatVariantText(null), '—');
  assert.equal(formatVariantText('Olive'), 'Olive');
  assert.equal(formatVariantNumber(null), '—');
  assert.equal(formatVariantNumber(0), '0');
  assert.equal(formatVariantNumber(5), '5');
  assert.equal(formatVariantNumber(1250), '1.250');
  assert.equal(formatVariantNumber(12.5), '12,5');
});

test('status hanya Published/Draft yang dikenal; nilai lain tampil apa adanya', () => {
  assert.equal(productStatusLabel('published'), 'Published');
  assert.equal(productStatusLabel('DRAFT'), 'Draft');
  assert.equal(productStatusLabel('arsip'), 'arsip');
  assert.equal(productStatusLabel(null), null);
});

test('satu baris = satu varian, produk di-join dan nama diambil dari product_name', () => {
  const rows = normalizeVariants(variations, products, 200);
  assert.equal(rows.length, 3, 'tiga varian menjadi tiga baris, bukan dua produk');

  assert.deepEqual(rows[0], {
    id: 'v1',
    productId: 'pr1',
    productName: 'Alaia Tee',
    colour: 'Two Tone Grey',
    size: 'M',
    stock: 5,
    sellable: 3,
    totalReceived: 10,
    brand: 'Livou',
    source: 'pancake',
    status: 'published',
  });
  assert.equal(rows[1].stock, 0, 'stok 0 bukan null');
  assert.equal(rows[1].sellable, null, 'kolom kosong tidak diubah menjadi 0');
  assert.equal(rows[1].totalReceived, null);

  // Nama produk diambil dari hasil join saat product_name varian kosong.
  assert.equal(rows[2].productName, 'Kaos Polos');
  assert.equal(rows[2].brand, null);
  assert.equal(rows[2].status, 'draft');

  // Setiap baris lolos schema service (zod), termasuk kolom angka nullable.
  for (const row of rows) assert.equal(pancakeVariantSchema.safeParse(row).success, true);
});

test('urutan: produk terbaru dulu, lalu warna & size A–Z, dibatasi 200', () => {
  const rows = normalizeVariants(variations, products, 200);
  assert.deepEqual(
    rows.map(row => `${row.productName}/${row.colour ?? '—'}/${row.size ?? '—'}`),
    ['Alaia Tee/Two Tone Grey/M', 'Alaia Tee/—/L', 'Kaos Polos/—/—'],
  );
  assert.equal(normalizeVariants(variations, products, 2).length, 2, 'batas baris dihormati');

  // Warna sama → size menentukan; kosong selalu di belakang.
  const sameColour = normalizeVariants([
    { id: 'b', product_id: 'pr1', fields: [{ name: 'Colour', value: 'Olive' }, { name: 'Size', value: 'XL' }] },
    { id: 'a', product_id: 'pr1', fields: [{ name: 'Colour', value: 'Olive' }, { name: 'Size', value: 'M' }] },
    { id: 'n', product_id: 'pr1', fields: [] },
  ], products, 200);
  assert.deepEqual(sameColour.map(row => row.id), ['a', 'b', 'n']);

  const many = Array.from({ length: 250 }, (_, index) => ({
    id: `v${index}`,
    product_id: 'pr1',
    product_name: 'Alaia Tee',
    fields: [{ name: 'Size', value: String(index) }],
  }));
  assert.equal(normalizeVariants(many, products, 200).length, 200);
});

test('urutan mengikuti tanggal produk dibuat (terbaru dulu), bukan abjad nama', () => {
  const dated = [
    { id: 'a', name: 'Astra Shirt', pancake_inserted_at: '2025-01-10T00:00:00' },
    { id: 'z', name: 'Zeta Hoodie', pancake_inserted_at: '2026-06-01T09:30:00' },
    { id: 'n', name: 'Tanpa Tanggal', pancake_inserted_at: null },
  ];
  const rows = normalizeVariants([
    { id: 'va', product_id: 'a', fields: [] },
    { id: 'vz', product_id: 'z', fields: [] },
    { id: 'vn', product_id: 'n', fields: [] },
  ], dated, 200);
  assert.deepEqual(rows.map(row => row.productName), ['Zeta Hoodie', 'Astra Shirt', 'Tanpa Tanggal'], 'produk tanpa tanggal diletakkan paling akhir');
});

test('varian tanpa produk ter-join tetap tampil dengan kolom brand/source/status kosong', () => {
  const [row] = normalizeVariants(
    [{ id: 'v9', product_id: 'hilang', product_name: 'Produk Yatim', fields: null }],
    products,
    200,
  );
  assert.equal(row.productName, 'Produk Yatim');
  assert.equal(row.colour, null);
  assert.equal(row.size, null);
  assert.equal(row.brand, null);
  assert.equal(row.source, null);
  assert.equal(row.status, null);
});

test('schema menolak baris yang kehilangan kolom wajib atau membawa kolom lama', () => {
  const [row] = normalizeVariants(variations, products, 200);
  const withoutStock: Record<string, unknown> = { ...row };
  delete withoutStock.stock;
  assert.equal(pancakeVariantSchema.safeParse(withoutStock).success, false);
  assert.equal(pancakeVariantSchema.safeParse({ ...row, stock: '5' }).success, false, 'angka harus number, bukan string');

  const withoutSize: Record<string, unknown> = { ...row };
  delete withoutSize.size;
  assert.equal(pancakeVariantSchema.safeParse(withoutSize).success, false, 'size wajib ada (boleh null)');

  assert.equal(
    pancakeVariantSchema.safeParse({ ...row, incoming: 2 }).success,
    false,
    'kolom angka yang dihapus tidak lagi diterima',
  );
});

test('hanya galat kolom belum ada yang memicu pembacaan ulang tanpa kolom baru', () => {
  assert.equal(isMissingColumnError('column pancake_variations.stock does not exist'), true);
  assert.equal(isMissingColumnError("Could not find the 'stock' column of 'pancake_variations' in the schema cache"), true);
  assert.equal(isMissingColumnError('relation "public.pancake_variations" does not exist'), false, 'tabel hilang bukan sekadar kolom kurang');
  assert.equal(isMissingColumnError('permission denied for table pancake_variations'), false);
  assert.equal(isMissingColumnError('fetch failed'), false);
});

test('pencarian mencocokkan nama, ID, warna, size, brand, source, dan status', () => {
  const [first, , third] = normalizeVariants(variations, products, 200);
  assert.equal(matchesVariantQuery(first, ''), true);
  assert.equal(matchesVariantQuery(first, 'alaia'), true);
  assert.equal(matchesVariantQuery(first, 'v1'), true);
  assert.equal(matchesVariantQuery(first, 'two tone'), true, 'warna ikut dicari');
  assert.equal(matchesVariantQuery(first, 'm'), true, 'size ikut dicari');
  assert.equal(matchesVariantQuery(first, 'livou'), true);
  assert.equal(matchesVariantQuery(first, 'pancake'), true, 'source ikut dicari');
  assert.equal(matchesVariantQuery(first, 'published'), true);
  assert.equal(matchesVariantQuery(first, 'variation information'), false, 'istilah kolom lama tidak lagi dicari');
  assert.equal(matchesVariantQuery(first, 'kaos'), false);
  assert.equal(matchesVariantQuery(third, 'draft'), true);
});
