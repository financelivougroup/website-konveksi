import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
interface Element { type: unknown; props: Record<string, unknown> }
function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element; return [element, ...nodes(element.props.children)];
}
function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (node && typeof node === 'object' && 'props' in node) return text((node as Element).props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
const row = {
  id: '4f0a6178-4f81-4803-8a66-de54b67c5c55', name: 'Cotton', category: 'Fabric', unit: 'm',
  qty: 150, totalValue: 180000, avgPrice: 1200, usedQty: 30, usedValue: 36000, remainingQty: 120, remainingValue: 144000,
};
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness(role = 'owner', fail = false, access?: string) {
  const server = { fail };
  const states: unknown[] = []; let cursor = 0; const effects: (() => void)[] = [];
  const calls: { method: string; input: unknown }[] = [];
  const exports: Record<string, (props?: Record<string, unknown>) => Element> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/pages/RegisterMaterialPage.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, require(name: string) {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return {
        useState(initial: unknown) { const i = cursor++; if (!(i in states)) states[i] = initial; return [states[i], (next: unknown) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
        useRef(initial: unknown) { const i = cursor++; if (!(i in states)) states[i] = { current: initial }; return states[i]; },
        useEffect(effect: () => void, deps: unknown[]) {
          const i = cursor++; const last = states[i] as unknown[] | undefined; states[i] = deps;
          if (!last || deps.some((value, n) => value !== last[n])) effects.push(effect);
        },
      };
      if (name === '@/contexts/AuthContext') return { useAuth: () => ({ profile: { role } }) };
      if (name === '@/services/materialCatalog') return {
        listRegister: async () => {
          calls.push({ method: 'listRegister', input: undefined });
          return server.fail ? { data: null, error: new Error('rpc down') } : { data: [row, { ...row, id: 'e4c5f69e-6994-4235-88b7-9eea2cbd90f2', name: 'Button', category: 'Aksesoris', qty: 200, totalValue: 40000, avgPrice: 200, usedQty: 50, usedValue: 10000, remainingQty: 150, remainingValue: 30000 }], error: null };
        },
      };
      if (name === 'lucide-react' || name.startsWith('@/components/')) return new Proxy({}, { get: (_, key) => String(key) });
      throw new Error(name);
    },
  });
  const render = () => { cursor = 0; const tree = exports.RegisterMaterialPage(access === undefined ? undefined : { access }); effects.splice(0).forEach(effect => effect()); return tree; };
  const find = (type: string, label: string) => { const node = nodes(render()).find(n => n.type === type && (text(n).includes(label) || n.props['aria-label'] === label || n.props.id === label)); assert.ok(node, `${type} ${label}`); return node; };
  const change = (id: string, value: string) => (find('Input', id).props.onChange as (e: unknown) => void)({ target: { value } });
  return { render, change, calls, server };
}
for (const role of ['owner', 'inventory', 'finance', 'staff', 'supervisor']) test(`${role} reads the purchase ledger without add/edit controls`, async () => {
  const h = harness(role); h.render(); await tick();
  const view = text(h.render());
  for (const label of ['Nama Material', 'Kategori', 'Satuan', 'Qty', 'Harga/Qty', 'Total Nilai', 'Terpakai Qty', 'Terpakai Nilai', 'Sisa Qty', 'Sisa Nilai']) assert.ok(view.includes(label), label);
  assert.equal(view.includes('Material ID'), false);
  assert.equal(nodes(h.render()).some(n => n.type === 'Switch'), false);
  assert.equal(nodes(h.render()).some(n => n.type === 'Button' && (text(n).includes('Tambah') || String(n.props['aria-label']).startsWith('Edit'))), false);
  assert.equal(h.calls.filter(c => c.method === 'listRegister').length, 1);
});
test('ledger shows weighted average price and derived terpakai/sisa quantities and values', async () => {
  const h = harness('staff'); h.render(); await tick();
  const view = text(h.render());
  assert.ok(view.includes('Cotton'));
  assert.ok(view.includes('m'));
  assert.equal(nodes(h.render()).filter(n => n.type === 'TableHead').length, 10, 'kolom Satuan ditambahkan setelah Kategori');
  assert.ok(view.includes('Rp 1.200'));
  assert.ok(view.includes('Rp 180.000'));
  assert.ok(view.includes('Rp 36.000'));
  assert.ok(view.includes('Rp 144.000'));
  assert.ok(view.includes('120'));
  assert.ok(view.includes('30'));
});
test('search filters by material, category or numeric text and shows the empty state', async () => {
  const h = harness('staff'); h.render(); await tick();
  h.change('Cari material', 'aksesoris'); assert.ok(text(h.render()).includes('Button'));
  assert.equal(text(h.render()).includes('Cotton'), false);
  h.change('Cari material', 'missing'); assert.ok(text(h.render()).includes('Tidak ada material.'));
});
test('the page header holds only the title: no refresh button anywhere, loaded once', async () => {
  const h = harness('owner'); h.render(); await tick();
  const tree = nodes(h.render());
  const header = tree.find(n => n.type === 'PageHeader');
  assert.equal(header?.props.title, 'Register Material');
  assert.equal(header?.props.children, undefined);
  assert.deepEqual(tree.filter(n => n.type === 'Button').map(text), []);
  assert.equal(h.calls.length, 1);
});
test('column titles stay on one line, here and in every table built on ui/table', async () => {
  const h = harness('owner'); h.render(); await tick();
  const tree = nodes(h.render());
  assert.match(String(tree.find(n => n.type === 'Table')?.props.className), /\bwhitespace-nowrap\b/);
  assert.deepEqual(tree.filter(n => n.type === 'TableHead' && /whitespace-normal|break-/.test(String(n.props.className))), []);
  const table = readFileSync(new URL('../src/components/ui/table.tsx', import.meta.url), 'utf8');
  assert.match(table, /const TableHead = [\s\S]*?"h-10 whitespace-nowrap /);
});
test('a failed load replaces the table with a retry, never an empty list', async () => {
  const h = harness('owner', true); h.render(); await tick();
  const failed = nodes(h.render()).find(n => n.type === 'LoadError');
  assert.equal(failed?.props.error, 'rpc down');
  assert.equal(text(h.render()).includes('Tidak ada material.'), false);
  h.server.fail = false;
  (failed!.props.onRetry as () => void)();
  const retrying = nodes(h.render());
  assert.deepEqual(['LoadError', 'TableSkeleton', 'Table'].filter(type => retrying.some(n => n.type === type)), ['TableSkeleton']);
  await tick();
  assert.ok(text(h.render()).includes('Cotton'));
  assert.equal(h.calls.length, 2);
});
test('roles outside register-material and access none see the access error', async () => {
  for (const h of [harness('client'), harness('owner', false, 'none')]) {
    h.render(); await tick();
    assert.ok(text(h.render()).includes('Akses Register Material tidak tersedia.'));
  }
});
