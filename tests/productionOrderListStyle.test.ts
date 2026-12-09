import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('tabel Production Order memakai tipografi dan tinggi baris yang sama dengan tabel Pancake', () => {
  const page = read('src/pages/ProductionMonitoring.tsx');
  assert.match(page, /rowHeight="relaxed"/, 'baris memakai preset relaxed');
  assert.match(page, /bodyTextClass="text-\[12px\] text-foreground"/, 'teks sel 12px mengikuti warna teks utama');

  const table = read('src/components/Table/DataTable.tsx');
  assert.match(table, /relaxed: '\[&_td\]:py-2 \[&_td\]:h-\[37px\]'/, 'preset relaxed = py-2 dan tinggi 37px');
  assert.match(table, /base: bodyTextClass,/, 'ukuran teks sel bisa diatur per halaman');
});

test('roda mouse di atas tabel menggeser horizontal tanpa menyeret scrollbar', () => {
  const scrollArea = read('src/components/reui/data-grid/data-grid-scroll-area.tsx');
  assert.match(scrollArea, /addEventListener\("wheel", onWheel, \{ passive: false \}\)/, 'listener wheel non-passive');
  assert.match(scrollArea, /el\.scrollLeft \+= event\.deltaY/, 'deltaY diteruskan ke scrollLeft');
  assert.match(scrollArea, /if \(!event\.shiftKey && canScrollY\) return/, 'scroll vertikal normal tidak diambil alih');
});

test('tab Cutting di halaman Production Order sudah dihapus dari daftar tab', () => {
  const page = read('src/pages/ProductionMonitoring.tsx');
  const tabs = page.slice(page.indexOf('const tabs: PillTabItem<TabType>[]'), page.indexOf('const activeLogTab'));
  assert.doesNotMatch(tabs, /id: 'cutting'/, 'tab Cutting tidak lagi dirender');
  for (const kept of ["id: 'all'", "id: 'sewing'", "id: 'kancing'", "id: 'finishing'"]) {
    assert.match(tabs, new RegExp(kept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `tab ${kept} tetap ada`);
  }
});
