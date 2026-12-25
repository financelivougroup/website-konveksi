import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Lebar kolom Expense (Item / Nama Barang / Vendor) dan pemotongan teksnya,
 * dibaca dari sumber `ExpensePage.tsx`.
 *
 * Bug asal: Item 130px tanpa batas, sehingga label nyata seperti
 * `FULL TIME | FINISHING PRODUKSI` meluber menimpa Nama Barang.
 */

const src = readFileSync(new URL('../src/pages/ExpensePage.tsx', import.meta.url), 'utf8');

const table = src.slice(src.indexOf('const expenseColumns'));

/** Definisi satu kolom dari `expenseColumns`: satu baris per kolom teks. */
function column(key: string): string {
  const line = table.split('\n').find(text => text.includes(`key: '${key}', label:`));
  assert.ok(line, `kolom ${key} ditemukan di ExpensePage`);
  return line;
}

test('kolom teks memakai textCell: terpotong di batas kolom dengan isi penuh di title', () => {
  const cell = src.slice(src.indexOf('const textCell'), src.indexOf('const moneyCell'));
  assert.match(cell, /title=\{value\}/);
  assert.match(cell, /block max-w-full truncate/, 'batasnya lebar kolom, bukan angka px tersendiri');
  for (const key of ['mainCategoryName', 'subCategoryName', 'itemName', 'namaBarang', 'vendorName', 'flowTransaction', 'pic']) {
    assert.match(column(key), new RegExp(`render: textCell\\('${key}'`), key);
  }
});

test('Item, Nama Barang, dan Vendor cukup lebar untuk label nyata', () => {
  assert.match(column('itemName'), /width: '260px'/);
  assert.match(column('itemName'), /'uppercase'/, 'Item tetap kapital semua');
  assert.match(column('namaBarang'), /width: '320px'/);
  assert.match(column('vendorName'), /width: '180px'/);
});

test('warna hanya untuk Tahap, bukan untuk kategori atau vendor', () => {
  assert.equal((src.match(/softBadgeClass\(/g) ?? []).length, 1);
  assert.match(src, /softBadgeClass\(stageTones\[request\?\.stage \?\? 'POSTED'\]\)/);
});
