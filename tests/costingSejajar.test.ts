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

type Element = ReactElement<{ children?: ReactNode; className?: string; 'aria-label'?: string; inputMode?: string; disabled?: boolean; value?: string; onClick?: () => void; onChange?: (event: { target: { value: string } }) => void }>;
function elements(tree: ReactNode): Element[] {
  return Children.toArray(tree).flatMap(node => isValidElement<Element['props']>(node) ? [node, ...elements(node.props.children)] : []);
}
function text(tree: ReactNode): string {
  return Children.toArray(tree).map(node => isValidElement<Element['props']>(node) ? text(node.props.children) : String(node)).join(' ');
}

type Prices = { key: string; value: number | null }[];
const tick = () => new Promise(resolve => setImmediate(resolve));
async function mountCosting({ readOnly = false, stage = 'COSTING', history = async (): Promise<Map<string, number> | null> => null,
  stored = [{ key: 'jahit', value: 12000 }, { key: 'margin', value: 500 }] as Prices } = {}) {
  const saves: Prices[] = [];
  const cleanup: (() => void)[] = [];
  const state: unknown[] = [];
  let cursor = 0;
  const hooks = {
    useState(initial: unknown) {
      const index = cursor++;
      if (index === state.length) state.push(initial);
      return [state[index], (value: unknown) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
    },
    useRef(initial: unknown) { return hooks.useState({ current: initial })[0]; },
    useEffect(effect: () => () => void) { if (!loaded) cleanup.push(effect()); },
  };
  let loaded = false;
  const service = {
    fetchById: async () => ({ data: { id: 'test-costing', pricing: { components: stored } } }),
    saveOrderPrice: async (id: string, rows: Prices) => {
      assert.equal(id, 'test-costing');
      saves.push(rows);
      return { error: null };
    },
    fetchMaterialSourcing: async () => ({ data: { rows: [
      { materialId: 'Katun', providedBy: 'KONVEKSI', unit: 'm', unitPrice: 4000, sizeRates: [{ size: 'XL', qtyPerPiece: 1.5 }] },
      { materialId: 'Pita', providedBy: 'CLIENT', unit: 'm', qtyPerPiece: 1, unitPrice: null },
      { materialId: 'Karet', providedBy: 'KONVEKSI', unit: 'm', qtyPerPiece: 1, unitPrice: null },
    ] } }),
  };
  const exports = {} as { CostingPanel: (props: { orderId: string; readOnly: boolean }) => Element };
  vm.runInNewContext(panel, { exports, AbortController, require(name: string) {
    if (name.endsWith('.css')) return {};
    if (name === 'react') return hooks;
    if (name === '@/lib/costingSummary') return costingSummary;
    if (name === 'react/jsx-runtime') return jsx;
    if (name === '@/services/productionOrders') return service;
    if (name === '@/services/costingRestock') return { fetchRestockPrices: history };
    if (name === '@/types/pipeline') return { ORDER_PRICE_COMPONENTS };
    if (name === '@/contexts/AuthContext') return { useAuth: () => ({ profile: { role: 'owner' } }) };
    if (name === '@/lib/productionBoardLifecycle') return { PRODUCTION_LIFECYCLE_WRITE_ROLES: ['owner'], canApproveProductionCosting: () => true };
    if (name === '@/lib/costingErrors' || name === '@/lib/tableStyles') return {};
    if (name === '@/components/ListSkeleton') return { ListSkeleton: 'ListSkeleton' };
    if (name === 'lucide-react' || name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => String(key) });
    throw new Error(name);
  } });
  const props = { orderId: 'test-costing', readOnly, stage };
  const render = () => { cursor = 0; return exports.CostingPanel(props); };
  render();
  await tick();
  loaded = true;
  return {
    render, saves, unmount: () => cleanup.forEach(fn => fn()),
    field: (label: string) => elements(render()).find(node => node.props['aria-label'] === `${label} per pcs`)!.props,
    click: (label: string) => elements(render()).find(node => node.type === 'Button' && text(node).trim() === label)!.props.onClick!(),
  };
}

async function renderCosting(readOnly = false) {
  return (await mountCosting({ readOnly })).render();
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
test('history is an editable draft, preserves stored zero and current material, survives explicit save and reopen', async () => {
  const history = async () => new Map([['jahit', 20000], ['potong', 2000], ['margin', 800]]);
  const view = await mountCosting({ history, stored: [{ key: 'margin', value: 0 }] });
  assert.equal(view.field('Jahit').value, '20.000');
  assert.equal(view.field('Margin').value, '0');
  assert.equal(view.field('Material Basic').value, '6.000');
  assert.equal(view.field('Obras').value, '');
  assert.equal(view.saves.length, 0);
  view.field('Jahit').onChange!({ target: { value: '23.500' } });
  view.click('Submit');
  await tick();
  assert.equal(view.saves.length, 1);
  assert.equal(view.saves[0].find(row => row.key === 'jahit')?.value, 23500);
  assert.equal(view.saves[0].find(row => row.key === 'material_basic')?.value, 6000);
  const reopened = await mountCosting({ history, stored: view.saves[0] });
  assert.equal(reopened.field('Jahit').value, '23.500');
  assert.equal(reopened.field('Margin').value, '0');
});

test('slow history respects typing, explicit clearing, reset, unmount and save', async () => {
  for (const action of ['edit', 'reset', 'unmount', 'save']) {
    const pending = Promise.withResolvers<Map<string, number>>();
    const view = await mountCosting({ history: () => pending.promise });
    view.field('Potong').onChange!({ target: { value: '900' } });
    view.field('Obras').onChange!({ target: { value: '1' } });
    view.field('Obras').onChange!({ target: { value: '' } });
    if (action === 'reset') view.click('Atur ulang');
    if (action === 'unmount') view.unmount();
    if (action === 'save') view.click('Submit');
    pending.resolve(new Map([['potong', 100], ['obras', 200], ['finishing', 300]]));
    await tick();
    assert.equal(view.field('Potong').value, action === 'reset' ? '' : '900');
    assert.equal(view.field('Obras').value, '');
    assert.equal(view.field('Finishing').value, action === 'edit' ? '300' : '');
  }
});

test('no history for locked stages; errors leave manual pricing available', async () => {
  let calls = 0;
  const history = async () => { calls++; throw new Error('denied'); };
  await mountCosting({ history, readOnly: true });
  await mountCosting({ history, stage: 'RECEIVE' });
  assert.equal(calls, 0);
  const view = await mountCosting({ history });
  assert.equal(calls, 1);
  view.field('Potong').onChange!({ target: { value: '123' } });
  assert.equal(view.field('Potong').value, '123');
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
