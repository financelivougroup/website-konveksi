import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/pages/TargetJahitPage.tsx', import.meta.url), 'utf8');

test('toolbar Target Jahit membungkus di mobile sehingga kotak cari tidak menciut', () => {
  assert.match(page, /<div className="flex flex-wrap items-center gap-2 mb-3">/);
  // Di HP kotak cari mendapat barisnya sendiri, tombol lain di bawahnya.
  assert.match(page, /<div className="relative w-full min-w-0 md:flex-1 md:max-w-xs">/);
  assert.doesNotMatch(page, /<div className="flex items-center gap-2 mb-3">\s*<div className="relative flex-1 max-w-xs">/);
});

test('tidak ada tulisan jumlah di antara toolbar dan tabel', () => {
  assert.doesNotMatch(page, /\} target jahit<|\} product note belum jahit</);
  assert.match(page, /<ExportButton onClick=\{handleExport\} \/>\s*\{canDelete && selectedRows\.size > 0 && \([\s\S]{0,260}?\)\}\s*<\/div>\s*<div className=\{TABLE_TEMPLATE_WRAPPER\}>/, 'tabel langsung di bawah toolbar');
});
