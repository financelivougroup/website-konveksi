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
const row = { id: '11111111-1111-4111-8111-111111111111', materialId: 'MAT-a1', name: 'Cotton', category: 'Fabric', unit: 'meter', active: true, revision: 4 };
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness(role = 'owner', fail = false) {
  const states: unknown[] = []; let cursor = 0; const effects: (() => void)[] = [];
  const calls: { method: string; input: unknown }[] = [];
  const exports: Record<string, () => Element> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/pages/RegisterMaterialPage.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, require(name: string) {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return {
        useState(initial: unknown) { const i = cursor++; if (!(i in states)) states[i] = initial; return [states[i], (next: unknown) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
        useRef(initial: unknown) { const i = cursor++; if (!(i in states)) states[i] = { current: initial }; return states[i]; },
        useEffect(effect: () => void) { const i = cursor++; if (!(i in states)) { states[i] = true; effects.push(effect); } },
      };
      if (name === '@/contexts/AuthContext') return { useAuth: () => ({ profile: { role } }) };
      if (name === '@/services/materialCatalog') return {
        list: async (input: unknown) => { calls.push({ method: 'list', input }); return { data: [row, { ...row, id: 'other', materialId: 'MAT-2', name: 'Button', active: false }], error: null }; },
        save: async (input: Record<string, unknown>) => { calls.push({ method: 'save', input }); return fail ? { data: null, error: new Error('revision conflict') } : { data: { ...row, ...input, id: row.id, revision: 5 }, error: null }; },
      };
      if (name === 'lucide-react' || name.startsWith('@/components/')) return new Proxy({}, { get: (_, key) => String(key) });
      throw new Error(name);
    },
  });
  const render = () => { cursor = 0; const tree = exports.RegisterMaterialPage(); effects.splice(0).forEach(effect => effect()); return tree; };
  const find = (type: string, label: string) => { const node = nodes(render()).find(n => n.type === type && (text(n).includes(label) || n.props['aria-label'] === label || n.props.id === label)); assert.ok(node, `${type} ${label}`); return node; };
  const click = (label: string) => (find('Button', label).props.onClick as () => void)();
  const change = (id: string, value: string) => (find('Input', id).props.onChange as (e: unknown) => void)({ target: { value } });
  const submit = () => { const form = nodes(render()).find(n => n.type === 'form'); assert.ok(form); (form.props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); };
  return { render, find, click, change, submit, calls };
}
for (const role of ['staff', 'supervisor']) test(`${role} can read/search but cannot create/edit`, async () => {
  const h = harness(role); h.render(); await tick();
  assert.ok(text(h.render()).includes('Cotton'));
  assert.equal(nodes(h.render()).some(n => n.type === 'Button' && text(n).includes('Tambah')), false);
  assert.equal(nodes(h.render()).some(n => n.type === 'Button' && String(n.props['aria-label']).startsWith('Edit')), false);
  h.change('Cari material', 'missing'); assert.ok(text(h.render()).includes('Tidak ada material.'));
});
for (const role of ['owner', 'inventory', 'finance']) test(`${role} edits exact immutable ID/revision and active status`, async () => {
  const h = harness(role); h.render(); await tick(); h.click('Edit MAT-a1');
  assert.equal(h.find('Input', 'material-materialId').props.disabled, true);
  h.change('material-name', 'Cotton revised');
  (h.find('Switch', 'material-active').props.onCheckedChange as (v: boolean) => void)(false);
  h.submit(); h.submit(); await tick();
  assert.equal(h.calls.filter(c => c.method === 'save').length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.at(-1)?.input)), { materialId: 'MAT-a1', name: 'Cotton revised', category: 'Fabric', unit: 'meter', active: false, id: row.id, expectedRevision: 4 });
});
test('inactive filter includes inactive catalog entries', async () => {
  const h = harness('staff'); h.render(); await tick(); assert.equal(text(h.render()).includes('Button'), false);
  (h.find('Switch', 'material-inactive').props.onCheckedChange as (v: boolean) => void)(true);
  assert.ok(text(h.render()).includes('Button'));
});
test('create validates required strings, preserves case and uses null identity', async () => {
  const h = harness(); h.render(); await tick(); h.click('Tambah Material'); h.submit(); await tick();
  assert.equal(h.calls.some(c => c.method === 'save'), false);
  for (const [key, value] of Object.entries({ materialId: 'Mat-X', name: 'New', category: 'Fabric', unit: 'roll' })) h.change(`material-${key}`, value);
  h.submit(); await tick(); const input = h.calls.at(-1)?.input as Record<string, unknown>;
  assert.equal(input.materialId, 'Mat-X'); assert.equal(input.id, null); assert.equal(input.expectedRevision, null);
});
test('failed save stays visible and requires explicit refresh before another attempt', async () => {
  const h = harness('owner', true); h.render(); await tick(); h.click('Edit MAT-a1'); h.submit(); await tick();
  assert.ok(text(h.render()).includes('revision conflict')); assert.equal(h.find('Button', 'Simpan').props.disabled, true);
  h.submit(); await tick(); assert.equal(h.calls.filter(c => c.method === 'save').length, 1);
  h.click('Tutup'); h.click('Muat ulang material'); await tick(); assert.equal(h.find('Button', 'Tambah Material').props.disabled, false);
});
