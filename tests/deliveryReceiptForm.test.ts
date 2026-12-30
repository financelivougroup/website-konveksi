import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as model from '../src/components/Delivery/model.ts';
import * as receiptModel from '../src/components/Delivery/receipt.ts';

type VNode = { type: string | ((props: Record<string, unknown>) => VNode); props: Record<string, unknown> };

function transpile(name: string) {
  const source = readFileSync(new URL(`../src/components/Delivery/${name}.tsx`, import.meta.url), 'utf8');
  return ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } }).outputText;
}

function nodes(value: unknown, out: VNode[] = []): VNode[] {
  if (!value || typeof value !== 'object') return out;
  if (Array.isArray(value)) { for (const item of value) nodes(item, out); return out; }
  const node = value as VNode;
  if (typeof node.type === 'function') { nodes(node.type(node.props), out); return out; }
  out.push(node);
  nodes(node.props?.children, out);
  return out;
}

function text(value: unknown): string {
  if (value == null || value === false) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(text).join('');
  const node = value as VNode;
  if (typeof node.type === 'function') return text(node.type(node.props));
  return text(node.props?.children);
}

async function flush() {
  await new Promise(resolve => setTimeout(resolve, 0));
}

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());
const SHIPMENT_ID = '11111111-1111-4111-8111-111111111111';
const RECEIPT_ID = '22222222-2222-4222-8222-222222222222';

function line(overrides: Record<string, unknown> = {}) {
  return {
    woId: 'wo-a', orderId: 'order-a', code: 'KPK-001', product: 'Kemeja', color: 'Navy', size: 'M',
    qty: 10, note: '', received: 4, ...overrides,
  };
}

function shipment(overrides: Record<string, unknown> = {}) {
  return {
    id: SHIPMENT_ID, number: 'SJ/202612/00001', client: 'PT Contoh', date: today, sender: 'Konveksi Livou',
    address: 'Jl. Merdeka', receiver: null, receivedDate: null, bookedBy: 'CLIENT', dispatchedDate: today,
    carrier: 'Pickup', tracking: null, logistics: null, partialView: false,
    lines: [line(), line({ woId: 'wo-b', size: 'L', qty: 6, received: 0 })],
    receipts: [],
    ...overrides,
  };
}

function load() {
  const state: unknown[] = [];
  const refs: unknown[] = [];
  let cursor = 0;
  let refCursor = 0;
  let uuidCount = 0;
  let failures = 0;
  const calls: Record<string, unknown>[] = [];
  const saved: [string, string | undefined][] = [];
  const evidenceCalls: [string, string][] = [];
  const jsx = (type: VNode['type'], props: Record<string, unknown>) => ({ type, props: props ?? {} });
  const react = {
    useRef(current: unknown) {
      const key = refCursor++;
      if (!(key in refs)) refs[key] = { current };
      return refs[key];
    },
    useState(initial: unknown) {
      const key = cursor++;
      if (!(key in state)) state[key] = initial;
      return [state[key], (next: unknown) => { state[key] = typeof next === 'function' ? next(state[key]) : next; }];
    },
    useEffect() {},
  };
  const imports: Record<string, unknown> = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'date-fns': { parseISO: (value: string) => new Date(value) },
    '@/components/AppDatePicker': { AppDatePicker: 'AppDatePicker' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/input': { Input: 'Input' },
    '@/components/ui/label': { Label: 'Label' },
    '@/components/Table/DataTable': { DataTable: 'DataTable' },
    '@/lib/typedDate': { formatDisplayDate: (value: string) => value },
    '@/lib/utils': { randomUuid: () => `uuid-${++uuidCount}` },
    '@/services/delivery': {
      receiveDeliveryPartial: async (input: Record<string, unknown>) => {
        calls.push(input);
        if (failures > 0) { failures--; throw new Error('Gagal jaringan.'); }
        return { id: RECEIPT_ID, shipment: shipment() };
      },
      receiptEvidence: async (id: string, kind: string) => {
        evidenceCalls.push([id, kind]);
        return 'data:image/png;base64,QUJD';
      },
    },
    './model': model,
    './receipt': receiptModel,
  };
  const exports = {} as Record<string, (props: Record<string, unknown>) => VNode>;
  new Function('exports', 'require', 'document', transpile('ReceiptForm'))(exports, (id: string) =>
    imports[id] ?? new Proxy({}, { get: (_, key) => key }), { body: null });
  return {
    calls, saved, evidenceCalls,
    fail(count: number) { failures = count; },
    renderForm(overrides: Record<string, unknown> = {}) {
      cursor = 0;
      refCursor = 0;
      return exports.ReceiptForm({ shipment: shipment(overrides), saved: (message: string, number?: string) => { saved.push([message, number]); } });
    },
    renderHistory(overrides: Record<string, unknown> = {}) {
      cursor = 0;
      refCursor = 0;
      return exports.ReceiptHistory({ shipment: shipment(overrides) });
    },
  };
}

function table(tree: VNode) {
  const node = nodes(tree).find(item => item.type === 'DataTable');
  if (!node) throw new Error('Missing DataTable');
  return node.props as {
    columns: { key: string; render: (row: Record<string, unknown>) => VNode }[];
    data: Record<string, unknown>[];
  };
}

function quantityInput(tree: VNode, index: number) {
  const { columns, data } = table(tree);
  return columns.find(column => column.key === 'quantity')!.render(data[index]);
}

function input(tree: VNode, id: string) {
  const node = nodes(tree).find(item => item.type === 'Input' && item.props.id === id);
  if (!node) throw new Error(`Missing Input ${id}`);
  return node;
}

function proof(tree: VNode, id: string) {
  const node = nodes(tree).find(item => item.type === 'FileField' && item.props.id === id);
  if (!node) throw new Error(`Missing FileField ${id}`);
  return node;
}

function saveButton(tree: VNode) {
  const node = nodes(tree).find(item => item.type === 'Button' && /Simpan Penerimaan Sebagian|Menyimpan/.test(text(item.props.children)));
  if (!node) throw new Error('Missing save button');
  return node;
}

test('penerimaan paling awal pada tanggal kirim aktual meski SJ terbit setelahnya', () => {
  const app = load();
  const render = () => app.renderForm({ date: '2020-01-03', dispatchedDate: '2020-01-02' });
  const tree = render();
  const date = nodes(tree).find(node => node.props.id === 'receipt-date')!.props;
  assert.deepEqual(date.minDate, new Date('2020-01-02'));
  input(tree, 'receipt-receiver').props.onChange({ target: { value: 'Budi' } });
  quantityInput(tree, 0).props.onChange({ target: { value: '1' } });
  date.onChange('2020-01-01');
  assert.equal(saveButton(render()).props.disabled, true);
  date.onChange('2020-01-02');
  assert.equal(saveButton(render()).props.disabled, false);
});

test('receipt form starts blank, shows sent/received/remaining and allows a subset', async () => {
  const app = load();
  let tree = app.renderForm();
  assert.match(text(tree), /Terima Sebagian/);
  assert.match(text(tree), /Biarkan kosong untuk variasi yang belum diterima/);
  const rows = table(tree).data;
  assert.deepEqual(rows.map(row => [row.id, row.sent, row.received, row.remaining]), [
    ['wo-a', 10, 4, 6],
    ['wo-b', 6, 0, 6],
  ]);
  assert.equal(quantityInput(tree, 0).props.value, '');
  assert.equal(quantityInput(tree, 1).props.value, '');
  assert.equal(quantityInput(tree, 0).props.placeholder, '—');
  assert.equal(saveButton(tree).props.disabled, true, 'receiver and at least one quantity are required');

  input(tree, 'receipt-receiver').props.onChange({ target: { value: ' Budi ' } });
  tree = app.renderForm();
  assert.equal(saveButton(tree).props.disabled, true, 'blank quantities are not a receipt');
  quantityInput(tree, 0).props.onChange({ target: { value: '7' } });
  tree = app.renderForm();
  assert.equal(quantityInput(tree, 0).props['aria-invalid'], true, 'over-receipt is flagged');
  assert.equal(saveButton(tree).props.disabled, true);

  quantityInput(tree, 0).props.onChange({ target: { value: '3' } });
  tree = app.renderForm();
  assert.equal(quantityInput(tree, 0).props['aria-invalid'], false);
  assert.equal(quantityInput(tree, 1).props.value, '', 'untouched lines stay blank');
  assert.equal(saveButton(tree).props.disabled, false);
  assert.deepEqual(table(tree).data.map(row => row.remaining), [6, 6], 'remaining pieces stay visible');

  saveButton(tree).props.onClick();
  await flush();
  assert.equal(app.calls.length, 1);
  assert.deepEqual(app.calls[0], {
    id: SHIPMENT_ID, noteId: 'uuid-1', date: today, receiver: 'Budi',
    lines: [{ woId: 'wo-a', qty: 3 }], photo: null, signature: null,
  });
  assert.deepEqual(app.saved, [['Penerimaan sebagian SJ/202612/00001 dicatat.', 'SJ/202612/00001']]);
});

test('receipt form keeps the note UUID stable across retries and changes it when the payload changes', async () => {
  const app = load();
  app.fail(2);
  let tree = app.renderForm();
  input(tree, 'receipt-receiver').props.onChange({ target: { value: 'Budi' } });
  quantityInput(tree, 0).props.onChange({ target: { value: '2' } });
  tree = app.renderForm();
  saveButton(tree).props.onClick();
  await flush();
  tree = app.renderForm();
  assert.match(text(tree), /Gagal jaringan/);
  assert.equal(saveButton(tree).props.disabled, false, 'failure unlocks the form for a retry');
  assert.equal(app.saved.length, 0);

  saveButton(tree).props.onClick();
  await flush();
  tree = app.renderForm();
  assert.equal(app.calls.length, 2);
  assert.equal(app.calls[0].noteId, 'uuid-1');
  assert.equal(app.calls[1].noteId, 'uuid-1', 'same payload reuses the same idempotency UUID');

  quantityInput(tree, 1).props.onChange({ target: { value: '2' } });
  tree = app.renderForm();
  saveButton(tree).props.onClick();
  await flush();
  assert.equal(app.calls.length, 3);
  assert.equal(app.calls[2].noteId, 'uuid-2', 'changed payload gets a new UUID');
  assert.deepEqual(app.calls[2].lines, [{ woId: 'wo-a', qty: 2 }, { woId: 'wo-b', qty: 2 }]);
  assert.deepEqual(app.saved, [['Penerimaan sebagian SJ/202612/00001 dicatat.', 'SJ/202612/00001']]);
});

test('receipt form accepts optional photo and signature and blocks invalid files', async () => {
  const app = load();
  let tree = app.renderForm();
  input(tree, 'receipt-receiver').props.onChange({ target: { value: 'Budi' } });
  quantityInput(tree, 0).props.onChange({ target: { value: '1' } });
  tree = app.renderForm();
  assert.equal(saveButton(tree).props.disabled, false, 'proofs are optional');

  proof(tree, 'receipt-photo').props.onChange(new File(['x'], 'x.txt', { type: 'text/plain' }));
  tree = app.renderForm();
  assert.equal(saveButton(tree).props.disabled, true);
  assert.match(text(tree), /Gunakan JPG, PNG atau WebP maksimal 3 MB/);

  const photo = new File(['photo'], 'foto.png', { type: 'image/png' });
  proof(tree, 'receipt-photo').props.onChange(photo);
  tree = app.renderForm();
  assert.equal(saveButton(tree).props.disabled, false);
  proof(tree, 'receipt-signature').props.onChange(new File(['x'], 'x.pdf', { type: 'application/pdf' }));
  tree = app.renderForm();
  assert.equal(saveButton(tree).props.disabled, true);
  const signature = new File(['sign'], 'ttd.webp', { type: 'image/webp' });
  proof(tree, 'receipt-signature').props.onChange(signature);
  tree = app.renderForm();
  assert.equal(saveButton(tree).props.disabled, false);
  saveButton(tree).props.onClick();
  await flush();
  assert.equal(app.calls.length, 1);
  assert.equal(app.calls[0].photo, photo);
  assert.equal(app.calls[0].signature, signature);
});

test('receipt form treats legacy receivedDate as fully received without line quantities', () => {
  const app = load();
  const tree = app.renderForm({
    receivedDate: today,
    lines: [line({ received: undefined }), line({ woId: 'wo-b', qty: 6, received: undefined })],
  });
  assert.match(text(tree), /Semua barang pada surat jalan ini sudah diterima/);
  assert.equal(nodes(tree).some(node => node.type === 'DataTable'), false);
});

test('receipt history lists receipts and opens photo or signature proof on demand', async () => {
  const app = load();
  const receipts = [{
    id: RECEIPT_ID, date: today, receiver: 'Budi', lines: [{ woId: 'wo-a', qty: 2 }],
    hasPhoto: true, hasSignature: true,
  }];
  let tree = app.renderHistory({ receipts });
  assert.match(text(tree), /Riwayat Penerimaan/);
  assert.match(text(tree), /Budi/);
  assert.match(text(tree), /KPK-001 · Kemeja \(Navy \/ M\): 2 pcs/);
  assert.deepEqual(app.evidenceCalls, []);
  const buttons = nodes(tree).filter(node => node.type === 'Button');
  assert.deepEqual(buttons.map(button => text(button.props.children)), ['Foto penerimaan', 'Tanda tangan penerima']);

  buttons[0].props.onClick();
  await flush();
  tree = app.renderHistory({ receipts });
  assert.deepEqual(app.evidenceCalls, [[RECEIPT_ID, 'photo']]);
  const image = nodes(tree).find(node => node.type === 'img');
  assert.equal(image?.props.src, 'data:image/png;base64,QUJD');
  assert.match(String(image?.props.alt), /Foto penerimaan Budi/);

  nodes(tree).filter(node => node.type === 'Button')[1].props.onClick();
  await flush();
  tree = app.renderHistory({ receipts });
  assert.deepEqual(app.evidenceCalls, [[RECEIPT_ID, 'photo'], [RECEIPT_ID, 'signature']]);
  assert.match(String(nodes(tree).find(node => node.type === 'img')?.props.alt), /Tanda tangan penerima Budi/);

  assert.equal(app.renderHistory({ receipts: [] }), null, 'shipments without receipts show no history');
});
