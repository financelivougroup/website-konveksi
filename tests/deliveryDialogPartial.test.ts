import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as model from '../src/components/Delivery/model.ts';

type VNode = { type: string | ((props: Record<string, unknown>) => VNode); props: Record<string, unknown> };

function loadDialog() {
  const source = readFileSync(new URL('../src/components/Delivery/DeliveryDialog.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } });
  const state: unknown[] = [];
  const refs: unknown[] = [];
  let cursor = 0;
  let refCursor = 0;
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
    'lucide-react': { Printer: 'Printer' },
    '@/components/AppDatePicker': { AppDatePicker: 'AppDatePicker' },
    '@/components/AppSelect': { AppSelect: 'AppSelect' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/input': { Input: 'Input' },
    '@/components/ui/label': { Label: 'Label' },
    '@/components/ui/dialog': {
      Dialog: 'Dialog', DialogContent: 'DialogContent', DialogFooter: 'DialogFooter', DialogHeader: 'DialogHeader', DialogTitle: 'DialogTitle',
    },
    '@/components/Table/DataTable': { DataTable: 'DataTable' },
    '@/lib/utils': { randomUuid: () => 'uuid-1' },
    '@/services/delivery': {
      closeDelivery: async () => {}, createDelivery: async () => 'SJ/202612/00001',
      receiveDelivery: async () => {}, receiveDeliveryPartial: async () => ({ id: 'r', shipment: null }),
      receiptEvidence: async () => '',
    },
    './DispatchPanel': { DispatchPanel: 'DispatchPanel' },
    './ReceiptForm': { ReceiptForm: 'ReceiptForm', ReceiptHistory: 'ReceiptHistory' },
    './ShipmentDetail': { DeliveryDocument: 'DeliveryDocument', ShipmentDetail: 'ShipmentDetail' },
    './model': model,
  };
  const exports = {} as Record<string, (props: Record<string, unknown>) => VNode>;
  new Function('exports', 'require', outputText)(exports, (id: string) =>
    imports[id] ?? new Proxy({}, { get: (_, key) => key }));
  return {
    render(props: Record<string, unknown>) {
      cursor = 0;
      refCursor = 0;
      return exports.DeliveryDialog(props);
    },
  };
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

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());
const SHIPMENT_ID = '11111111-1111-4111-8111-111111111111';
const RECEIPT_ID = '22222222-2222-4222-8222-222222222222';

function shipment(overrides: Record<string, unknown> = {}) {
  return {
    id: SHIPMENT_ID, number: 'SJ/202612/00001', client: 'PT Contoh', date: today, sender: 'Konveksi Livou',
    address: 'Jl. Merdeka', receiver: null, receivedDate: null, bookedBy: 'CLIENT', dispatchedDate: today,
    carrier: 'Pickup', tracking: null, logistics: null, partialView: false,
    lines: [{ woId: 'wo-a', orderId: 'order-a', code: 'KPK-001', product: 'Kemeja', color: 'Navy', size: 'M', qty: 10, note: '', received: 4 }],
    receipts: [],
    ...overrides,
  };
}

const baseProps = { available: [], write: true, dismiss: () => {}, saved: () => {} };

test('receivePartial task opens the receipt form and history without legacy dialog actions', () => {
  const dialog = loadDialog();
  const item = shipment();
  const tree = dialog.render({ ...baseProps, task: { type: 'receivePartial', shipment: item } });
  const all = nodes(tree);
  assert.match(text(tree), /Terima Sebagian · SJ\/202612\/00001/);
  const form = all.find(node => node.type === 'ReceiptForm');
  assert.ok(form, 'receipt form is rendered');
  assert.equal(form!.props.shipment, item);
  assert.ok(all.some(node => node.type === 'ReceiptHistory' && node.props.shipment === item));
  assert.ok(all.some(node => node.type === 'ShipmentDetail'));
  assert.equal(all.some(node => node.type === 'DispatchPanel'), false);
  assert.equal(all.some(node => node.type === 'DialogFooter'), false);
  assert.equal(all.some(node => /Konfirmasi Penerimaan|Simpan Penerimaan|Simpan Surat Jalan|Batal/.test(text(node.props.children))), false);
});

test('detail keeps the legacy full receipt for shipments without receipt history', () => {
  const dialog = loadDialog();
  const item = shipment();
  const tree = dialog.render({ ...baseProps, task: { type: 'detail', shipment: item } });
  const all = nodes(tree);
  assert.match(text(tree), /Surat Jalan · SJ\/202612\/00001/);
  assert.ok(all.some(node => node.type === 'ReceiptHistory'));
  assert.ok(all.some(node => node.type === 'DispatchPanel'));
  const confirm = all.find(node => node.type === 'Button' && text(node.props.children) === 'Konfirmasi Penerimaan');
  assert.ok(confirm, 'old full-receipt flow remains available');
  assert.ok(all.some(node => node.type === 'Button' && text(node.props.children) === 'Cetak / PDF'));
});

test('detail hides the legacy full receipt once partial receipt history exists', () => {
  const dialog = loadDialog();
  const item = shipment({
    receipts: [{ id: RECEIPT_ID, date: today, receiver: 'Budi', lines: [{ woId: 'wo-a', qty: 2 }], hasPhoto: false, hasSignature: false }],
  });
  const tree = dialog.render({ ...baseProps, task: { type: 'detail', shipment: item } });
  const all = nodes(tree);
  assert.equal(all.some(node => node.type === 'Button' && text(node.props.children) === 'Konfirmasi Penerimaan'), false);
  assert.ok(all.some(node => node.type === 'ReceiptHistory' && node.props.shipment === item));
});
