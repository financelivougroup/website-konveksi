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
import * as expenseLib from '../src/lib/expenseEntries.ts';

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
function harness(rows: Array<Record<string, unknown>> = [entry]) {
  const states: unknown[] = [];
  const effects: Array<() => void> = [];
  let cursor = 0;
  const exports: Record<string, () => Element> = {};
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
      case '@/contexts/AuthContext': return { useAuth: () => ({ profile: { role: 'owner' } }) };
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
    const tree = exports.ExpensePage();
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
  const renderColumn = (key: string, row: Record<string, unknown>) => {
    const column = columns().find(c => c.key === key);
    assert.ok(column?.render, `kolom ${key} punya render`);
    return text(column.render(row));
  };
  return { render, columns, renderColumn };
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