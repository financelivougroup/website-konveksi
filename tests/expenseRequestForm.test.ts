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
  cat(9, 'sub', 6, 'CUTTING'),
  cat(10, 'sub', 6, 'FINISHING'),
  cat(11, 'item', 9, 'Pisau Potong'),
  cat(12, 'item', 10, 'Setrika'),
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
      if (name === '@/components/AppDatePicker') return { AppDatePicker: 'AppDatePicker' };
      if (name === '@/lib/expenseList') return expenseList;
      if (name === '@/lib/expenseCategories') return expenseCategories;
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

function fieldLabels(root: unknown): string[] {
  return nodes(root)
    .filter((node) => typeof node.props.label === 'string')
    .map((node) => node.props.label as string);
}
function optionLabels(node: Element | undefined): string[] {
  if (!node) throw new Error('select tidak ditemukan');
  const options = node.props.options as Array<{ label: string }>;
  return Array.from(options, (option) => option.label);
}
function selectById(tree: unknown, id: string): Element {
  const node = nodes(tree).find((child) => child.props.id === id);
  if (!node) throw new Error(`select ${id} tidak ditemukan`);
  return node;
}
function pick(tree: unknown, id: string, value: string) {
  (selectById(tree, id).props.onValueChange as (next: string) => void)(value);
}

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
  const application = sections.find((node) => node.props.title === 'Pengajuan & penerima')!;
  const goods = sections.find((node) => node.props.title === 'Kategori & rincian barang')!;
  const payment = sections.find((node) => node.props.title === 'Pembayaran & invoice')!;

  assert.deepEqual(fieldLabels(application), ['Date', 'Type', 'Jenis', 'PIC', 'Penerima']);
  assert.deepEqual(fieldLabels(goods), [
    'Main Category', 'Sub Category', 'Item', 'Nama Barang', 'Quantity',
    'Satuan', 'Konversi', 'Qty Hasil Konversi',
  ]);
  assert.deepEqual(fieldLabels(payment), [
    'Harga per Item (IDR)', 'Subtotal', 'Ongkir + Admin', 'Discount/Cashback',
    'Payment Type', 'Flow Transaction', 'Attachment Invoice',
  ]);
  assert.match(text(payment), /Ongkir|Discount|Grand Total|Rp/);

  const main = selectById(tree, 'request-category-main');
  assert.equal(main.props.placeholder, 'Pilih Main Category…');
  assert.deepEqual(optionLabels(main), ['PRODUCTION']);
  const sub = selectById(tree, 'request-category-sub');
  assert.equal(sub.props.placeholder, 'Pilih Main Category dulu');
  assert.equal(sub.props.disabled, true);
  const item = selectById(tree, 'request-category-item');
  assert.equal(item.props.placeholder, 'Pilih Sub Category dulu');
  assert.equal(item.props.disabled, true);

  const payee = nodes(tree).find((node) => node.props.id === 'request-payee')!;
  assert.deepEqual((payee.props.vendors as typeof vendors).map((v) => v.nama), ['Toko Kain Makmur', 'Kouji']);
  assert.deepEqual((payee.props.staffs as typeof staffs).map((s) => s.nama), ['Arief Budiman', 'Suwati']);
  assert.equal(JSON.stringify(payee.props.staffs).includes(' · '), false, 'Karyawan labels are names only');
});

test('new request submits inferred category IDs, vendor master ID, and staff ID separately', async () => {
  const props = {
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  };
  const h = dialogHarness();
  let tree = h.render(props);
  pick(tree, 'request-type', 'Expense');
  tree = h.render(props);
  pick(tree, 'request-category-main', '3');
  tree = h.render(props);
  pick(tree, 'request-category-sub', '4');
  tree = h.render(props);
  pick(tree, 'request-category-item', '5');
  const payee = nodes(tree).find((node) => node.props.id === 'request-payee')!;
  (payee.props.onChange as (value: unknown) => void)({ kind: 'vendor', id: 10, nama: 'Toko Kain Makmur' });
  const price = nodes(tree).find((node) => node.props.id === 'request-price')!;
  (price.props.onChange as (e: unknown) => void)({ target: { value: '10000' } });
  tree = h.render(props);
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
  assert.equal(input.payload.material_type, undefined);

  // Karyawan memakai id dan nama dari daftar karyawan, bukan vendor.
  const second = dialogHarness();
  let staffTree = second.render(props);
  pick(staffTree, 'request-category-main', '6');
  staffTree = second.render(props);
  pick(staffTree, 'request-category-sub', '7');
  staffTree = second.render(props);
  pick(staffTree, 'request-category-item', '8');
  const staffPayee = nodes(staffTree).find((node) => node.props.id === 'request-payee')!;
  (staffPayee.props.onChange as (value: unknown) => void)({ kind: 'staff', id: 2, nama: 'Suwati' });
  const staffPrice = nodes(staffTree).find((node) => node.props.id === 'request-price')!;
  (staffPrice.props.onChange as (e: unknown) => void)({ target: { value: '10000' } });
  const staffMaterial = nodes(staffTree).find((node) => node.props.id === 'request-material-type')!;
  (staffMaterial.props.onValueChange as (value: string) => void)('NON_MATERIAL');
  staffTree = second.render(props);
  const staffForm = nodes(staffTree).find((node) => node.type === 'form')!;
  await (staffForm.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, nativeEvent: { submitter: null } });
  assert.equal(second.calls.length, 1);
  const [, staffInput] = second.calls[0] as [string, { payload: Record<string, unknown> }];
  assert.equal(staffInput.payload.type_name, 'PURCHASE');
  assert.equal(staffInput.payload.main_category_name, 'PRODUCTION');
  assert.equal(staffInput.payload.sub_category_name, 'SEWING');
  assert.equal(staffInput.payload.item_name, 'Mesin');
  assert.equal(staffInput.payload.category_id, 7);
  assert.equal(staffInput.payload.item_id, 8);
  assert.equal(staffInput.payload.staff_id, 2);
  assert.equal(staffInput.payload.vendor_id, null);
  assert.equal(staffInput.payload.vendor_name, 'Suwati');
  assert.equal(staffInput.payload.material_type, 'NON_MATERIAL');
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
  let tree = h.render({
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, request, onClose() {}, onSubmitted() {},
  });
  assert.equal(selectById(tree, 'request-category-main').props.value, '3');
  assert.equal(selectById(tree, 'request-category-sub').props.value, '4');
  assert.equal(selectById(tree, 'request-category-item').props.value, '5');
  const payee = nodes(tree).find((node) => node.props.id === 'request-payee')!;
  assert.equal(payee.props.value, null);
  assert.equal(payee.props.fallbackLabel, 'Toko Lama');
  assert.match(text(tree), /Tersimpan · saved\.pdf/);
  tree = h.render({
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, request, onClose() {}, onSubmitted() {},
  });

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

test('Procurement wajib memilih Jenis Material/Non-Material; Expense tidak menampilkannya', async () => {
  const props = {
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  };
  const fill = (h: ReturnType<typeof dialogHarness>, type: 'Procurement' | 'Expense') => {
    let tree = h.render(props);
    if (type === 'Expense') {
      pick(tree, 'request-type', 'Expense');
      tree = h.render(props);
    }
    pick(tree, 'request-category-main', type === 'Expense' ? '3' : '6');
    tree = h.render(props);
    pick(tree, 'request-category-sub', type === 'Expense' ? '4' : '7');
    tree = h.render(props);
    pick(tree, 'request-category-item', type === 'Expense' ? '5' : '8');
    const payee = nodes(tree).find((node) => node.props.id === 'request-payee')!;
    (payee.props.onChange as (value: unknown) => void)({ kind: 'vendor', id: 10, nama: 'Toko Kain Makmur' });
    const price = nodes(tree).find((node) => node.props.id === 'request-price')!;
    (price.props.onChange as (e: unknown) => void)({ target: { value: '10000' } });
    return h.render(props);
  };
  const h = dialogHarness();
  let tree = fill(h, 'Procurement');
  const material = nodes(tree).find((node) => node.props.id === 'request-material-type');
  assert.ok(material, 'Jenis tampil untuk Procurement');
  assert.deepEqual(optionLabels(material), ['Material', 'Non-Material']);
  await (nodes(tree).find((node) => node.type === 'form')!.props.onSubmit as (e: unknown) => Promise<void>)(
    { preventDefault() {}, nativeEvent: { submitter: null } });
  assert.equal(h.calls.length, 0, 'Procurement tanpa Jenis ditolak');
  tree = h.render(props);
  assert.match(text(tree), /Pilih Jenis/);
  const select = nodes(tree).find((node) => node.props.id === 'request-material-type')!;
  (select.props.onValueChange as (value: string) => void)('NON_MATERIAL');
  tree = h.render(props);
  await (nodes(tree).find((node) => node.type === 'form')!.props.onSubmit as (e: unknown) => Promise<void>)(
    { preventDefault() {}, nativeEvent: { submitter: null } });
  assert.equal(h.calls.length, 1);
  const [, input] = h.calls[0] as [string, { payload: Record<string, unknown> }];
  assert.equal(input.payload.material_type, 'NON_MATERIAL');

  const h2 = dialogHarness();
  const expenseTree = fill(h2, 'Expense');
  assert.equal(nodes(expenseTree).some((node) => node.props.id === 'request-material-type'), false, 'Expense tidak menampilkan Jenis');
  await (nodes(expenseTree).find((node) => node.type === 'form')!.props.onSubmit as (e: unknown) => Promise<void>)(
    { preventDefault() {}, nativeEvent: { submitter: null } });
  assert.equal(h2.calls.length, 1, 'Expense tidak wajib Jenis');
  const [, expenseInput] = h2.calls[0] as [string, { payload: Record<string, unknown> }];
  assert.equal(expenseInput.payload.material_type, undefined);
});

test('Procurement menampilkan Satuan, Konversi, Qty Hasil Konversi; Expense tidak', () => {
  const props = {
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  };
  const h = dialogHarness();
  let tree = h.render(props);
  for (const id of ['request-unit', 'request-conversion-factor', 'request-conversion-unit', 'request-converted-qty']) {
    assert.ok(nodes(tree).some((node) => node.props.id === id), `${id} tampil untuk Procurement`);
  }
  const options = nodes(tree).filter((node) => node.type === 'option').map((node) => node.props.value);
  for (const unit of ['pcs', 'pack', 'roll', 'm', 'yard', 'kg', 'lembar', 'liter', 'lusin']) {
    assert.ok(options.includes(unit), `opsi satuan ${unit}`);
  }
  assert.ok(nodes(tree).some((node) => node.type === 'datalist' && node.props.id === 'request-units'));
  const qty = nodes(tree).find((node) => node.props.id === 'request-qty')!;
  (qty.props.onChange as (e: unknown) => void)({ target: { value: '360' } });
  const factor = nodes(tree).find((node) => node.props.id === 'request-conversion-factor')!;
  (factor.props.onChange as (e: unknown) => void)({ target: { value: '2' } });
  const convUnit = nodes(tree).find((node) => node.props.id === 'request-conversion-unit')!;
  (convUnit.props.onChange as (e: unknown) => void)({ target: { value: 'm' } });
  tree = h.render(props);
  assert.equal(text(nodes(tree).find((node) => node.props.id === 'request-converted-qty')), '720 m');

  const h2 = dialogHarness();
  let expenseTree = h2.render(props);
  pick(expenseTree, 'request-type', 'Expense');
  expenseTree = h2.render(props);
  for (const id of ['request-unit', 'request-conversion-factor', 'request-conversion-unit', 'request-converted-qty']) {
    assert.equal(nodes(expenseTree).some((node) => node.props.id === id), false, `${id} tidak tampil untuk Expense`);
  }
});

test('payload Procurement memuat unit, factor, unit tujuan, dan converted_qty', async () => {
  const props = {
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  };
  const h = dialogHarness();
  let tree = h.render(props);
  pick(tree, 'request-category-main', '6');
  tree = h.render(props);
  pick(tree, 'request-category-sub', '7');
  tree = h.render(props);
  pick(tree, 'request-category-item', '8');
  const payee = nodes(tree).find((node) => node.props.id === 'request-payee')!;
  (payee.props.onChange as (value: unknown) => void)({ kind: 'vendor', id: 10, nama: 'Toko Kain Makmur' });
  const material = nodes(tree).find((node) => node.props.id === 'request-material-type')!;
  (material.props.onValueChange as (value: string) => void)('MATERIAL');
  const price = nodes(tree).find((node) => node.props.id === 'request-price')!;
  (price.props.onChange as (e: unknown) => void)({ target: { value: '2000' } });
  const qty = nodes(tree).find((node) => node.props.id === 'request-qty')!;
  (qty.props.onChange as (e: unknown) => void)({ target: { value: '360' } });
  const unit = nodes(tree).find((node) => node.props.id === 'request-unit')!;
  (unit.props.onChange as (e: unknown) => void)({ target: { value: 'pcs' } });
  const factor = nodes(tree).find((node) => node.props.id === 'request-conversion-factor')!;
  (factor.props.onChange as (e: unknown) => void)({ target: { value: '2' } });
  const convUnit = nodes(tree).find((node) => node.props.id === 'request-conversion-unit')!;
  (convUnit.props.onChange as (e: unknown) => void)({ target: { value: 'm' } });
  tree = h.render(props);
  assert.equal(text(nodes(tree).find((node) => node.props.id === 'request-converted-qty')), '720 m');
  const form = nodes(tree).find((node) => node.type === 'form')!;
  await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, nativeEvent: { submitter: null } });
  assert.equal(h.calls.length, 1);
  const [, input] = h.calls[0] as [string, { payload: Record<string, unknown> }];
  assert.equal(input.payload.material_type, 'MATERIAL');
  assert.equal(input.payload.unit, 'pcs');
  assert.equal(input.payload.conversion_factor, 2);
  assert.equal(input.payload.conversion_unit, 'm');
  assert.equal(input.payload.converted_qty, 720);
});

test('faktor konversi <= 0 ditolak; form lama tanpa konversi tetap bisa submit', async () => {
  const props = {
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  };
  const h = dialogHarness();
  let tree = h.render(props);
  pick(tree, 'request-category-main', '6');
  tree = h.render(props);
  pick(tree, 'request-category-sub', '7');
  tree = h.render(props);
  pick(tree, 'request-category-item', '8');
  const payee = nodes(tree).find((node) => node.props.id === 'request-payee')!;
  (payee.props.onChange as (value: unknown) => void)({ kind: 'vendor', id: 10, nama: 'Toko Kain Makmur' });
  const material = nodes(tree).find((node) => node.props.id === 'request-material-type')!;
  (material.props.onValueChange as (value: string) => void)('MATERIAL');
  const price = nodes(tree).find((node) => node.props.id === 'request-price')!;
  (price.props.onChange as (e: unknown) => void)({ target: { value: '2000' } });
  const factor = nodes(tree).find((node) => node.props.id === 'request-conversion-factor')!;
  (factor.props.onChange as (e: unknown) => void)({ target: { value: '0' } });
  tree = h.render(props);
  await (nodes(tree).find((node) => node.type === 'form')!.props.onSubmit as (e: unknown) => Promise<void>)(
    { preventDefault() {}, nativeEvent: { submitter: null } });
  assert.equal(h.calls.length, 0);
  tree = h.render(props);
  assert.match(text(tree), /Faktor konversi harus angka lebih dari 0\./);

  // Kosong berarti 1: submit lama tanpa konversi tidak diblokir.
  const h2 = dialogHarness();
  let legacy = h2.render(props);
  pick(legacy, 'request-category-main', '6');
  legacy = h2.render(props);
  pick(legacy, 'request-category-sub', '7');
  legacy = h2.render(props);
  pick(legacy, 'request-category-item', '8');
  const payee2 = nodes(legacy).find((node) => node.props.id === 'request-payee')!;
  (payee2.props.onChange as (value: unknown) => void)({ kind: 'vendor', id: 10, nama: 'Toko Kain Makmur' });
  const material2 = nodes(legacy).find((node) => node.props.id === 'request-material-type')!;
  (material2.props.onValueChange as (value: string) => void)('MATERIAL');
  const price2 = nodes(legacy).find((node) => node.props.id === 'request-price')!;
  (price2.props.onChange as (e: unknown) => void)({ target: { value: '2000' } });
  legacy = h2.render(props);
  assert.equal(text(nodes(legacy).find((node) => node.props.id === 'request-converted-qty')), '1');
  await (nodes(legacy).find((node) => node.type === 'form')!.props.onSubmit as (e: unknown) => Promise<void>)(
    { preventDefault() {}, nativeEvent: { submitter: null } });
  assert.equal(h2.calls.length, 1);
  const [, legacyInput] = h2.calls[0] as [string, { payload: Record<string, unknown> }];
  assert.equal(legacyInput.payload.conversion_factor, 1);
  assert.equal(legacyInput.payload.unit, null);
  assert.equal(legacyInput.payload.conversion_unit, null);
});

test('form revisi memuat unit dan konversi dari payload', () => {
  const h = dialogHarness();
  const request = {
    stage: 'REVISION', id: 'existing', transactionType: 'Procurement', paymentType: 'Fully Paid',
    invoiceName: null, paymentName: null, requestNo: 'PO-2026-0003',
    payload: {
      entry_date: '2026-12-22', category_id: 4, item_id: 5, type_name: 'PURCHASE',
      main_category_name: 'MANPOWER', sub_category_name: 'SALARY', item_name: 'Full Time | Tailor',
      category_path: 'PURCHASE › MANPOWER › SALARY › Full Time | Tailor', vendor_id: 10, staff_id: null,
      vendor_name: 'Toko Kain Makmur', nama_barang: 'Kain', note: '', pic: 'Admin Lokal',
      quantity: 360, unit_price: 2000, shipping_admin: 0, discount_cashback: 0,
      flow_transaction: 'REIMBURSEMENT', material_type: 'MATERIAL',
      unit: 'pcs', conversion_factor: 2, conversion_unit: 'm', converted_qty: 720,
    },
    createdAt: '2026-12-22T00:00:00Z', createdBy: 'Admin Lokal', creatorId: 'self',
    expenseId: null, reason: null, revision: 1,
  };
  const tree = h.render({
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, request, onClose() {}, onSubmitted() {},
  });
  assert.equal(nodes(tree).find((node) => node.props.id === 'request-unit')!.props.value, 'pcs');
  assert.equal(nodes(tree).find((node) => node.props.id === 'request-conversion-factor')!.props.value, '2');
  assert.equal(nodes(tree).find((node) => node.props.id === 'request-conversion-unit')!.props.value, 'm');
  assert.equal(text(nodes(tree).find((node) => node.props.id === 'request-converted-qty')), '720 m');
});

test('form revisi memuat ulang Jenis dari payload.material_type', () => {
  const h = dialogHarness();
  const request = {
    stage: 'REVISION', id: 'existing', transactionType: 'Procurement', paymentType: 'Fully Paid',
    invoiceName: 'saved.pdf', paymentName: null, requestNo: 'PO-2026-0001',
    payload: {
      entry_date: '2026-12-22', category_id: 4, item_id: 5, type_name: 'PURCHASE',
      main_category_name: 'MANPOWER', sub_category_name: 'SALARY', item_name: 'Full Time | Tailor',
      category_path: 'PURCHASE › MANPOWER › SALARY › Full Time | Tailor', vendor_id: 10, staff_id: null,
      vendor_name: 'Toko Kain Makmur', nama_barang: 'Kain', note: '', pic: 'Admin Lokal',
      quantity: 2, unit_price: 5000, shipping_admin: 0, discount_cashback: 0,
      flow_transaction: 'REIMBURSEMENT', material_type: 'NON_MATERIAL',
    },
    createdAt: '2026-12-22T00:00:00Z', createdBy: 'Admin Lokal', creatorId: 'self',
    expenseId: null, reason: null, revision: 1,
  };
  const tree = h.render({
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, request, onClose() {}, onSubmitted() {},
  });
  const material = nodes(tree).find((node) => node.props.id === 'request-material-type');
  assert.ok(material);
  assert.equal(material!.props.value, 'NON_MATERIAL');
});

test('Type Procurement hanya membuka PRODUCTION > CUTTING/SEWING/FINISHING dan item mengikuti sub', () => {
  const props = {
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  };
  const h = dialogHarness();
  let tree = h.render(props);
  assert.equal(selectById(tree, 'request-type').props.value, 'Procurement');
  const main = selectById(tree, 'request-category-main');
  assert.equal(main.props.disabled, false);
  assert.deepEqual(optionLabels(main), ['PRODUCTION']);

  pick(tree, 'request-category-main', '6');
  tree = h.render(props);
  assert.equal(selectById(tree, 'request-category-main').props.value, '6');
  const sub = selectById(tree, 'request-category-sub');
  assert.equal(sub.props.disabled, false);
  const subLabels = optionLabels(sub);
  assert.deepEqual([...subLabels].sort(), ['CUTTING', 'FINISHING', 'SEWING']);
  assert.ok(!subLabels.includes('SALARY'));

  pick(tree, 'request-category-sub', '9');
  tree = h.render(props);
  assert.deepEqual(optionLabels(selectById(tree, 'request-category-item')), ['Pisau Potong']);
  pick(tree, 'request-category-item', '11');
  tree = h.render(props);
  assert.equal(selectById(tree, 'request-category-item').props.value, '11');

  // Memilih Sub Category lain mengosongkan Item dan mengganti opsinya.
  pick(tree, 'request-category-sub', '7');
  tree = h.render(props);
  assert.equal(selectById(tree, 'request-category-item').props.value, '');
  assert.deepEqual(optionLabels(selectById(tree, 'request-category-item')), ['Mesin']);
});

test('Type Expense tidak menampilkan PRODUCTION', () => {
  const props = {
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  };
  const h = dialogHarness();
  let tree = h.render(props);
  pick(tree, 'request-type', 'Expense');
  tree = h.render(props);
  const mainLabels = optionLabels(selectById(tree, 'request-category-main'));
  assert.deepEqual(mainLabels, ['MANPOWER']);
  assert.ok(!mainLabels.includes('PRODUCTION'));
  assert.equal(selectById(tree, 'request-category-sub').props.disabled, true);
  assert.equal(selectById(tree, 'request-category-item').props.disabled, true);
});

test('mengganti Type mereset kategori dan nama lama tidak ikut terkirim', async () => {
  const props = {
    history: [], categories, vendors, staffNames: staffs.map((s) => s.nama), staffs, actor: 'Admin Lokal',
    initial: null, onClose() {}, onSubmitted() {},
  };
  const h = dialogHarness();
  let tree = h.render(props);
  pick(tree, 'request-category-main', '6');
  tree = h.render(props);
  pick(tree, 'request-category-sub', '7');
  tree = h.render(props);
  pick(tree, 'request-category-item', '8');
  tree = h.render(props);
  assert.equal(selectById(tree, 'request-category-item').props.value, '8');

  pick(tree, 'request-type', 'Expense');
  tree = h.render(props);
  assert.equal(selectById(tree, 'request-category-main').props.value, '');
  assert.equal(selectById(tree, 'request-category-sub').props.value, '');
  assert.equal(selectById(tree, 'request-category-item').props.value, '');
  assert.equal(selectById(tree, 'request-category-sub').props.disabled, true);
  assert.deepEqual(optionLabels(selectById(tree, 'request-category-main')), ['MANPOWER']);

  const request = {
    stage: 'REVISION', id: 'existing', transactionType: 'Expense', paymentType: 'Fully Paid',
    invoiceName: null, paymentName: null, requestNo: 'EXP-2026-0002',
    payload: {
      entry_date: '2026-12-22', category_id: null, item_id: null,
      type_name: 'NO DIVISION', main_category_name: 'OLD MAIN', sub_category_name: 'OLD SUB',
      item_name: 'OLD ITEM', category_path: 'NO DIVISION', vendor_id: 10, staff_id: null,
      vendor_name: 'Toko Kain Makmur', nama_barang: 'Kain', note: '', pic: 'Admin Lokal',
      quantity: 2, unit_price: 5000, shipping_admin: 0, discount_cashback: 0,
      flow_transaction: 'REIMBURSEMENT',
    },
    createdAt: '2026-12-22T00:00:00Z', createdBy: 'Admin Lokal', creatorId: 'self',
    expenseId: null, reason: null, revision: 1,
  };
  const legacy = dialogHarness();
  let legacyTree = legacy.render({ ...props, request });
  pick(legacyTree, 'request-type', 'Procurement');
  legacyTree = legacy.render({ ...props, request });
  const form = nodes(legacyTree).find((node) => node.type === 'form')!;
  await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, nativeEvent: { submitter: { getAttribute: () => null } } });
  assert.equal(legacy.calls.length, 0, 'nama kategori lama tidak boleh terkirim setelah Type diganti');
  legacyTree = legacy.render({ ...props, request });
  assert.match(text(legacyTree), /Lengkapi kategori/);
});
