import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { cn } from '../src/lib/utils.ts';
import { PAGE_SIZES, LOG_PAGE_SIZES, DEFAULT_PAGE_SIZE } from '../src/lib/pagination.ts';

interface Element { type: unknown; props: Record<string, unknown> }
function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [element, ...nodes(element.props.children)];
}
function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (node && typeof node === 'object' && 'props' in node) return text((node as Element).props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
const componentStub = new Proxy({}, { get: (_target, key) => String(key) });

/**
 * Render PageFooter ASLI lewat vm.transpileModule (pola tests/expensePage.test.ts):
 * `@/lib/utils` (cn) dan `@/lib/pagination` dimuat asli; `Button` dan ikon lucide
 * di-stub supaya pohon JSX-nya bisa dibaca sebagai struktur, bukan DOM.
 */
function renderFooter(props: Record<string, unknown>) {
  const exports: Record<string, (p: Record<string, unknown>) => Element> = {};
  const fakeReact = {};
  const requireModule = (name: string): unknown => {
    switch (name) {
      case 'react/jsx-runtime': return jsx;
      case 'react': return fakeReact;
      case 'lucide-react': return componentStub;
      case '@/lib/utils': return { cn };
      case '@/lib/pagination': return { PAGE_SIZES, LOG_PAGE_SIZES };
      case '@/components/ui/button': return { Button: 'Button' };
      default: throw new Error(name);
    }
  };
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/Table/PageFooter.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    { exports, require: requireModule },
  );
  return exports.PageFooter(props);
}

function buttonByLabel(tree: unknown, label: string): Element | undefined {
  return nodes(tree).find(node => node.props['aria-label'] === label);
}

test('footer baku: "Menampilkan 1–50 dari N" + nomor halaman ber-test-id + prev nonaktif di halaman 1', () => {
  const tree = renderFooter({ page: 1, pageSize: 50, total: 346, loaded: 50, onPageChange: () => {}, onPageSizeChange: () => {} });
  const full = text(tree);
  assert.match(full, /Menampilkan 1–50 dari 346/);
  const number = nodes(tree).find(node => node.props['data-testid'] === 'page-number');
  assert.ok(number, 'span page-number hadir');
  assert.equal(text(number), '1');
  assert.equal(number.props['aria-label'], 'Halaman 1 dari 7');
  assert.equal(buttonByLabel(tree, 'Halaman sebelumnya')?.props.disabled, true, 'prev disabled di halaman 1');
  assert.notEqual(buttonByLabel(tree, 'Halaman berikutnya')?.props.disabled, true, 'next aktif');
  const select = nodes(tree).find(node => node.type === 'select');
  assert.ok(select, 'select ukuran halaman hadir');
  const options = (select.props.children as unknown[]).flatMap(c => (c && typeof c === 'object' && 'props' in c) ? [c as Element] : []);
  assert.deepEqual(options.map(o => text(o)), ['50 / page', '100 / page', '200 / page']);
  assert.deepEqual([...PAGE_SIZES], [50, 100, 200]);
  assert.equal(DEFAULT_PAGE_SIZE, 50);
});

test('footer halaman terakhir: rentang berakhir di total, next nonaktif', () => {
  const tree = renderFooter({ page: 7, pageSize: 50, total: 346, loaded: 46, onPageChange: () => {}, onPageSizeChange: () => {} });
  assert.match(text(tree), /Menampilkan 301–346 dari 346/);
  assert.equal(buttonByLabel(tree, 'Halaman berikutnya')?.props.disabled, true);
  assert.equal(buttonByLabel(tree, 'Halaman sebelumnya')?.props.disabled, false);
});

test('footer kosong: "Tidak ada" + tidak ada rentang', () => {
  const tree = renderFooter({ page: 1, pageSize: 50, total: 0, onPageChange: () => {}, onPageSizeChange: () => {} });
  assert.match(text(tree), /Tidak ada/);
  assert.doesNotMatch(text(tree), /Menampilkan/);
  assert.equal(buttonByLabel(tree, 'Halaman sebelumnya')?.props.disabled, true);
  assert.equal(buttonByLabel(tree, 'Halaman berikutnya')?.props.disabled, true);
});

test('footer log: ukuran [10,25,50,100] dengan default 10 aktif', () => {
  const tree = renderFooter({
    page: 1, pageSize: 10, total: 95, loaded: 10,
    pageSizes: [...LOG_PAGE_SIZES],
    onPageChange: () => {}, onPageSizeChange: () => {},
  });
  assert.match(text(tree), /Menampilkan 1–10 dari 95/);
  const select = nodes(tree).find(node => node.type === 'select');
  assert.ok(select);
  assert.equal((select.props as Record<string, unknown>).value, 10);
  const options = (select.props.children as unknown[]).flatMap(c => (c && typeof c === 'object' && 'props' in c) ? [c as Element] : []);
  assert.deepEqual(options.map(o => text(o)), ['10 / page', '25 / page', '50 / page', '100 / page']);
});

test('footer dengan unit Pancake (item/varian) tetap persis polanya', () => {
  const tree = renderFooter({ page: 2, pageSize: 50, total: 120, loaded: 50, unit: 'item', onPageChange: () => {}, onPageSizeChange: () => {} });
  assert.match(text(tree), /Menampilkan 51–100 dari 120 item/);
});

test('DataTable tidak lagi memakai ReUI DataGridPagination; footer bersama dipakai di mana-mana', () => {
  const dataTable = readFileSync(new URL('../src/components/Table/DataTable.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(dataTable, /DataGridPagination/, 'DataTable berhenti memakai footer Inggris ReUI');
  assert.match(dataTable, /from '\.\/PageFooter'/);
  assert.match(dataTable, /pageSizes = PAGE_SIZES/);
  const pancake = readFileSync(new URL('../src/pages/PancakeStockPage.tsx', import.meta.url), 'utf8');
  assert.match(pancake, /from '@\/components\/Table\/PageFooter'/, 'Pancake memakai PageFooter bersama');
  assert.doesNotMatch(pancake, /function PageFooter/, 'definisi PageFooter lokal Pancake harus hilang');
  assert.match(pancake, /pageSizes=\{PANCAKE_PAGE_SIZES\}/, 'Pancake tetap menawarkan 50/100');
});

test('tidak ada pemakai komponen Pagination lama (Showing a-b of n)', () => {
  assert.equal(existsSync(new URL('../src/components/Table/Pagination.tsx', import.meta.url)), false, 'Pagination.tsx lama dihapus');
  const logTable = readFileSync(new URL('../src/components/Production/LogTable.tsx', import.meta.url), 'utf8');
  const kanban = readFileSync(new URL('../src/components/Production/KanbanCardDetail.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(logTable, /Table\/Pagination/);
  assert.doesNotMatch(kanban, /Table\/Pagination/);
  assert.match(logTable, /LOG_PAGE_SIZES/);
  assert.match(kanban, /LOG_PAGE_SIZES/);
});
