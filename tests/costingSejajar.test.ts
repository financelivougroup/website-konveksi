import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import postcss from 'postcss';
import * as costingSummary from '../src/lib/costingSummary.ts';
import { ORDER_PRICE_COMPONENTS } from '../src/types/pipeline.ts';

const panel = ts.transpileModule(readFileSync(new URL('../src/components/Production/CostingPanel.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

type Element = ReactElement<{ children?: ReactNode; className?: string; 'aria-label'?: string; inputMode?: string; disabled?: boolean; value?: string }>;
function elements(tree: ReactNode): Element[] {
  return Children.toArray(tree).flatMap(node => isValidElement<Element['props']>(node) ? [node, ...elements(node.props.children)] : []);
}
function text(tree: ReactNode): string {
  return Children.toArray(tree).map(node => isValidElement<Element['props']>(node) ? text(node.props.children) : String(node)).join(' ');
}

async function renderCosting(readOnly = false) {
  const state: unknown[] = [];
  let cursor = 0;
  const hooks = {
    useState(initial: unknown) {
      const index = cursor++;
      if (index === state.length) state.push(initial);
      return [state[index], (value: unknown) => { state[index] = value; }];
    },
    useEffect(effect: () => void) { if (!loaded) effect(); },
  };
  let loaded = false;
  const service = {
    fetchById: async () => ({ data: { pricing: { components: [{ key: 'jahit', value: 12000 }, { key: 'margin', value: 500 }] } } }),
    fetchMaterialSourcing: async () => ({ data: { rows: [
      { materialId: 'Katun', providedBy: 'KONVEKSI', unit: 'm', unitPrice: 4000, sizeRates: [{ size: 'XL', qtyPerPiece: 1.5 }] },
      { materialId: 'Pita', providedBy: 'CLIENT', unit: 'm', qtyPerPiece: 1, unitPrice: null },
      { materialId: 'Karet', providedBy: 'KONVEKSI', unit: 'm', qtyPerPiece: 1, unitPrice: null },
    ] } }),
  };
  const exports = {} as { CostingPanel: (props: { orderId: string; readOnly: boolean }) => Element };
  vm.runInNewContext(panel, { exports, require(name: string) {
    if (name.endsWith('.css')) return {};
    if (name === 'react') return hooks;
    if (name === '@/lib/costingSummary') return costingSummary;
    if (name === 'react/jsx-runtime') return jsx;
    if (name === '@/services/productionOrders') return service;
    if (name === '@/types/pipeline') return { ORDER_PRICE_COMPONENTS };
    if (name === '@/contexts/AuthContext') return { useAuth: () => ({ profile: { role: 'owner' } }) };
    if (name === '@/lib/productionBoardLifecycle') return { PRODUCTION_LIFECYCLE_WRITE_ROLES: ['owner'], canApproveProductionCosting: () => true };
    if (name === '@/lib/costingErrors' || name === '@/lib/tableStyles') return {};
    if (name === '@/components/ListSkeleton') return { ListSkeleton: 'ListSkeleton' };
    if (name === 'lucide-react' || name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
    throw new Error(name);
  } });
  const props = { orderId: 'test-costing', readOnly };
  exports.CostingPanel(props);
  await new Promise(resolve => setImmediate(resolve));
  loaded = true;
  cursor = 0;
  return exports.CostingPanel(props);
}

test('Sejajar places sourced material before the separate component editor and per-piece total', async () => {
  const tree = await renderCosting();
  const layout = elements(tree).find(node => node.props.className?.split(/\s+/).includes('costing-layout'));
  assert.ok(layout, 'expected a shared costing-layout');
  const columns = Children.toArray(layout.props.children);
  const left = columns.findIndex(column => text(column).includes('Katun'));
  const right = columns.findIndex(column => text(column).includes('Komponen biaya'));
  assert.ok(left >= 0 && right > left, 'Material and Komponen biaya must be separate, in that order');
  assert.match(text(columns[left]), /Material/);
  const rows = elements(columns[left]).filter(node => node.type === 'TableRow' || node.type === 'tr').map(text);
  const rowFor = (name: string) => rows.find(row => row.includes(name)) ?? '';
  assert.match(rowFor('Katun'), /XL.*1,5.*Rp\s*6\.000/);
  assert.match(rowFor('Pita'), /Client.*Rp\s*0/);
  assert.match(rowFor('Karet'), /Belum ada harga/);
  const fields = elements(columns[right]).filter(node => node.props.inputMode === 'numeric');
  assert.deepEqual(fields.map(field => field.props['aria-label']).sort(), ORDER_PRICE_COMPONENTS.map(row => `${row.label} per pcs`).sort());
  const materialBasic = fields.find(field => field.props['aria-label'] === 'Material Basic per pcs');
  assert.ok(materialBasic?.props.disabled, 'Material basic dihitung dari tabel material');
  assert.ok(fields.filter(field => field !== materialBasic).every(field => !field.props.disabled));
  assert.match(text(tree), /Total biaya per pcs\s*Rp\s*18\.500/);
  assert.ok(elements(tree).some(node => node.type === 'Button' && text(node).trim() === 'Submit'));
  assert.ok(elements(tree).some(node => node.type === 'Button' && text(node).trim() === 'ACC Costing'));
});

test('read-only Costing retains stored prices without a save action', async () => {
  const tree = await renderCosting(true);
  const fields = elements(tree).filter(node => node.props.inputMode === 'numeric');
  assert.equal(fields.length, ORDER_PRICE_COMPONENTS.length);
  assert.ok(fields.every(field => field.props.disabled));
  assert.equal(fields.find(field => field.props['aria-label'] === 'Jahit per pcs')?.props.value, '12.000');
  assert.doesNotMatch(text(tree), /Simpan costing/);
});
test('Sejajar uses two desktop tracks and stacks in a narrow Costing panel', () => {
  const css = postcss.parse(readFileSync(new URL('../src/components/Production/costing.css', import.meta.url), 'utf8'));
  let desktop = 0;
  let narrow = 0;
  css.walkRules('.costing-layout', rule => {
    rule.walkDecls('grid-template-columns', declaration => {
      const tracks = postcss.list.space(declaration.value).length;
      if (rule.parent?.type === 'root') desktop = tracks;
      if (rule.parent?.type === 'atrule' && rule.parent.name === 'container' && /max-width/.test(rule.parent.params)) narrow = tracks;
    });
  });
  assert.equal(desktop, 2);
  assert.equal(narrow, 1);
});
