import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Pin lebar kolom Expense (Item / Nama Barang / Vendor) dan perilaku
 * truncate-nya — dibaca langsung dari sumber `ExpensePage.tsx` (pola
 * source-string seperti `sidebarSamplingLayout.test.ts`), supaya regresi
 * lebar tidak lolos hanya karena tabel masih ter-render.
 *
 * Konteks bug asal: Item 130px dengan badge `whitespace-nowrap` tanpa batas
 * — label nyata seperti `FULL TIME | FINISHING PRODUKSI` (30 char) meluber
 * menimpa Nama Barang. Nama Barang 200px dengan `max-w-[200px]` yang tidak
 * ikut membesar saat kolom dilebarkan.
 */

const src = readFileSync(new URL('../src/pages/ExpensePage.tsx', import.meta.url), 'utf8');

/** Ambil blok definisi satu kolom dari `expenseColumns` berdasarkan key-nya. */
function columnBlock(key: string): string {
  const start = src.indexOf(`key: '${key}'`);
  assert.notEqual(start, -1, `kolom ${key} ditemukan di ExpensePage`);
  // Blok kolom berakhir di penutup objek berikutnya pada indentasi kolom (`\n    },`).
  const end = src.indexOf('\n    },', start);
  assert.notEqual(end, -1, `blok kolom ${key} punya akhir`);
  return src.slice(start, end);
}

function widthOf(block: string): number {
  const match = block.match(/width: '(\d+)px'/);
  assert.ok(match, 'blok kolom punya width px');
  return Number(match[1]);
}

test('kolom Item 260px dan badge-nya terpotong di batas sel dengan title penuh', () => {
  const block = columnBlock('itemName');
  assert.equal(widthOf(block), 260);
  // Badge Item tetap itemName (makna data tidak berubah), tetap uppercase,
  // dan kini truncate — bukan badge nowrap polos yang meluber.
  assert.match(block, /<SoftBadge value=\{row\.itemName as string\} tone="item" uppercase truncate \/>/);
});

test('SoftBadge yang truncate memakai max-w-full + title penuh', () => {
  assert.match(src, /title=\{truncate \? value : undefined\}/);
  assert.match(src, /truncate && 'max-w-full truncate'/);
});

test('kolom Nama Barang 320px dan max-w selnya mengikuti lebar kolom (bukan 200px lama)', () => {
  const block = columnBlock('namaBarang');
  const width = widthOf(block);
  assert.equal(width, 320);
  // Angka max-w di render HARUS sama dengan lebar kolom — pin kesetaraan ini,
  // bukan dua angka terpisah, supaya pelebaran kolom tidak tertinggal.
  const maxW = block.match(/max-w-\[(\d+)px\]/);
  assert.ok(maxW, 'render Nama Barang punya max-w px');
  assert.equal(Number(maxW[1]), width);
  assert.doesNotMatch(block, /max-w-\[200px\]/);
  // Tetap truncate di batas kolomnya sendiri dengan title penuh, dan tetap
  // menampilkan namaBarang (makna data tidak berubah).
  assert.match(block, /block max-w-\[320px\] truncate/);
  assert.match(block, /title=\{namaBarang\}/);
  assert.match(block, /\{namaBarang\}/);
});

test('kolom Vendor / Karyawan 180px dan badge-nya truncate agar nama panjang tidak terpotong diam-diam', () => {
  const block = columnBlock('vendorName');
  assert.equal(widthOf(block), 180);
  assert.match(block, /<SoftBadge value=\{row\.vendorName as string\} tone="vendor" truncate \/>/);
});

test('tidak ada sisa lebar lama pada ketiga kolom', () => {
  assert.doesNotMatch(columnBlock('itemName'), /width: '130px'/);
  assert.doesNotMatch(columnBlock('namaBarang'), /width: '200px'/);
  assert.doesNotMatch(columnBlock('vendorName'), /width: '160px'/);
});
