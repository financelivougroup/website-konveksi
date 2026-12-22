import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Mobile Planning Produksi: tombol Generate Target hitam, tombol Add, ikon
// riwayat satu baris dengan aksi (termasuk di 360px), spacing vertikal rapat,
// dan Kode Produksi Client/Konveksi ditumpuk full width di dialog.
const page = readFileSync(new URL('../src/pages/PlanningProduksiPage.tsx', import.meta.url), 'utf8');

test('Generate Target memakai warna primary hitam, bukan violet', () => {
  assert.doesNotMatch(page, /bg-violet-500|hover:bg-violet-600/, 'tidak ada violet pada tombol Generate Target');
  const generateBlock = page.slice(page.indexOf('onClick={handleGenerate}'), page.indexOf('onClick={openCreate}'));
  assert.match(generateBlock, /className="h-8 px-3\.5 bg-primary hover:bg-primary\/90 disabled:opacity-100"/, 'Generate Target hitam juga saat disabled');
});

test('tombol tambah memakai label Add, bukan Tambah Planning', () => {
  assert.match(page, /<Plus className="w-3\.5 h-3\.5 mr-2" \/> Add/, 'label tombol tambah adalah Add');
  assert.doesNotMatch(page, /<Plus className="w-3\.5 h-3\.5 mr-2" \/> Tambah Planning/, 'label lama sudah hilang');
});

test('ikon riwayat berada satu baris dengan tombol aksi', () => {
  const actions = page.slice(page.indexOf('flex flex-wrap items-center justify-end gap-2'), page.indexOf('{message &&'));
  assert.match(actions, /<ActivityLogButton \/>/, 'ActivityLogButton ada di baris aksi yang sama');
  assert.match(actions, /Generate Target/, 'Generate Target ada di baris yang sama');
  assert.match(actions, /<Plus className="w-3\.5 h-3\.5 mr-2" \/> Add/, 'Add ada di baris yang sama');
  assert.match(page, /<div className="hidden sm:flex items-center ml-auto">/, 'teks bantuan tidak lagi mempertinggi toolbar di mobile');
});

test('spacing vertikal header dan konten rapat', () => {
  assert.match(page, /<div className="flex flex-col gap-2 mb-1">/, 'gap header rapat');
  assert.match(page, /cn\('flex flex-col flex-1 min-h-0 pt-2 pb-3 overflow-hidden', TABLE_TEMPLATE_EDGE_PAD\)/, 'padding vertikal konten rapat');
  assert.match(page, /<div className="shrink-0 flex items-center gap-2 mb-2">/, 'jarak toolbar ke tabel rapat');
});

test('Kode Produksi Client dan Konveksi ditumpuk full width di dialog', () => {
  const codeStart = page.indexOf('<div className="space-y-3">\n              <div>\n                {/* `-trigger`');
  const codePair = page.slice(codeStart, page.indexOf('grid grid-cols-2 gap-3', codeStart));
  assert.match(page, /<div className="space-y-3">\s*<div>\s*\{\/\* `-trigger` mengikuti id yang dipasang AppSelect/, 'pasangan kode memakai stack vertikal, bukan grid dua kolom');
  assert.doesNotMatch(codePair, /grid-cols-2/, 'tidak ada grid dua kolom untuk pasangan kode');
  assert.match(codePair, /Kode Produksi Client[\s\S]*Kode Produksi Konveksi[\s\S]*Terisi otomatis/, 'kedua field berurutan dalam satu stack');
});
