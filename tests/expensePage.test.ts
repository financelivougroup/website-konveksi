import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import { cn, formatCurrency } from '../src/lib/utils.ts';
import { formatDate, formatDateForFilename } from '../src/lib/dateFormat.ts';
import { applyFilters, applySorts } from '../src/lib/tableQuery.ts';
import { LOG_PAGE_SIZE, clampPage, paginate } from '../src/lib/pagination.ts';
import * as permissions from '../src/lib/permissions.ts';
import * as expenseList from '../src/lib/expenseList.ts';
import * as approval from '../src/lib/expenseApproval.ts';
import * as totals from '../src/lib/expenseTotals.ts';
import * as expenseLib from '../src/lib/expenseEntries.ts';
import * as expenseCategories from '../src/lib/expenseCategories.ts';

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
const tick = () => new Promise(resolve => setImmediate(resolve));

const entry = {
  id: 1,
  entryDate: '2026-09-17',
  categoryId: 9,
  itemId: null,
  vendorId: 1,
  staffId: null,
  vendorName: 'Toko Benang',
  quantity: 3,
  unitPrice: 50000,
  total: 150000,
  shippingAdmin: 0,
  discountCashback: 0,
  totalPayment: 150000,
  flowTransaction: 'Cash',
  invoiceNumber: 'INV-1',
  namaBarang: 'Benang',
  pic: 'Budi',
  proofPaymentPath: null,
  proofPaymentUrl: null,
  typeName: 'PURCHASE',
  mainCategoryName: 'PURCHASE',
  subCategoryName: 'PRODUCTION',
  itemName: 'Sewing',
  categoryPath: 'PURCHASE › PRODUCTION › Sewing',
  note: '',
  proofPath: null,
  proofUrl: null,
  inputBy: 'Budi',
  createdAt: '2026-09-17T00:00:00Z',
};

interface Column {
  key: string;
  render?: (row: Record<string, unknown>) => unknown;
}

/**
 * Render ExpensePage lewat vm.transpileModule (pola samplingPage/registerMaterialPage):
 * hook React dan layanan data di-stub, modul lib yang dipakai renderer kolom
 * (utils, dateFormat, tableQuery, pagination, permissions,
 * expenseEntries) dimuat ASLI supaya render yang diuji adalah
 * render halaman yang sebenarnya, bukan tiruannya. tableStyles tidak dimuat
 * asli karena file itu sendiri mengimpor alias `@/lib/utils` yang tidak bisa
 * diresolve Node --test; konstanta T_* yang dipakai halaman diberikan lewat
 * stub di bawah dengan nilai yang sama seperti file aslinya. columnSettings
 * juga di-stub karena hook aslinya memanggil React asli yang dispatchernya
 * null di luar renderer.
 */
function harness(rows: Array<Record<string, unknown>> = [entry], role = 'owner', access = 'full') {
  const states: unknown[] = [];
  const effects: Array<() => void> = [];
  let cursor = 0;
  const exports: Record<string, (props: { access: string }) => Element> = {};
  const fakeReact = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      return [states[index], (next: unknown) => { states[index] = typeof next === 'function' ? next(states[index]) : next; }];
    },
    useRef(initial: unknown) {
      const index = cursor++;
      if (!(index in states)) states[index] = { current: initial };
      return states[index];
    },
    useEffect(effect: () => void) {
      const index = cursor++;
      if (!(index in states)) { states[index] = true; effects.push(effect); }
    },
    useMemo(factory: () => unknown) { return factory(); },
    useCallback(fn: unknown) { return fn; },
  };
  const componentStub = new Proxy({}, { get: (_target, key) => String(key) });
  const requireModule = (name: string): unknown => {
    switch (name) {
      case 'react/jsx-runtime': return jsx;
      case 'react': return fakeReact;
      case 'lucide-react': return componentStub;
      case '@/lib/utils': return { cn, formatCurrency };
      case '@/lib/dateFormat': return { formatDate, formatDateForFilename };
      case '@/lib/tableStyles': return {
        T_FILL: 'bg-card border border-border rounded-lg flex flex-1 min-h-0 flex-col overflow-hidden',
        T_ROW_BTN: 'w-[19px] h-[19px] rounded-md flex items-center justify-center transition-colors',
        T_SOFT_BADGE: 'inline-block px-2.5 py-0.5 rounded-md border text-[11px] font-medium leading-none whitespace-nowrap',
      };
      case '@/lib/tableQuery': return { applyFilters, applySorts };
      case '@/lib/pagination': return { LOG_PAGE_SIZE, clampPage, paginate };
      case '@/lib/permissions': return permissions;
      // Modul asli memanggil hook React asli yang dispatchernya null di luar
      // renderer — di-stub dengan nilai kosong; isinya hanya memengaruhi
      // toolbar pengaturan kolom, bukan renderer yang diuji.
      case '@/lib/columnSettings': return {
        useColumnSettings: () => ({
          hidden: [] as string[],
          toggle: () => {},
          frozen: [] as string[],
          toggleFreeze: () => {},
          toggleFreezeAll: () => {},
          headerFrozen: false,
          setHeaderFrozen: () => {},
        }),
      };
      case '@/lib/expenseList': return expenseList;
      case '@/lib/expenseApproval': return approval;
      case '@/services/expenseApprovals': return { listApprovals: async () => [] };
      case '@/lib/expenseEntries': return expenseLib;
      case '@/lib/expenseCategories': return { pathOf: () => '' };
      case '@/contexts/AuthContext': return { useAuth: () => ({ profile: { role, id: 'self' } }) };
      case '@/components/Table/DataTable': return { DataTable: 'DataTable' };
      case '@/services/expenseEntries': return { fetchAll: async () => ({ data: rows, error: null }) };
      case '@/services/expenseCategories': return { fetchAll: async () => ({ data: [], error: null }) };
      case '@/services/vendors': return { fetchActive: async () => ({ data: [], error: null }) };
      case '@/services/registerPenjahit': return { fetchAll: async () => ({ data: [], error: null }) };
      default:
        if (name.startsWith('@/components/')) return componentStub;
        throw new Error(name);
    }
  };
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/pages/ExpensePage.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    { exports, require: requireModule },
  );
  const render = () => {
    cursor = 0;
    const tree = exports.ExpensePage({ access });
    effects.splice(0).forEach(effect => effect());
    return tree;
  };
  const columns = (): Column[] => {
    const tabs = nodes(render()).find(node => node.type === 'Tabs');
    (tabs!.props.onValueChange as (value: string) => void)('table');
    const table = nodes(render()).find(node => node.type === 'DataTable');
    assert.ok(table, 'DataTable dirender ExpensePage');
    return table.props.columns as Column[];
  };
  const tableProps = (): Record<string, unknown> => {
    columns();
    const table = nodes(render()).find(node => node.type === 'DataTable');
    assert.ok(table, 'DataTable dirender ExpensePage');
    return table!.props;
  };
  const renderColumn = (key: string, row: Record<string, unknown>) => {
    const column = columns().find(c => c.key === key);
    assert.ok(column?.render, `kolom ${key} punya render`);
    return text(column.render(row));
  };
  return { render, columns, tableProps, renderColumn };
}

test('Ongkir + Admin nol tampil sebagai rupiah nol, bukan sel kosong', async () => {
  const h = harness();
  h.render();
  await tick();
  assert.equal(formatCurrency(0), 'Rp 0');
  assert.equal(formatCurrency(148148.148), 'Rp 148.148', 'desimal dibulatkan ke rupiah bulat');
  assert.equal(h.renderColumn('shippingAdmin', { shippingAdmin: 0 }), formatCurrency(0));
  assert.equal(h.renderColumn('shippingAdmin', { shippingAdmin: 0 }).includes('—'), false);
});

test('Discount/Cashback nol tampil sebagai rupiah nol, bukan sel kosong', async () => {
  const h = harness();
  h.render();
  await tick();
  assert.equal(h.renderColumn('discountCashback', { discountCashback: 0 }), formatCurrency(0));
  assert.equal(h.renderColumn('discountCashback', { discountCashback: 0 }).includes('—'), false);
});

test('Ongkir + Admin dan Discount/Cashback bukan nol tetap terformat rupiah', async () => {
  const h = harness();
  h.render();
  await tick();
  assert.equal(h.renderColumn('shippingAdmin', { shippingAdmin: 15000 }), formatCurrency(15000));
  assert.equal(h.renderColumn('shippingAdmin', { shippingAdmin: 15000 }), 'Rp 15.000');
  assert.equal(h.renderColumn('discountCashback', { discountCashback: 5000 }), formatCurrency(5000));
  assert.equal(h.renderColumn('discountCashback', { discountCashback: 5000 }), 'Rp 5.000');
});

test('sel kosong "—" hanya untuk kolom lain, bukan Ongkir + Admin / Discount/Cashback saat nol', async () => {
  const h = harness();
  h.render();
  await tick();
  const keys = h.columns().map(c => c.key);
  assert.ok(keys.includes('shippingAdmin'));
  assert.ok(keys.includes('discountCashback'));
  // Baris dengan kedua nominal nol: teks kedua kolom adalah rupiah nol, tanpa "—".
  const row = { shippingAdmin: 0, discountCashback: 0 };
  assert.equal(h.renderColumn('shippingAdmin', row), 'Rp 0');
  assert.equal(h.renderColumn('discountCashback', row), 'Rp 0');
});
test('inventory receipt tasks show amounts, flow and payment proof', async () => {
  const h = harness([], 'inventory');
  h.render();
  await tick();
  const row = { ...entry, approval: { receiptOnly: true, stage: 'RECEIVE', creatorId: 'other', paymentName: 'private.pdf' } };
  for (const key of ['unitPrice', 'total', 'shippingAdmin', 'discountCashback', 'totalPayment'] as const) {
    assert.equal(h.renderColumn(key, row), formatCurrency(row[key]), key);
  }
  const flow = h.columns().find(c => c.key === 'flowTransaction')!.render!(row) as Element;
  assert.equal(flow.props.value, 'Cash');
  assert.equal(h.renderColumn('proofPayment', row), 'Bukti bayar');
  assert.match(h.renderColumn('stageLabel', row), /Proses/);
});

test('dashboard view-only overrides assigned actions and creation', async () => {
  const h = harness([], 'inventory', 'view');
  h.render();
  await tick();
  assert.doesNotMatch(text(h.render()), /Create/);
  assert.match(h.renderColumn('stageLabel', { approval: { stage: 'RECEIVE', creatorId: 'self' } }), /View/);
});
test('receipt tasks allow financial review and downloads independently of edit permission', async () => {
  const downloads: string[] = [];
  const components: Record<string, (props: Record<string, unknown>) => Element> = {};
  const stub = new Proxy({}, { get: (_, key) => String(key) });
  for (const name of ['ApprovalDetail', 'ExpenseApprovals']) {
    const source = readFileSync(new URL(`../src/components/Expense/${name}.tsx`, import.meta.url), 'utf8');
    vm.runInNewContext(ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText, { exports: components, require: (path: string) => {
      if (path === 'react/jsx-runtime') return jsx;
      if (path === 'react') return { useState: (value: unknown) => [value, () => undefined], useRef: () => ({ current: false }), useEffect: () => undefined };
      if (path === './ApprovalDetail') return components;
      if (path === '@/lib/expenseList') return expenseList;
      if (path === '@/lib/expenseApproval') return approval;
      if (path === '@/lib/utils') return { formatCurrency, cn: (...values: unknown[]) => values.filter(Boolean).join(' ') };
      if (path === '@/lib/expenseTotals') return { computeTotal: (q: number, price: number) => q * price };
      if (path === '@/lib/dateFormat') return { formatDate: (v: string) => v };
      if (path === '@/services/expenseApprovals') return {
        downloadEvidence: (request: { id: string }, kind: string) => downloads.push(`${request.id}:${kind}`),
      };
      return stub;
    } });
  }
  const row = { id: 'r', stage: 'RECEIVE', creatorId: 'other', receiptOnly: true, invoiceName: 'invoice.pdf',
    paymentName: 'proof.pdf', paymentType: 'Transfer', requestNo: 'EXP-2026-0001', createdBy: 'Jan Chun Siong',
    createdAt: '2026-09-26T00:00:00Z', payload: { nama_barang: 'Kain', vendor_name: 'Toko Kain Makmur',
      main_category_name: 'MOBILITY', sub_category_name: 'DELIVERY', entry_date: '2026-09-26', quantity: 2, unit_price: 50,
      shipping_admin: 5, discount_cashback: 1, flow_transaction: 'REIMBURSEMENT' } };
  const profile = { role: 'inventory', id: 'self' };
  const actions = (stage: string, role: string, creatorId = 'other', canEdit = true) => text(components.ApprovalDetail({
    profile: { ...profile, role }, canEdit, row: { ...row, receiptOnly: false, stage, creatorId },
  }));
  assert.match(actions('REVIEW', 'owner', 'self'), /Send Back.*Approve/);
  assert.doesNotMatch(actions('REVIEW', 'owner', 'self', false), /Send Back|Approve/);
  assert.doesNotMatch(actions('PAYMENT', 'owner'), /Send Back/);
  assert.match(actions('FINANCE', 'finance'), /Edit.*Validasi & catat/);
  assert.doesNotMatch(actions('FINANCE', 'owner'), /Edit|Validasi & catat/);
  assert.match(actions('REVISION', 'staff', 'self'), /Edit/);
  assert.doesNotMatch(actions('REVISION', 'finance'), /Edit/);
  for (const canEdit of [false, true]) {
    const board = components.ExpenseApprovals({ profile, canEdit, kanban: true, rows: [row], selected: 'r' });
    const children = nodes(board).filter(node => typeof node.type === 'function');
    const rendered = children.map(node => (node.type as typeof components.ApprovalDetail)(node.props));
    const body = text(rendered);
    assert.match(body, /Kain.*Kain/);
    assert.match(body, /EXP-2026-0001Toko Kain MakmurMain CategoryMOBILITYSub CategoryDELIVERYTotalRp 104Invoice terlampir/);
    assert.match(body, /26 Sep 2026JSJan Chun Siong/);
    const fields = nodes(rendered).filter(node => node.type === 'dd').map(node => text(node));
    const labels = nodes(rendered).filter(node => node.type === 'dt').map(node => text(node));
    for (const [label, expected] of Object.entries({
      'Payment Type': 'Transfer', 'Flow Transaction': 'REIMBURSEMENT',
      'Nama Barang': 'Kain', Quantity: '2', 'Harga per Item': 'Rp 50', Subtotal: 'Rp 100',
      'Ongkir + Admin': 'Rp 5', 'Discount/Cashback': 'Rp 1', 'Grand Total': 'Rp 104',
    })) assert.equal(fields[labels.findIndex(key => key.startsWith(label))], expected, label);
    assert.match(body, /Attachment Invoice.*Invoice · invoice.pdf.*Bukti Pembayaran.*Bukti pembayaran · proof.pdf/);
    assert.doesNotMatch(body, /\bNotes\b|\bTahap\b/);
    downloads.length = 0;
    for (const name of ['Invoice · invoice.pdf', 'Bukti pembayaran · proof.pdf']) {
      const button = nodes(rendered).find(node => node.type === 'Button' && text(node) === name);
      if (!button) assert.fail(`Missing download: ${name}`);
      (button.props.onClick as () => void)();
      await tick();
    }
    assert.deepEqual(downloads, ['r:invoice', 'r:payment']);
    assert.doesNotMatch(body, /Konfirmasi pembayaran|Approve|Validasi & catat/);
    assert.equal(body.includes('Konfirmasi penerimaan'), canEdit);
    assert.equal(body.includes('Tolak'), canEdit);
  }
});
test('only the original editor can process a returned request, including their own Owner request', async () => {
  for (const [role, access, creatorId, action] of [
    ['owner', 'full', 'self', 'Proses'], ['staff', 'edit', 'self', 'Proses'],
    ['finance', 'edit', 'other', 'View'], ['owner', 'full', 'other', 'View'], ['staff', 'view', 'self', 'View'],
  ]) {
    const h = harness([], role, access);
    h.render();
    await tick();
    assert.equal(h.renderColumn('stageLabel', { stageLabel: 'Perlu Revisi', approval: { stage: 'REVISION', creatorId } }), `Perlu Revisi${action}`);
  }
});
test('revision form keeps saved IDs; Finance has no manual payment upload and can post', async () => {
  const source = readFileSync(new URL('../src/components/Expense/ExpenseRequestDialog.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  for (const [stage, post] of [['REVISION', false], ['FINANCE', false], ['FINANCE', true]] as const) {
    const request = { stage, id: 'existing', transactionType: 'Expense', paymentType: 'Cash', invoiceName: 'saved.pdf',
      paymentName: 'paid.pdf', payload: { quantity: 2, unit_price: 50, shipping_admin: 5, discount_cashback: 1,
        type_name: 'A', main_category_name: 'B', sub_category_name: 'C', item_name: 'D', category_id: 12, item_id: 32,
        vendor_id: 21, vendor_name: 'Vendor', pic: 'Ana', flow_transaction: 'Cash', invoice_number: 'N-2' } };
    const calls: unknown[][] = [];
    const components: Record<string, (props: Record<string, unknown>) => Element> = {};
    const stub = new Proxy({}, { get: (_, key) => String(key) });
    const states: unknown[] = [];
    let cursor = 0;
    vm.runInNewContext(code, { exports: components, FormData: class {
      get(key: string) { return key === 'invoiceNumber' ? 'N-2' : ''; }
    }, require: (name: string) => {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return { useState(initial: unknown) {
        const i = cursor++;
        if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
        return [states[i], (value: unknown) => { states[i] = value; }];
      }, useMemo: (fn: () => unknown) => fn(), useRef: () => ({ current: false }) };
      if (name === '@/lib/expenseList') return expenseList;
      if (name === '@/lib/expenseApproval') return approval;
      if (name === '@/lib/expenseTotals') return totals;
      if (name === '@/lib/expenseEntries') return expenseLib;
      if (name === '@/lib/expenseCategories') return expenseCategories;
      if (name === '@/lib/expenseCategorySelection') return {
        EMPTY_SELECTION: { typeId: null, mainId: null, subId: null, itemId: null },
        selectionFromEntry: () => ({ typeId: null, mainId: null, subId: null, itemId: null }),
        selectionNames: () => ({ typeName: '', mainCategoryName: '', subCategoryName: '', itemName: '' }),
      };
      if (name === '@/lib/utils') return { formatCurrency };
      if (name === '@/services/expenseApprovals') return { reviseApproval: (...args: unknown[]) => calls.push(args) };
      if (name === '@/components/selectOptions') return { toOptions: (values: string[]) => values };
      return stub;
    } });
    const render = () => {
      cursor = 0;
      return components.ExpenseRequestDialog({ request, categories: [], history: [], vendors: [], staffs: [], staffNames: [], onSubmitted() {} });
    };
    const tree = render();
    assert.match(text(tree), /saved.pdf.*Rp 104/);
    assert.equal(text(tree).includes('Simpan & validasi'), stage === 'FINANCE');
    const proof = nodes(tree).find(node => node.props.id === 'request-proof');
    assert.equal(proof, undefined, 'tidak ada unggah bukti pembayaran manual');
    assert.equal(text(tree).includes('Bukti pembayaran'), false);
    const form = nodes(render()).find(node => node.type === 'form')!;
    await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, nativeEvent: {
      submitter: { getAttribute: () => post || stage === 'REVISION' ? 'post' : null },
    } });
    assert.equal(calls.length, 1);
    const [row, input, invoice, payment, posted] = calls[0];
    assert.equal(row, request);
    assert.equal(invoice, null);
    assert.equal(payment, null);
    assert.equal(posted, post);
    const result = input as { payload: typeof request.payload; paymentType: string };
    assert.equal(result.paymentType, 'Cash');
    assert.equal(result.payload.vendor_id, 21);
    assert.equal(result.payload.category_id, 12);
    assert.equal(result.payload.item_id, 32);
    assert.equal(result.payload.invoice_number, 'N-2');
  }
});

test('owner dapat mengedit baris hasil approval lewat menu baris; role lain tetap View', async () => {
  const row = { ...entry, approvalId: 'approval-1' };
  const owner = harness([], 'owner', 'full');
  owner.render();
  await tick();
  const ownerActions = owner.tableProps().rowActions as (r: Record<string, unknown>) => unknown;
  const menu = nodes(ownerActions(row));
  assert.ok(menu.some(node => node.type === 'DropdownMenuItem' && text(node).trim() === 'View'), 'owner melihat View');
  const edit = menu.find(node => node.type === 'DropdownMenuItem' && text(node).trim() === 'Edit');
  assert.ok(edit, 'owner melihat Edit');
  assert.equal(menu.some(node => node.type === 'DropdownMenuItem' && text(node).trim() === 'Delete'), false, 'Delete tidak tersedia untuk baris approval');
  (edit!.props.onClick as () => void)();
  const dialog = nodes(owner.render()).find(node => node.type === 'ExpenseDialog');
  assert.ok(dialog, 'ExpenseDialog terbuka');
  assert.deepEqual(dialog!.props.initial, row);
  assert.notEqual(dialog!.props.readOnly, true);

  for (const role of ['finance', 'inventory', 'staff']) {
    const other = harness([], role, 'full');
    other.render();
    await tick();
    const actions = other.tableProps().rowActions as (r: Record<string, unknown>) => unknown;
    const tree = actions(row);
    assert.equal(nodes(tree).some(node => node.type === 'DropdownMenu'), false, `${role} hanya View`);
    assert.match(text(tree), /View/);
  }
});