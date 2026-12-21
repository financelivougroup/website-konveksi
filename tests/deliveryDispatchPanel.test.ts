import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as model from '../src/components/Delivery/model.ts';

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

function byId(tree: unknown, type: string, id: string) {
  return nodes(tree).find(node => node.type === type && node.props.id === id);
}

function button(tree: unknown) {
  return nodes(tree).find(node => node.type === 'Button');
}

async function flush() {
  await new Promise(resolve => setTimeout(resolve, 0));
}

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());

function loadPanel() {
  const state: unknown[] = [];
  const refs: unknown[] = [];
  let cursor = 0;
  let refCursor = 0;
  const calls: Record<string, unknown>[] = [];
  const saved: [string, string | undefined][] = [];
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
  };
  const imports: Record<string, unknown> = {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'date-fns': { parseISO: (value: string) => new Date(value) },
    '@/components/AppDatePicker': { AppDatePicker: 'AppDatePicker' },
    '@/components/AppSelect': { AppSelect: 'AppSelect' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/input': { Input: 'Input' },
    '@/components/ui/label': { Label: 'Label' },
    '@/lib/typedDate': { formatDisplayDate: (value: string) => value },
    '@/lib/utils': { formatCurrency: (value: number) => `Rp ${value}` },
    '@/services/delivery': { dispatchDelivery: async (input: Record<string, unknown>) => { calls.push(input); } },
  };
  const exports: Record<string, (props: Record<string, unknown>) => VNode> = {};
  new Function('exports', 'require', 'document', transpile('DispatchPanel'))(exports, (id: string) =>
    imports[id] ?? new Proxy({}, { get: (_, key) => key }), { body: null });
  return {
    calls,
    saved,
    render(shipment: Record<string, unknown>, write = true) {
      cursor = 0;
      refCursor = 0;
      return exports.DispatchPanel({ shipment, write, saved: (message: string, number?: string) => { saved.push([message, number]); } });
    },
  };
}

function shipment(overrides: Record<string, unknown> = {}) {
  return {
    id: '2f8a2e6a-1f0c-4a5b-9c7e-0d5f1e3b4a6c',
    number: 'SJ/202612/00001',
    client: 'PT Contoh',
    date: today,
    sender: 'Konveksi Livou',
    address: 'Jl. Merdeka No. 10',
    receiver: null,
    receivedDate: null,
    bookedBy: null,
    dispatchedDate: null,
    carrier: null,
    tracking: null,
    logistics: null,
    partialView: false,
    lines: [{ woId: 'wo-a', orderId: 'order-a', code: 'KPK-001', product: 'Kemeja', color: 'Navy', size: 'M', qty: 12, note: '' }],
    ...overrides,
  };
}

test('legacy pending shipment requires an explicit booking choice and client dispatch carries no invoice', async () => {
  const panel = loadPanel();
  let tree = panel.render(shipment());
  let all = nodes(tree);
  assert.ok(byId(tree, 'AppSelect', 'dispatch-booked-by'), 'legacy bookedBy:null allows choosing at dispatch');
  assert.deepEqual(byId(tree, 'AppSelect', 'dispatch-booked-by')!.props.options, [
    { value: 'KONVEKSI', label: 'Konveksi (invoice pengiriman)' },
    { value: 'CLIENT', label: 'Client (tanpa biaya)' },
  ]);
  assert.equal(byId(tree, 'AppSelect', 'dispatch-booked-by')!.props.value, '');
  assert.equal(button(tree)!.props.disabled, true);
  assert.equal(all.some(node => node.props.id === 'dispatch-invoice-file'), false);

  byId(tree, 'Input', 'dispatch-carrier')!.props.onChange({ target: { value: ' Andi (ambil sendiri) ' } });
  tree = panel.render(shipment());
  assert.equal(button(tree)!.props.disabled, true, 'carrier alone cannot dispatch without a booking choice');

  byId(tree, 'AppSelect', 'dispatch-booked-by')!.props.onValueChange('CLIENT');
  tree = panel.render(shipment());
  all = nodes(tree);
  assert.equal(all.some(node => node.props.id === 'dispatch-invoice-file'), false, 'client booking has no fee fields');
  assert.match(text(tree), /Client memesan pengiriman sendiri; tanpa biaya pengiriman\./);
  assert.equal(button(tree)!.props.disabled, false);

  byId(tree, 'Input', 'dispatch-tracking')!.props.onChange({ target: { value: '  RESI-9  ' } });
  tree = panel.render(shipment());
  button(tree)!.props.onClick();
  await flush();

  assert.deepEqual(panel.calls, [{
    id: shipment().id, bookedBy: 'CLIENT', date: today, carrier: 'Andi (ambil sendiri)', tracking: 'RESI-9',
  }]);
  assert.deepEqual(panel.saved, [[`Pengiriman ${shipment().number} dikonfirmasi.`, shipment().number]]);
});

test('konveksi dispatch keeps invoice optional and validates the 3 MB PDF or image attachment', async () => {
  const panel = loadPanel();
  let tree = panel.render(shipment({ bookedBy: 'KONVEKSI' }));
  assert.equal(byId(tree, 'AppSelect', 'dispatch-booked-by'), undefined, 'stored booking stays fixed');
  assert.match(text(tree), /Konveksi/);

  byId(tree, 'Input', 'dispatch-carrier')!.props.onChange({ target: { value: 'JNE' } });
  tree = panel.render(shipment({ bookedBy: 'KONVEKSI' }));
  assert.equal(button(tree)!.props.disabled, false, 'invoice can be added later');

  byId(tree, 'Input', 'dispatch-invoice-reference')!.props.onChange({ target: { value: 'INV-77' } });
  byId(tree, 'Input', 'dispatch-invoice-amount')!.props.onChange({ target: { value: '150000' } });
  const tooBig = new File([Buffer.alloc(3 * 1024 * 1024 + 1)], 'invoice.pdf', { type: 'application/pdf' });
  byId(tree, 'Input', 'dispatch-invoice-file')!.props.onChange({ target: { files: [tooBig] } });
  tree = panel.render(shipment({ bookedBy: 'KONVEKSI' }));
  assert.equal(button(tree)!.props.disabled, true);
  assert.match(text(tree), /Gunakan PDF, JPG, PNG, atau WebP maksimal 3 MB\./);

  const wrongType = new File(['x'], 'invoice.txt', { type: 'text/plain' });
  byId(tree, 'Input', 'dispatch-invoice-file')!.props.onChange({ target: { files: [wrongType] } });
  tree = panel.render(shipment({ bookedBy: 'KONVEKSI' }));
  assert.equal(button(tree)!.props.disabled, true);
  assert.match(text(tree), /Gunakan PDF, JPG, PNG, atau WebP maksimal 3 MB\./);

  const invoice = new File(['pdf'], 'invoice.pdf', { type: 'application/pdf' });
  byId(tree, 'Input', 'dispatch-invoice-file')!.props.onChange({ target: { files: [invoice] } });
  tree = panel.render(shipment({ bookedBy: 'KONVEKSI' }));
  assert.equal(button(tree)!.props.disabled, false);
  button(tree)!.props.onClick();
  await flush();
  assert.deepEqual(panel.calls, [{
    id: shipment().id, bookedBy: 'KONVEKSI', date: today, carrier: 'JNE', tracking: '',
    invoice: { reference: 'INV-77', amount: 150000, file: invoice },
  }]);

  const later = loadPanel();
  let laterTree = later.render(shipment({ bookedBy: 'KONVEKSI' }));
  byId(laterTree, 'Input', 'dispatch-carrier')!.props.onChange({ target: { value: 'Ambil sendiri' } });
  laterTree = later.render(shipment({ bookedBy: 'KONVEKSI' }));
  button(laterTree)!.props.onClick();
  await flush();
  assert.deepEqual(later.calls, [{
    id: shipment().id, bookedBy: 'KONVEKSI', date: today, carrier: 'Ambil sendiri', tracking: '',
  }]);
});

test('dispatched shipment shows transport and logistics summary without dispatch controls', () => {
  const panel = loadPanel();
  const tree = panel.render(shipment({
    bookedBy: 'KONVEKSI', dispatchedDate: today, carrier: 'JNE', tracking: 'JNE-1',
    logistics: { number: 'FIN-01', reference: 'INV-77', amount: 150000, date: today },
  }));
  assert.equal(button(tree), undefined);
  assert.equal(nodes(tree).some(node => node.props.id?.toString().startsWith('dispatch-')), false);
  const copy = text(tree);
  assert.match(copy, /Konveksi/);
  assert.match(copy, /JNE/);
  assert.match(copy, /JNE-1/);
  assert.match(copy, /FIN-01/);
  assert.match(copy, /Rp 150000/);
});

test('receipt proof stays behind dispatch and create requires an explicit booking', async () => {
  function loadDialog() {
    const state: unknown[] = [];
    let cursor = 0;
    const created: Record<string, unknown>[] = [];
    const jsx = (type: VNode['type'], props: Record<string, unknown>) => ({ type, props: props ?? {} });
    const react = {
      useRef: (current: unknown) => ({ current }),
      useState(initial: unknown) {
        const key = cursor++;
        if (!(key in state)) state[key] = initial;
        return [state[key], (next: unknown) => { state[key] = typeof next === 'function' ? next(state[key]) : next; }];
      },
      useEffect() {},
    };
    const imports: Record<string, unknown> = {
      react,
      'react/jsx-runtime': { jsx, jsxs: jsx },
      './model': model,
      'date-fns': { parseISO: (value: string) => new Date(value) },
      '@/lib/typedDate': { formatDisplayDate: (value: string) => value },
      '@/lib/utils': { randomUuid: () => '11111111-1111-4111-8111-111111111111' },
      '@/services/delivery': {
        createDelivery: async (input: Record<string, unknown>) => { created.push(input); return 'SJ/202612/00001'; },
        receiveDelivery: async () => {},
        closeDelivery: async () => {},
      },
    };
    const exports: Record<string, (props: Record<string, unknown>) => VNode> = {};
    new Function('exports', 'require', 'document', transpile('DeliveryDialog'))(exports, (id: string) =>
      imports[id] ?? new Proxy({}, { get: (_, key) => key }), { body: null });
    return { created, render: (props: Record<string, unknown>) => { cursor = 0; return exports.DeliveryDialog(props); } };
  }

  const pendingDialog = loadDialog();
  const pending = pendingDialog.render({ task: { type: 'detail', shipment: shipment() }, available: [], write: true, saved: () => {} });
  assert.equal(nodes(pending).some(node => node.type === 'Button' && text(node) === 'Cetak / PDF'), true);
  assert.equal(nodes(pending).some(node => node.type === 'Button' && text(node) === 'Konfirmasi Penerimaan'), false);
  assert.equal(nodes(pending).some(node => node.props.id === 'photo' || node.props.id === 'signature'), false);

  const dispatchedDialog = loadDialog();
  let dispatched = dispatchedDialog.render({ task: { type: 'detail', shipment: shipment({ dispatchedDate: today }) }, available: [], write: true, saved: () => {} });
  const receive = nodes(dispatched).find(node => node.type === 'Button' && text(node) === 'Konfirmasi Penerimaan');
  assert.ok(receive, 'receipt confirmation is available only after dispatch');
  receive!.props.onClick();
  dispatched = dispatchedDialog.render({ task: { type: 'detail', shipment: shipment({ dispatchedDate: today }) }, available: [], write: true, saved: () => {} });
  assert.ok(nodes(dispatched).some(node => node.props.id === 'photo'));
  assert.ok(nodes(dispatched).some(node => node.props.id === 'signature'));

  const createDialog = loadDialog();
  const line = { ...shipment().lines[0], client: 'PT Contoh', address: 'Jl. Merdeka No. 10', plan: 20, cutting: 20, sewing: 20, kancing: 20,
    finished: 20, delivered: 0, received: 0, available: 20, invoiceQty: 20, invoiceStatus: 'Terbuka', paymentStatus: 'Belum', status: 'READY', reason: null };
  let create = createDialog.render({ task: { type: 'create' }, available: [line], write: true, saved: () => {} });
  const select = byId(create, 'AppSelect', 'delivery-booked-by');
  assert.ok(select);
  assert.equal(select!.props.value, '');
  assert.equal(select!.props.required, true);

  const table = nodes(create).find(node => node.type === 'DataTable')!;
  const columns = table.props.columns as { key: string; render: (row: Record<string, unknown>) => VNode }[];
  const quantity = columns.find(column => column.key === 'quantity')!.render((table.props.data as Record<string, unknown>[])[0]);
  quantity.props.onChange({ target: { value: '5' } });
  create = createDialog.render({ task: { type: 'create' }, available: [line], write: true, saved: () => {} });
  let save = nodes(create).find(node => node.type === 'Button' && text(node) === 'Simpan Surat Jalan');
  assert.equal(save!.props.disabled, true, 'booking is explicit, not defaulted');

  byId(create, 'AppSelect', 'delivery-booked-by')!.props.onValueChange('KONVEKSI');
  create = createDialog.render({ task: { type: 'create' }, available: [line], write: true, saved: () => {} });
  const preview = nodes(create).find(node => node.type === 'DeliveryDocument');
  assert.equal((preview!.props.shipment as Record<string, unknown>).bookedBy, 'KONVEKSI');
  save = nodes(create).find(node => node.type === 'Button' && text(node) === 'Simpan Surat Jalan');
  assert.equal(save!.props.disabled, false);
  save!.props.onClick();
  await flush();
  assert.deepEqual(createDialog.created, [{
    date: today, address: 'Jl. Merdeka No. 10', bookedBy: 'KONVEKSI', lines: [{ woId: 'wo-a', qty: 5, note: '' }],
    id: '11111111-1111-4111-8111-111111111111',
  }]);
  assert.equal('sender' in createDialog.created[0], false);
  assert.equal('packages' in createDialog.created[0], false);
});
