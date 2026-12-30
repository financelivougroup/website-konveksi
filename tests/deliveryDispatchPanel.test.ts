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

const compressed = 'data:image/jpeg;base64,/9j/AA==';

function loadPanel() {
  const handovers: Record<string, unknown>[] = [];
  const evidence: [string, string][] = [];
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
    '@/components/TailorDesign/photos': { compressPhoto: async (file: File) => {
      if (file.name === 'rusak.jpg') throw new Error('Foto tidak terbaca.');
      return compressed;
    } },
    '@/services/delivery': {
      dispatchDelivery: async (input: Record<string, unknown>) => { calls.push(input); },
      handoverDelivery: async (input: Record<string, unknown>) => { handovers.push(input); },
      deliveryEvidence: async (id: string, kind: string) => { evidence.push([id, kind]); return compressed; },
    },
  };
  const exports: Record<string, (props: Record<string, unknown>) => VNode> = {};
  new Function('exports', 'require', 'document', transpile('DispatchPanel'))(exports, (id: string) =>
    imports[id] ?? new Proxy({}, { get: (_, key) => key }), { body: null });
  return {
    calls, handovers, evidence,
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
    number: 'SJ/209901/98765',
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

for (const bookedBy of ['CLIENT', 'KONVEKSI']) {
  test(`${bookedBy}: tanggal kirim boleh mendahului SJ, tetapi tidak melewati hari ini WIB`, async () => {
    const panel = loadPanel();
    const slip = shipment({ bookedBy, date: '2020-01-03' });
    const render = () => panel.render(slip);
    const date = byId(render(), 'AppDatePicker', 'dispatch-date')!.props;
    assert.equal(date.value, today);
    assert.deepEqual(date.maxDate, new Date(today));
    assert.equal(date.minDate, undefined);
    byId(render(), 'Input', 'dispatch-carrier')!.props.onChange({ target: { value: 'JNE' } });
    if (bookedBy === 'CLIENT') {
      byId(render(), 'HandoverPhotoField', 'dispatch-handover')!.props.onChange(new File(['qa'], 'qa.jpg', { type: 'image/jpeg' }));
      await flush();
    }
    date.onChange('2099-01-01');
    assert.equal(button(render())!.props.disabled, true);
    date.onChange('2020-01-01');
    const save = button(render())!;
    assert.equal(save.props.disabled, false);
    save.props.onClick();
    await flush();
    const calls = bookedBy === 'CLIENT' ? panel.handovers : panel.calls;
    assert.deepEqual(calls.map(call => call.date), ['2020-01-01']);
  });
}

test('legacy: isian dan aksi mengikuti Dipesan oleh, tanpa membawa resi ke penyerahan Client', async () => {
  const panel = loadPanel();
  let tree = panel.render(shipment());
  const picker = () => byId(tree, 'AppSelect', 'dispatch-booked-by')!;
  assert.deepEqual(picker().props.options, [
    { value: 'KONVEKSI', label: 'Konveksi (invoice pengiriman)' },
    { value: 'CLIENT', label: 'Client (tanpa biaya)' },
  ]);
  assert.equal(picker().props.value, '');
  byId(tree, 'Input', 'dispatch-carrier')!.props.onChange({ target: { value: ' Kurir QA ' } });
  tree = panel.render(shipment());
  assert.equal(button(tree)!.props.disabled, true);
  picker().props.onValueChange('KONVEKSI');
  tree = panel.render(shipment());
  byId(tree, 'Input', 'dispatch-tracking')!.props.onChange({ target: { value: 'RESI-QA' } });
  assert.ok(byId(tree, 'FileField', 'dispatch-invoice-file'));
  assert.equal(button(tree)!.props.disabled, false);
  picker().props.onValueChange('CLIENT');
  tree = panel.render(shipment());
  assert.equal(byId(tree, 'Input', 'dispatch-tracking'), undefined);
  assert.equal(byId(tree, 'FileField', 'dispatch-invoice-file'), undefined);
  assert.equal(button(tree)!.props.disabled, true);
  byId(tree, 'HandoverPhotoField', 'dispatch-handover')!.props.onChange(new File(['qa'], 'qa.jpg', { type: 'image/jpeg' }));
  await flush();
  tree = panel.render(shipment());
  button(tree)!.props.onClick();
  await flush();
  assert.deepEqual(panel.calls, []);
  assert.deepEqual(panel.handovers, [{ id: shipment().id, date: today, carrier: 'Kurir QA', photo: compressed }]);
  assert.equal(panel.saved[0][1], shipment().number);
});

test('Client: hanya tanggal, pengambil dan satu foto wajib; foto rusak atau dihapus memblokir simpan', async () => {
  const panel = loadPanel();
  const client = shipment({ bookedBy: 'CLIENT' });
  const render = () => panel.render(client);
  let tree = render();
  assert.equal(button(panel.render(client, false)), undefined);
  assert.equal(byId(tree, 'AppSelect', 'dispatch-booked-by'), undefined);
  assert.match(text(tree), /Penyerahan barang.*Dipesan oleh.*Client.*Tanggal Kirim.*Kurir \/ Nama Pengambil.*Bukti Penyerahan Barang.*Simpan Penyerahan/);
  assert.doesNotMatch(text(tree), /resi|invoice|ongkir|tagihan|Client memesan pengiriman/i);
  assert.deepEqual(nodes(tree).filter(n => n.props.id).map(n => n.props.id), ['dispatch-date', 'dispatch-carrier', 'dispatch-handover']);
  const pick = (file: File | null) => byId(tree, 'HandoverPhotoField', 'dispatch-handover')!.props.onChange(file);
  assert.equal(byId(tree, 'HandoverPhotoField', 'dispatch-handover')!.props.required, true);
  const changeCarrier = (value: string) => byId(tree, 'Input', 'dispatch-carrier')!.props.onChange({ target: { value } });
  changeCarrier(' Kurir QA ');
  tree = render();
  assert.equal(button(tree)!.props.disabled, true);
  button(tree)!.props.onClick();
  await flush();
  assert.equal(panel.handovers.length, 0);
  const file = new File([Buffer.alloc(4 * 1024 * 1024)], 'paket.jpg', { type: 'image/jpeg' });
  pick(file);
  assert.equal(button(render())!.props.disabled, true, 'belum selesai diproses');
  await flush();
  tree = render();
  assert.equal(nodes(tree).find(n => n.type === 'img')?.props.src, compressed);
  assert.equal(button(tree)!.props.disabled, false);
  pick(new File(['bad'], 'rusak.jpg', { type: 'image/jpeg' }));
  await flush();
  tree = render();
  assert.match(text(tree), /Foto tidak terbaca/);
  assert.equal(button(tree)!.props.disabled, true);
  assert.equal(nodes(tree).find(n => n.type === 'img'), undefined);
  pick(file);
  await flush();
  tree = render();
  pick(null);
  tree = render();
  assert.equal(button(tree)!.props.disabled, true);
  assert.equal(nodes(tree).find(n => n.type === 'img'), undefined);
  pick(file);
  await flush();
  tree = render();
  changeCarrier('   ');
  assert.equal(button(render())!.props.disabled, true);
  changeCarrier(' Kurir QA ');
  byId(tree, 'AppDatePicker', 'dispatch-date')!.props.onChange('');
  assert.equal(button(render())!.props.disabled, true);
  byId(tree, 'AppDatePicker', 'dispatch-date')!.props.onChange(today);
  tree = render();
  assert.equal(button(tree)!.props.disabled, false);
  button(tree)!.props.onClick();
  button(tree)!.props.onClick();
  await flush();
  assert.deepEqual(panel.handovers, [{ id: client.id, date: today, carrier: 'Kurir QA', photo: compressed }]);
  assert.deepEqual(panel.calls, []);
});

test('bukti penyerahan hanya dimuat saat diklik, termasuk pada ringkasan baca saja', async () => {
  const panel = loadPanel();
  const sent = shipment({ bookedBy: 'CLIENT', dispatchedDate: today, carrier: 'Kurir QA' });
  assert.equal(button(panel.render(sent, false)), undefined);
  assert.equal(button(panel.render({ ...sent, hasHandover: false }, false)), undefined);
  const render = () => panel.render({ ...sent, hasHandover: true }, false);
  const tree = render();
  assert.equal(text(button(tree)), 'Bukti penyerahan');
  assert.deepEqual(panel.evidence, []);
  assert.equal(nodes(tree).find(n => n.type === 'img'), undefined);
  button(tree)!.props.onClick();
  await flush();
  assert.deepEqual(panel.evidence, [[sent.id, 'handover']]);
  assert.equal(nodes(render()).find(n => n.type === 'img')?.props.src, compressed);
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
  byId(tree, 'RupiahInput', 'dispatch-invoice-amount')!.props.onValueChange('150000');
  const tooBig = new File([Buffer.alloc(3 * 1024 * 1024 + 1)], 'invoice.pdf', { type: 'application/pdf' });
  byId(tree, 'FileField', 'dispatch-invoice-file')!.props.onChange(tooBig);
  tree = panel.render(shipment({ bookedBy: 'KONVEKSI' }));
  assert.equal(button(tree)!.props.disabled, true);
  assert.match(text(tree), /Gunakan PDF, JPG, PNG, atau WebP maksimal 3 MB\./);

  const wrongType = new File(['x'], 'invoice.txt', { type: 'text/plain' });
  byId(tree, 'FileField', 'dispatch-invoice-file')!.props.onChange(wrongType);
  tree = panel.render(shipment({ bookedBy: 'KONVEKSI' }));
  assert.equal(button(tree)!.props.disabled, true);
  assert.match(text(tree), /Gunakan PDF, JPG, PNG, atau WebP maksimal 3 MB\./);

  const invoice = new File(['pdf'], 'invoice.pdf', { type: 'application/pdf' });
  byId(tree, 'FileField', 'dispatch-invoice-file')!.props.onChange(invoice);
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
        createDelivery: async (input: Record<string, unknown>) => { created.push(input); return 'SJ/209901/98765'; },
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
  const line = { ...shipment().lines[0], client: 'PT Contoh', address: 'Jl. Merdeka No. 10', plan: 20, cutting: 20, sewing: 20,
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
test('Bukti Client: satu menu, dua sumber foto terpisah, batal tidak menghapus foto', () => {
  const jsx = (type: string, props: VNode['props']) => ({ type, props });
  const exports: Record<string, (props: Record<string, unknown>) => VNode> = {};
  const imports: Record<string, unknown> = {
    react: { useRef: () => ({ current: null }), useState: () => [false, () => {}] },
    'react/jsx-runtime': { jsx, jsxs: jsx },
  };
  new Function('exports', 'require', transpile('HandoverPhotoField'))(exports, (id: string) =>
    imports[id] ?? new Proxy({}, { get: (_, key) => key }));
  const changes: (File | null)[] = [];
  const render = (selected: boolean) => exports.HandoverPhotoField({ selected, onChange: (file: File | null) => changes.push(file) });
  assert.match(text(render(false)), /Pilih foto/);
  const tree = render(true);
  assert.match(text(tree), /Ganti foto/);
  assert.equal(nodes(tree).filter(n => n.type === 'DropdownMenuTrigger').length, 1);
  assert.deepEqual(nodes(tree).filter(n => n.type === 'DropdownMenuItem').map(n => text(n)), ['Ambil foto', 'Upload foto']);
  const inputs = nodes(tree).filter(n => n.props.type === 'file');
  assert.deepEqual(inputs.map(n => [n.props.accept, n.props.capture]), [['image/*', 'environment'], ['image/*', undefined]]);
  const file = new File(['qa'], 'qa.jpg', { type: 'image/jpeg' });
  for (const input of inputs) {
    const select = input.props.onChange as (e: { currentTarget: { files: File[]; value: string } }) => void;
    select({ currentTarget: { files: [], value: '' } });
    const target = { files: [file], value: 'qa.jpg' };
    select({ currentTarget: target });
    assert.equal(target.value, '');
  }
  assert.deepEqual(changes, [file, file]);
  const remove = nodes(tree).find(n => n.props['aria-label'] === 'Hapus foto')!;
  (remove.props.onClick as () => void)();
  assert.equal(changes.at(-1), null);
});
