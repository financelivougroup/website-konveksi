import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Mobile Planning Produksi: tombol Generate Target hitam, tombol Add, ikon
// riwayat satu baris dengan aksi (termasuk di 360px), spacing vertikal rapat,
// dan Kode Produksi Client/Konveksi ditumpuk full width di dialog.
const page = readFileSync(new URL('../src/pages/PlanningProduksiPage.tsx', import.meta.url), 'utf8');

const header = page.slice(page.indexOf('<PageHeader title="Planning Produksi"'), page.indexOf('</PageHeader>'));

test('Generate Target memakai warna primary hitam, bukan violet', () => {
  assert.doesNotMatch(page, /bg-violet-500|hover:bg-violet-600/, 'tidak ada violet pada tombol Generate Target');
  assert.match(header, /className="disabled:opacity-100"/, 'Generate Target hitam juga saat disabled');
  assert.doesNotMatch(header, /variant=/, 'kedua tombol memakai varian utama');
});

test('tombol tambah memakai label Add, bukan Tambah Planning', () => {
  assert.match(header, /<Plus \/>Add<\/Button>/, 'label tombol tambah adalah Add');
  assert.doesNotMatch(page, /<Plus \/>Tambah/, 'label lama tidak kembali');
});

test('ikon riwayat berada satu baris dengan tombol aksi', () => {
  // Keduanya satu kelompok di PageHeader, jadi turun baris bersama-sama di HP.
  const shared = readFileSync(new URL('../src/components/Layout/PageHeader.tsx', import.meta.url), 'utf8');
  assert.match(shared, /<div className="flex items-center gap-2">\s*\{children\}\s*<ActivityLogButton \/>\s*<\/div>/);
  assert.match(header, /Generate Target/);
  assert.doesNotMatch(page, /Centang planning dulu untuk generate target/, 'tidak ada teks bantuan di toolbar');
});

test('spacing vertikal header dan konten rapat', () => {
  assert.match(page, /<div className="shrink-0 px-3 pt-2">\s*<TabsList/, 'tab segaris dengan tabel');
  assert.match(page, /cn\('flex flex-col flex-1 min-h-0 pt-2 pb-3 overflow-hidden', TABLE_TEMPLATE_EDGE_PAD\)/, 'padding vertikal konten rapat');
  assert.match(page, /<div className="shrink-0 flex flex-wrap items-center gap-2 mb-2">\s*<div className="relative w-full min-w-0 md:flex-1 md:max-w-xs">/, 'kotak cari selebar layar di HP');
});

test('Kode Produksi Client dan Konveksi ditumpuk full width di dialog', () => {
  const codeStart = page.indexOf('<div className="space-y-3">\n              <div>\n                {/* `-trigger`');
  const codePair = page.slice(codeStart, page.indexOf('grid grid-cols-2 gap-3', codeStart));
  assert.match(page, /<div className="space-y-3">\s*<div>\s*\{\/\* `-trigger` mengikuti id yang dipasang AppSelect/, 'pasangan kode memakai stack vertikal, bukan grid dua kolom');
  assert.doesNotMatch(codePair, /grid-cols-2/, 'tidak ada grid dua kolom untuk pasangan kode');
  assert.match(codePair, /Kode Produksi Client[\s\S]*Kode Produksi Konveksi[\s\S]*Terisi otomatis/, 'kedua field berurutan dalam satu stack');
});
