import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { formatCurrency } from '../src/lib/utils.ts';
import * as expenseList from '../src/lib/expenseList.ts';
import * as approval from '../src/lib/expenseApproval.ts';
import * as totals from '../src/lib/expenseTotals.ts';
import * as expenseLib from '../src/lib/expenseEntries.ts';
import * as selectionLib from '../src/lib/expenseCategorySelection.ts';
import * as expenseCategories from '../src/lib/expenseCategories.ts';
import type { ExpenseCategory } from '../src/lib/expenseCategories.ts';

const cat = (id: number, level: ExpenseCategory['level'], parentId: number | null, name: string): ExpenseCategory => ({
  id, level, parentId, name, sortOrder: id, isActive: true,
});

const categories: ExpenseCategory[] = [
  cat(1, 'type', null, 'EXPENSE'),
  cat(2, 'type', null, 'PURCHASE'),
  cat(3, 'main', 1, 'MANPOWER'),
  cat(4, 'sub', 3, 'SALARY'),
  cat(5, 'item', 4, 'Full Time | Tailor'),
  cat(6, 'main', 2, 'PRODUCTION'),
  cat(7, 'sub', 6, 'SEWING'),
  cat(8, 'item', 7, 'Mesin'),
];

test('legacy NO DIVISION trail infers category type and IDs without guessing', () => {
  const legacy = selectionLib.selectionFromEntry(categories, {
    categoryId: null, itemId: null, typeName: 'NO DIVISION',
    mainCategoryName: 'MANPOWER', subCategoryName: 'SALARY', itemName: 'Full Time | Tailor',
  });
  assert.deepEqual(legacy, { typeId: 1, mainId: 3, subId: 4, itemId: 5 });
  assert.deepEqual(selectionLib.selectionNames(categories, legacy), {
    typeName: 'EXPENSE', mainCategoryName: 'MANPOWER',
    subCategoryName: 'SALARY', itemName: 'Full Time | Tailor',
  });

  // Item ID alone is a complete trail back to Type/Main/Sub.
  assert.deepEqual(selectionLib.selectionFromEntry(categories, { categoryId: null, itemId: 5 }), legacy);
  // A known Type remains authoritative; it must not silently cross to another branch.
  assert.deepEqual(selectionLib.selectionFromNames(categories, ['PURCHASE', 'MANPOWER', 'SALARY', 'Full Time | Tailor']),
    selectionLib.EMPTY_SELECTION);
});

test('an ambiguous trail is rejected instead of mapped to the first match', () => {
  const duplicateTrail = [
    ...categories,
    cat(20, 'main', 1, 'SHARED'), cat(21, 'sub', 20, 'S'), cat(22, 'item', 21, 'I'),
    cat(23, 'main', 2, 'SHARED'), cat(24, 'sub', 23, 'S'), cat(25, 'item', 24, 'I'),
  ];
  assert.deepEqual(
    selectionLib.selectionFromNames(duplicateTrail, ['NO DIVISION', 'SHARED', 'S', 'I']),
    selectionLib.EMPTY_SELECTION,
  );
  // Naming a known Type disambiguates the exact branch.
  assert.deepEqual(
    selectionLib.selectionFromNames(duplicateTrail, ['PURCHASE', 'SHARED', 'S', 'I']),
    { typeId: 2, mainId: 23, subId: 24, itemId: 25 },
  );
});

test('hidden Division lets Main Category drive the cascade and derives its Type', () => {
  const components: Record<string, (props: Record<string, unknown>) => Element> = {};
  const code = ts.transpileModule(
    readFileSync(new URL('../src/components/ExpenseCategoryCascade.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
  ).outputText;
  vm.runInNewContext(code, {
    exports: components,
    require: (name: string) => {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return { useMemo: (factory: () => unknown) => factory() };
      if (name === '@/components/AppSelect') return { AppSelect: 'AppSelect' };
      if (name === '@/lib/expenseCategories') return expenseCategories;
      throw new Error(name);
    },
  });
  const changes: unknown[] = [];
  const tree = components.ExpenseCategoryCascade({
    rows: [...categories, cat(20, 'main', 1, 'SHARED'), cat(21, 'main', 2, 'SHARED')],
    value: selectionLib.EMPTY_SELECTION,
    onChange: (next: unknown) => changes.push(next),
    hiddenLevels: ['type'],
  });
  const selects = nodes(tree).filter((node) => node.type === 'AppSelect');
  assert.deepEqual(selects.map((node) => node.props.label), ['Main Category', 'Sub Category', 'Item']);
  const main = selects[0];
  assert.equal(main.props.disabled, false);
  assert.deepEqual((main.props.options as Array<{ label: string }>).map((option) => option.label), [
    'MANPOWER', 'SHARED · EXPENSE', 'PRODUCTION', 'SHARED · PURCHASE',
  ]);
  (main.props.onValueChange as (value: string) => void)('6');
  const change = changes[0] as Record<string, unknown>;
  assert.deepEqual({ ...change }, { typeId: 2, mainId: 6, subId: null, itemId: null });
});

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

function dialogHarness() {
  const states: unknown[] = [];
  let cursor = 0;
  const calls: unknown[][] = [];
  const formFields: Record<string, string> = {
    date: '2026-12-22', goods: 'Kain', invoiceNumber: 'INV-9',
  };
  const stub = new Proxy({}, { get: (_target, key) => String(key) });
  const components: Record<string, (props: Record<string, unknown>) => Element> = {};
  const code = ts.transpileModule(
    readFileSync(new URL('../src/components/Expense/ExpenseRequestDialog.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
  ).outputText;
  vm.runInNewContext(code, {
    exports: components,
    FormData: class {
      get(key: string) { return formFields[key] ?? ''; }
    },
    require: (name: string) => {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return {
        useState(initial: unknown) {
          const index = cursor++;
          if (!(index in states)) states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
          return [states[index], (next: unknown) => { states[index] = typeof next === 'function' ? (next as (v: unknown) => unknown)(states[index]) : next; }];
        },
        useRef(initial: unknown) { return { current: initial }; },
      };
      if (name === '@/lib/utils') return { formatCurrency, randomUuid: () => 'test-id' };
      if (name === '@/lib/expenseList') return expenseList;
      if (name === '@/lib/expenseApproval') return approval;
      if (name === '@/lib/expenseTotals') return totals;
      if (name === '@/lib/expenseEntries') return expenseLib;
      if (name === '@/lib/expenseCategorySelection') return selectionLib;
      if (name === '@/components/selectOptions') return { toOptions: (values: string[]) => values.map((value) => ({ value, label: value })) };
      if (name === '@/services/expenseApprovals') return {
        submitApproval: (...args: unknown[]) => calls.push(['submit', ...args]),
        reviseApproval: (...args: unknown[]) => calls.push(['revise', ...args]),
      };
      if (name === '@/services/vendors') return {};
      if (name.startsWith('@/')) return stub;
      throw new Error(name);
    },
  });
  const render = (props: Record<string, unknown>) => {
    cursor = 0;
    return components.ExpenseRequestDialog(props);
  };
  return { render, calls, formFields };
}

const vendors = [
  { id: 10, nama: 'Toko Kain Makmur', status: 'Aktif' },
  { id: 11, nama: 'Kouji', status: 'Aktif' },
];
const staffs = [{ id: 1, nama: 'Arief Budiman' }, { id: 2, nama: 'Suwati' }];

test('option A groups the form in three sections with Harga per Item and Subtotal in Pembayaran & invoice', () => {
  const h = dialogHarness();
  const tree = h.render({
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  });
  const body = text(tree);
  assert.doesNotMatch(body, /Division/);

  const sections = nodes(tree).filter((node) => typeof node.props.title === 'string');
  assert.deepEqual(sections.map((node) => node.props.title), [
    'Pengajuan & penerima', 'Kategori & rincian barang', 'Pembayaran & invoice',
  ]);
  const goods = sections.find((node) => node.props.title === 'Kategori & rincian barang')!;
  const payment = sections.find((node) => node.props.title === 'Pembayaran & invoice')!;
  assert.doesNotMatch(text(goods), /Harga per Item|Subtotal/);
  assert.match(text(payment), /Harga per Item \(IDR\)/);
  assert.match(text(payment), /Subtotal/);
  assert.match(text(payment), /Ongkir \+ Admin.*Discount\/Cashback/);
  assert.match(text(payment), /Payment Type.*Flow Transaction/);

  const cascade = nodes(tree).find((node) => node.props.idPrefix === 'request-category')!;
  assert.deepEqual([...(cascade.props.hiddenLevels as string[])], ['type']);
  assert.equal(cascade.props.labels, undefined, 'Division label is not rendered');

  const payee = nodes(tree).find((node) => node.props.id === 'request-payee')!;
  assert.deepEqual((payee.props.vendors as typeof vendors).map((v) => v.nama), ['Toko Kain Makmur', 'Kouji']);
  assert.deepEqual((payee.props.staffs as typeof staffs).map((s) => s.nama), ['Arief Budiman', 'Suwati']);
  assert.equal(JSON.stringify(payee.props.staffs).includes(' · '), false, 'Karyawan labels are names only');
});

test('new request submits inferred category IDs, vendor master ID, and staff ID separately', async () => {
  const h = dialogHarness();
  let tree = h.render({
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  });
  const cascade = nodes(tree).find((node) => node.props.idPrefix === 'request-category')!;
  // Main/Sub/Item dipilih langsung tanpa Division; Type diturunkan dari trail.
  (cascade.props.onChange as (value: unknown) => void)({ typeId: null, mainId: 3, subId: 4, itemId: 5 });
  const payee = nodes(tree).find((node) => node.props.id === 'request-payee')!;
  (payee.props.onChange as (value: unknown) => void)({ kind: 'vendor', id: 10, nama: 'Toko Kain Makmur' });
  const price = nodes(tree).find((node) => node.props.id === 'request-price')!;
  (price.props.onChange as (e: unknown) => void)({ target: { value: '10000' } });
  tree = h.render({
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  });
  const form = nodes(tree).find((node) => node.type === 'form')!;
  await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, nativeEvent: { submitter: null } });
  assert.equal(h.calls.length, 1);
  const [kind, input] = h.calls[0] as [string, { payload: Record<string, unknown>; transactionType: string }];
  assert.equal(kind, 'submit');
  assert.equal(input.payload.type_name, 'EXPENSE');
  assert.equal(input.payload.main_category_name, 'MANPOWER');
  assert.equal(input.payload.sub_category_name, 'SALARY');
  assert.equal(input.payload.item_name, 'Full Time | Tailor');
  assert.equal(input.payload.category_id, 4);
  assert.equal(input.payload.item_id, 5);
  assert.equal(input.payload.vendor_id, 10);
  assert.equal(input.payload.vendor_name, 'Toko Kain Makmur');
  assert.equal(input.payload.staff_id, null);

  // Karyawan memakai id dan nama dari daftar karyawan, bukan vendor.
  const second = dialogHarness();
  let staffTree = second.render({
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  });
  const staffCascade = nodes(staffTree).find((node) => node.props.idPrefix === 'request-category')!;
  (staffCascade.props.onChange as (value: unknown) => void)({ typeId: null, mainId: 3, subId: 4, itemId: 5 });
  const staffPayee = nodes(staffTree).find((node) => node.props.id === 'request-payee')!;
  (staffPayee.props.onChange as (value: unknown) => void)({ kind: 'staff', id: 2, nama: 'Suwati' });
  const staffPrice = nodes(staffTree).find((node) => node.props.id === 'request-price')!;
  (staffPrice.props.onChange as (e: unknown) => void)({ target: { value: '10000' } });
  staffTree = second.render({
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  });
  const staffForm = nodes(staffTree).find((node) => node.type === 'form')!;
  await (staffForm.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, nativeEvent: { submitter: null } });
  const [, staffInput] = second.calls[0] as [string, { payload: Record<string, unknown> }];
  assert.equal(staffInput.payload.staff_id, 2);
  assert.equal(staffInput.payload.vendor_id, null);
  assert.equal(staffInput.payload.vendor_name, 'Suwati');
});

test('editing a legacy NO DIVISION request restores the trail and keeps the saved vendor', async () => {
  const h = dialogHarness();
  const request = {
    stage: 'REVISION', id: 'existing', transactionType: 'Expense', paymentType: 'Fully Paid',
    invoiceName: 'saved.pdf', paymentName: null, requestNo: 'EXP-2026-0001',
    payload: {
      entry_date: '2026-12-22', category_id: null, item_id: null,
      type_name: 'NO DIVISION', main_category_name: 'MANPOWER', sub_category_name: 'SALARY',
      item_name: 'Full Time | Tailor', category_path: 'NO DIVISION › MANPOWER › SALARY › Full Time | Tailor',
      vendor_id: null, staff_id: null, vendor_name: 'Toko Lama', nama_barang: 'Kain', note: '',
      pic: 'Admin Lokal', quantity: 2, unit_price: 5000, shipping_admin: 0, discount_cashback: 0,
      flow_transaction: 'REIMBURSEMENT',
    },
    createdAt: '2026-12-22T00:00:00Z', createdBy: 'Admin Lokal', creatorId: 'self',
    expenseId: null, reason: null, revision: 1,
  };
  const tree = h.render({
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, request, onClose() {}, onSubmitted() {},
  });
  const cascade = nodes(tree).find((node) => node.props.idPrefix === 'request-category')!;
  assert.deepEqual(cascade.props.value, { typeId: 1, mainId: 3, subId: 4, itemId: 5 });
  const payee = nodes(tree).find((node) => node.props.id === 'request-payee')!;
  assert.equal(payee.props.value, null);
  assert.equal(payee.props.fallbackLabel, 'Toko Lama');

  const form = nodes(tree).find((node) => node.type === 'form')!;
  await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, nativeEvent: { submitter: { getAttribute: () => null } } });
  assert.equal(h.calls.length, 1);
  const [kind, row, input] = h.calls[0] as [string, unknown, { payload: Record<string, unknown> }];
  assert.equal(kind, 'revise');
  assert.equal(row, request);
  assert.equal(input.payload.type_name, 'EXPENSE');
  assert.equal(input.payload.main_category_name, 'MANPOWER');
  assert.equal(input.payload.sub_category_name, 'SALARY');
  assert.equal(input.payload.item_name, 'Full Time | Tailor');
  assert.equal(input.payload.category_id, 4);
  assert.equal(input.payload.item_id, 5);
  assert.equal(input.payload.vendor_id, null);
  assert.equal(input.payload.vendor_name, 'Toko Lama');
});
