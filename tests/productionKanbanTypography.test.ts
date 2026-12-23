import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

test('Production Order scopes List styling to all lifecycle tables, including embedded creation', () => {
  const detail = readFileSync(new URL('../src/components/Production/KanbanCardDetail.tsx', import.meta.url), 'utf8');
  const create = readFileSync(new URL('../src/components/Production/CreateOrderDetail.tsx', import.meta.url), 'utf8');
  assert.match(create, /<KanbanCardDetail[\s\S]*?newContent=\{orderEntry\}/);
  const section = detail.match(/<section aria-label="Konten lifecycle"[^>]*production-order-tables[\s\S]*?<\/section>/)?.[0];
  assert.ok(section);
  for (const slot of ['newContent', 'costingContent', 'receiveContent', 'preparationContent', 'cuttingContent', 'variationColumns', 'historyColumns', 'OrderLifecycleResult']) {
    assert.ok(section.includes(slot), slot);
  }
  assert.equal(section.match(/<DataTable\s+variant="plain"\s+fillTemplate/g)?.length, 2);
  assert.match(css, /\.production-order-tables table th\s*\{[^}]*h-10[^}]*font-medium[^}]*normal-case/);
  assert.match(css, /\.production-order-tables table tbody td\s*\{[^}]*h-\[37px\][^}]*px-3 py-2/);
});

test('unsaved Create New Order renders two panes without the identity aside or duplicate headings', () => {
  const create = readFileSync(new URL('../src/components/Production/CreateOrderDetail.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(create, /Identitas produksi/, 'no identity/photo pane while the order is unsaved');
  const creation = create.slice(create.indexOf(') : ('), create.indexOf('<AlertDialog'));
  assert.match(creation, /grid-cols-1/);
  assert.match(creation, /data-order-toolbar/);
  assert.equal(creation.match(/Create New Order/g)?.length, 1, 'single heading');
  assert.match(create, /aria-label=\{discussionOpen \? 'Sembunyikan diskusi' : 'Buka diskusi'\}/);
  assert.equal(creation.match(/\{discussionButton\}/g)?.length, 1, 'toolbar action keeps the discussion toggle');
  assert.match(creation, /\{discussionOpen && <section aria-label="Diskusi produksi"/);
  assert.match(creation, /\{orderEntry\}/);
});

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
  const codes = cards.match(/<dl\b[\s\S]*?<\/dl>/)?.[0];
  assert.ok(codes, 'production code list');
  assert.match(codes, /className=\{cn\(T_CODE, CARD_TEXT,/);
  assert.match(codes, /\[overflow-wrap:anywhere\]|break-all|wrap-anywhere/);
  assert.doesNotMatch(codes, /truncate|line-clamp-|text-ellipsis|whitespace-nowrap|overflow-hidden/);
  assert.match(codes, /<dt[^>]*\buppercase\b[^>]*>Kode Konveksi<\/dt>\s*<dd[^>]*title=\{`Kode Produksi Konveksi: \$\{group\.productNote\}`\}>\{group\.productNote\}<\/dd>/);
  assert.match(codes, /\{group\.clientProductionCode && <div>\s*<dt[^>]*\buppercase\b[^>]*>Kode Client<\/dt>\s*<dd[^>]*title=\{`Kode Produksi Client: \$\{group\.clientProductionCode\}`\}>\{group\.clientProductionCode\}<\/dd>\s*<\/div>\}/);
  assert.match(cards, /tabular-nums/);
});

test('kartu kanban memakai 12px, warna teks utama, dan tinggi baris 37px seperti tabel Pancake', () => {
  const cards = page.slice(page.indexOf('function BoardCardContent'), page.indexOf('// ===== Filter & Sort'));
  assert.match(cards, /text-\[12px\] leading-\[18px\] text-foreground/, 'konstanta tipografi 12px + foreground');
  assert.doesNotMatch(cards.replace(/<dt\b[^>]*>/g, '').replaceAll('whitespace-nowrap text-[10px] leading-4 tracking-tight', ''), /text-\[9px\]|text-\[10px\]|text-\[13px\]|text-\[14px\]/, 'tidak ada ukuran lama di kartu');
  assert.match(page, /bg-card p-3 shadow-none/, 'padding kartu tetap seperti semula (p-3)');
  assert.doesNotMatch(cards, /min-h-\[37px\]/, 'tinggi baris tidak dipaksakan di kartu');
  assert.match(page, /<h2 className="text-\[12px\] font-semibold text-foreground">\{label\}<\/h2>/, 'judul kolom 12px');
});
