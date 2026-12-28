import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import { friendlyError } from '../src/lib/friendlyError.ts';
import { moduleLimit, allowed, routeView, type Access } from '../src/lib/dashboardAccess.ts';
import { activityScope } from '../src/lib/pageActivity.ts';
import { visibleModules, moduleForView } from '../src/data/navigation.ts';
import { formatMonthYearFromYm } from '../src/lib/monthYear.ts';

test('galat kunci rekonsiliasi tetap jelas di form, konfirmasi hapus, dan notifikasi pembayaran', () => {
  const message = 'Transaksi ini sudah direkonsiliasi. Lepas pasangannya dulu di Rekonsiliasi.';
  for (const error of [
    { code: 'P0001', message: 'RECONCILED_LOCKED' }, new Error('RECONCILED_LOCKED'),
    'Gagal update payment #1: RECONCILED_LOCKED', 'RECONCILED_LOCKED Muat ulang pratinjau dan konfirmasi kembali.',
  ]) assert.equal(friendlyError(error), message);
  assert.equal(friendlyError('NOT_RECONCILED_LOCKED'), 'NOT_RECONCILED_LOCKED');
  assert.equal(friendlyError('Cek pembayaran.'), 'Cek pembayaran.');
});

const scopes = {
  'kas-kecil': ['cash_month_balances', 'cash_topups'],
  'mutasi-bank': ['bank_mutation_imports'],
  rekonsiliasi: ['bank_mutation_matches'],
};
for (const [id, entities] of Object.entries(scopes)) {
  test(`${id}: izin menu, halaman, dan log Keuangan`, () => {
    assert.equal(moduleForView(id), 'keuangan');
    for (const path of [`/${id}`, `/${id}/`]) {
      assert.equal(routeView(path, 'production-monitoring'), id);
      assert.equal(allowed({ role: 'staff', rules: { [id]: 'full' } }, routeView(path, 'production-monitoring')), false);
    }
    assert.equal(routeView(`/${id}-lain`, 'contact'), 'contact');
    for (const role of ['owner', 'finance', 'inventory', 'supervisor'] as const) {
      for (const level of ['none', 'view', 'edit', 'full'] as const) {
        const access: Access = { role, rules: { [id]: level } };
        const expected = role === 'owner' ? 'full' : role === 'finance' ? level : 'none';
        assert.equal(moduleLimit(access, id), expected);
        const visible = visibleModules(key => allowed(access, key), false, false);
        assert.equal(visible.some(group => group.items.some(item => item.id === id)), expected !== 'none');
      }
      assert.deepEqual(activityScope(id, role)?.entities, ['owner', 'finance'].includes(role) ? entities : undefined);
    }
  });
}

const source = (path: string) => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
const controls = source('pages/finance/DeskControls.tsx');
const desk = ['pages/PettyCashPage.tsx', 'pages/BankMutationsPage.tsx', 'pages/finance/BankDialogs.tsx', 'pages/finance/CashDialogs.tsx']
  .map(source).join('\n') + controls;

test('halaman Keuangan memakai kontrol dan tabel bersama, bukan bawaan browser', () => {
  assert.doesNotMatch(desk, /type="(date|month|file|number)"/);
  for (const shared of ['AppDatePicker', 'MonthField', 'RupiahInput', 'Upload/FileField', 'Table/ProductionListGrid', 'Table/PageFooter',
    'Table/TableSkeleton', 'LoadError', 'Expense/ExpenseRows']) assert.ok(desk.includes(`from '@/components/${shared}'`), shared);
  assert.doesNotMatch(desk, /Expense belum masuk ledger|dilewati|\{x\.stage\}|\{row\.direction\}/);
});

test('dialog Keuangan memakai kerangka ExpenseDialog dan ExpenseDetail', () => {
  const frame = (path: string) => source(path).match(/className="(flex max-h-\[92dvh\]|shrink-0 (border-b|flex-row)|min-h-0 flex-1 overflow-y-auto)[^"]*"/g) ?? [];
  const own = frame('pages/finance/DeskControls.tsx');
  assert.equal(own.length, 4);
  const shared = [...frame('components/Modals/ExpenseDialog.tsx'), ...frame('components/Expense/ExpenseDetail.tsx')];
  for (const part of own) assert.ok(shared.includes(part), part);
});

test('MonthField menonaktifkan bulan sesudah max, dan tanpa max tidak berubah', () => {
  interface Element { type: unknown; props: Record<string, unknown> }
  const stub = new Proxy({}, { get: (_target, key) => String(key) });
  const exports: Record<string, (props: Record<string, unknown>) => Element> = {};
  const code = ts.transpileModule(source('components/MonthField.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const modules: Record<string, unknown> = {
    'react/jsx-runtime': jsx, react: { useState: (value: unknown) => [typeof value === 'function' ? value() : value, () => {}] },
    '@/lib/monthYear': { formatMonthYearFromYm }, '@/lib/utils': { cn: () => '' },
  };
  vm.runInNewContext(code, { exports, require: (name: string) => modules[name] ?? stub });
  const nodes = (node: unknown): Element[] => Array.isArray(node) ? node.flatMap(nodes)
    : node && typeof node === 'object' && 'props' in node ? [node as Element, ...nodes((node as Element).props.children)] : [];
  const disabled = (props: Record<string, unknown>) => nodes(exports.MonthField({ onChange() {}, ...props }))
    .filter(node => node.type === 'Button' && 'aria-pressed' in node.props && node.props.disabled).map(node => node.props['aria-label']);
  assert.deepEqual(disabled({ value: '2026-10', max: '2026-10' }), ['November 2026', 'Desember 2026']);
  assert.equal(disabled({ value: '2027-01', max: '2026-12' }).length, 12);
  assert.deepEqual(disabled({ value: '2025-12', max: '2026-01' }), []);
  assert.deepEqual(disabled({ value: '2027-01' }), []);
});
