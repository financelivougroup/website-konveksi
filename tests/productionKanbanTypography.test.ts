import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

test('Production Kanban scopes dashboard typography around chrome and five read-only lifecycle columns', () => {
  const board = page.slice(page.indexOf('{/* ALL — KANBAN VIEW'), page.indexOf("{orderDialog?.mode === 'create'"));
  assert.match(board, /<div className="production-kanban contents">/);
  assert.match(board, /<Input aria-label="Cari produksi"/);
  assert.match(board, /<KanbanColumn/);
  assert.match(board, /Create New Order/);
  assert.match(board, /productionLifecycleSteps\.map/);
  assert.doesNotMatch(board, /DndContext|DragOverlay/);

  const rule = css.match(/\.production-kanban\s*\{([^}]+)\}/)?.[1];
  assert.ok(rule, 'board-only typography rule exists');
  assert.match(rule, /font-family:\s*inherit\s*;/);
  assert.match(rule, /font-variant-numeric:\s*lining-nums\s*;/);
  assert.match(rule, /font-feature-settings:\s*['"]zero['"]\s+0\s*;/);
});

test('outer cards keep production identifiers verbatim in the shared sans code style', () => {
  const cards = page.slice(page.indexOf('function BoardCardContent'), page.indexOf('// ===== Filter & Sort'));
  assert.doesNotMatch(cards, /font-mono|slashed-zero/);
  assert.match(cards, /className=\{cn\(T_CODE,/);
  assert.match(cards, /title=\{`Kode Produksi Konveksi: \$\{group\.productNote\}`\}>\{group\.productNote\}/);
  assert.match(cards, /title=\{`Kode Produksi Client: \$\{group\.clientProductionCode\}`\}>\{group\.clientProductionCode\}/);
  assert.match(cards, /tabular-nums/);
});

test('kartu kanban memakai 12px, warna teks utama, dan tinggi baris 37px seperti tabel Pancake', () => {
  const cards = page.slice(page.indexOf('function BoardCardContent'), page.indexOf('// ===== Filter & Sort'));
  assert.match(cards, /text-\[12px\] leading-\[18px\] text-foreground/, 'konstanta tipografi 12px + foreground');
  assert.doesNotMatch(cards, /text-\[9px\]|text-\[10px\]|text-\[13px\]|text-\[14px\]/, 'tidak ada ukuran lama di kartu');
  assert.match(page, /bg-card p-3 shadow-none/, 'padding kartu tetap seperti semula (p-3)');
  assert.doesNotMatch(cards, /min-h-\[37px\]/, 'tinggi baris tidak dipaksakan di kartu');
  assert.match(page, /<h2 className="text-\[12px\] font-semibold text-foreground">\{label\}<\/h2>/, 'judul kolom 12px');
});
