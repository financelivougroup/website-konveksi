import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { detailPanelTitle } from '../src/lib/detailPanel.ts';

const source = readFileSync(new URL('../src/components/Panel/DetailPanel.tsx', import.meta.url), 'utf8');

test('judul panel tidak pernah memakai #undefined saat baris kosong', () => {
  assert.equal(detailPanelTitle('Expense', null, false), 'Expense \u2014 Detail');
  assert.equal(detailPanelTitle('Target Jahit', { id: 7 }, false), 'Target Jahit \u2014 #7');
  assert.equal(detailPanelTitle('Target Jahit', { id: 7, nama: 'Arief' }, false), 'Target Jahit \u2014 Arief');
  assert.equal(detailPanelTitle('Expense', null, true), 'Add New Expense');
  assert.doesNotMatch(source, /`#\$\{row\?\.id\}`/, 'tidak ada fallback template #undefined');
});

test('panel tertutup tidak dapat difokus dan tersembunyi dari pembaca layar', () => {
  assert.match(source, /role="dialog"/);
  assert.match(source, /aria-modal="true"/);
  assert.match(source, /aria-labelledby="detail-panel-title"/);
  assert.match(source, /aria-hidden=\{!open\}/);
  assert.match(source, /inert=\{!open\}/);
  assert.match(source, /<h2 id="detail-panel-title"/);
});

test('fokus pindah ke panel saat dibuka, kembali saat ditutup, dan Escape menutup', () => {
  assert.match(source, /useRef<HTMLButtonElement>\(null\)/);
  assert.match(source, /previouslyFocused\.current = document\.activeElement/);
  assert.match(source, /closeButtonRef\.current\?\.focus\(\)/);
  assert.match(source, /previouslyFocused\.current\?\.focus\(\)/);
  assert.match(source, /event\.key === 'Escape'/);
  assert.match(source, /aria-label="Tutup panel"/);
});
