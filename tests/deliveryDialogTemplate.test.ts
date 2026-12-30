import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as model from '../src/components/Delivery/model.ts';

// Exercise the dialog's row projection and event handlers without mounting services.
function load(name: string) {
  const source = readFileSync(new URL(`../src/components/Delivery/${name}.tsx`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } });
  const state: unknown[] = [];
  let cursor = 0;
  const jsx = (type: unknown, props: Record<string, unknown>) => ({ type, props });
  const react = {
    useEffect() {},
    useRef: (current: unknown) => ({ current }),
    useState(initial: unknown) {
      const key = cursor++;
      if (!(key in state)) state[key] = initial;
      return [state[key], (next: unknown) => { state[key] = typeof next === 'function' ? next(state[key]) : next; }];
    },
  };
  const imports: Record<string, unknown> = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, './model': model,
    'date-fns': { parseISO: String }, '@/lib/typedDate': { formatDisplayDate: String },
    'react-dom': { createPortal: (node: unknown) => node },
  };
  const exports: Record<string, (props: object) => Node> = {};
  new Function('exports', 'require', 'document', outputText)(exports, (id: string) =>
    imports[id] ?? new Proxy({}, { get: (_, key) => key }), {});
  return (props: object) => { cursor = 0; return exports[name](props); };
}

type Node = { type: string | ((props: object) => Node); props: {
  children?: Node[]; columns: {key: string; render: (row: object) => Node}[];
  data: {id: string; difference?: number}[]; variant: string; fillTemplate: boolean;
  surfaceClassName: string; headerRowClassName: string; footer: Node;
  type?: string; value: string; 'aria-invalid': boolean; onChange: (e: {target: {value: string}}) => void;
} };
function nodes(root: Node | Node[]): Node[] {
  if (!root || typeof root !== 'object') return [];
  if (Array.isArray(root)) return root.flatMap(nodes);
  if (typeof root.type === 'function') return nodes(root.type(root.props));
  return [root, ...nodes(root.props.children ?? [])];
}
function grid(tree: Node) {
  const table = nodes(tree).find(n => n.type === 'DataTable');
  if (!table) throw new Error('Missing DataTable');
  assert.equal(table.props.variant, 'plain');
  assert.equal(table.props.fillTemplate, true);
  assert.equal(table.props.surfaceClassName, 'rounded-lg border-0 bg-white dark:bg-card shadow-none');
  assert.equal(table.props.headerRowClassName, '[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground');
  return table.props;
}
const line = { woId: 'wo-a', client: 'A', code: 'PO-A', color: 'Blue', size: 'S', available: 20, plan: 20, delivered: 12, received: 0, qty: 12 };
const lines = [line, { ...line, woId: 'wo-b', color: 'Red', qty: 3 }];

test('create keeps stable grid columns across quantity edits, validation and filtering', () => {
  const render = load('DeliveryDialog');
  const create = () => render({ task: { type: 'create' }, available: lines, write: true });
  const { columns } = grid(create());
  const edit = (value: string) => {
    const table = grid(create());
    assert.equal(table.columns, columns);
    const input = columns.find(c => c.key === 'quantity')!.render(table.data[0]);
    input.props.onChange({ target: { value } });
    const next = grid(create());
    assert.equal(next.columns, columns);
    const updated = columns.find(c => c.key === 'quantity')!.render(next.data[0]);
    assert.equal(updated.props.value, value);
    return updated.props['aria-invalid'];
  };
  assert.equal(edit('1'), false);
  assert.equal(edit('21'), true);
  assert.equal(edit('12'), false);
  const search = nodes(create()).find(n => n.type === 'Input' && n.props.type === 'search')!;
  search.props.onChange({ target: { value: 'red' } });
  assert.deepEqual(grid(create()).data.map(row => row.id), ['wo-b']);
  assert.match(JSON.stringify(create()), /1," variasi · ",12," pcs"/);
});

test('close preserves the signed difference and work-order identity', () => {
  const table = grid(load('DeliveryDialog')({ task: { type: 'close', order: { lines } }, available: [] }));
  assert.deepEqual(table.data.map(row => [row.id, row.difference]), [['wo-a', -8], ['wo-b', -8]]);
});

test('delivery keeps a shipment list without redundant sender or parcel fields', () => {
  const page = readFileSync(new URL('../src/pages/DeliveryPage.tsx', import.meta.url), 'utf8');
  const dialog = readFileSync(new URL('../src/components/Delivery/DeliveryDialog.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /Rekonsiliasi|Cari surat jalan|s\.packages/);
  assert.doesNotMatch(dialog, /Jumlah Paket|delivery-packages|Nama Pengirim/);
  assert.match(dialog, /Keterangan/);
  assert.doesNotMatch(dialog, /Alamat Client|delivery-address|Pilih pihak yang memesan/);
  assert.match(dialog, /DeliveryDocument/);
});