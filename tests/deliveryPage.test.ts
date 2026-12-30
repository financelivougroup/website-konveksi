import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deliveryView, shipmentLines, rights, validImage, trackingView, shipmentReceipt } from '../src/components/Delivery/model.ts';
import { button, click, createHarness, elements, text } from './renderHarness.ts';

const line = {
  woId: 'a', orderId: '1', code: 'PO-1', client: 'A', product: 'Dress', color: 'Blue', size: 'S',
  address: 'Jl. A', plan: 10, cutting: 9, sewing: 8, finished: 8, delivered: 6, received: 6,
  available: 2, invoiceQty: 15, invoiceStatus: 'OPEN', paymentStatus: 'UNPAID', status: 'PARTIAL' as const, reason: null,
};
const second = { ...line, woId: 'b', size: 'XL', received: 9, delivered: 9, finished: 9, available: 0 };
const other = { ...line, woId: 'c', orderId: '2', code: 'PO-2' };
const shipment = {
  bookedBy: 'CLIENT' as const, dispatchedDate:'2026-12-01', carrier:'Pickup', tracking:null, logistics:null,
  id: 's', number: 'SJ/202612/00009', date: '2026-12-01', client: 'A', address: 'Jl. A', sender: 'Tia', receiver: 'Ina',
  receivedDate: '2026-12-02', lines: [{ ...line, note: '', qty: 6 }, { ...other, note: '', qty: 1 }],
};
const data = { lines: [line, second, other], shipments: [shipment] };

test('Kanban scopes selection, history and mixed shipment detail without enabling a partial receipt', () => {
  const view = deliveryView(data, '1');
  assert.deepEqual(view.available.map(l => l.woId), ['a']);
  assert.deepEqual(view.shipments[0].lines.map(l => l.woId), ['a']);
  assert.equal(view.shipments[0].partialView, true);
  assert.equal(deliveryView(data, 'missing').shipments.length, 0);
  assert.equal(deliveryView(data).shipments[0].partialView, false);
});
test('reconciliation keeps sibling variations and counts invoice only once when searching by size', () => {
  const { orders } = deliveryView(data, undefined, ' xl ');
  assert.equal(orders.length, 1);
  assert.equal(orders[0].received, 15);
  assert.equal(orders[0].invoiceQty, 15);
  assert.equal(orders[0].plan, 20);
  assert.equal(orders[0].canClose, false); // finished pcs still waiting to ship
  const complete = { ...line, plan: 6, cutting: 6, sewing: 6, finished: 6, available: 0, status: 'RECEIVED' as const };
  const closedReady = deliveryView({ lines: [complete], shipments: [shipment] }).orders[0];
  assert.equal(closedReady.canClose, true);
  assert.equal(closedReady.needsReason, false);
  assert.equal(deliveryView({ lines: [{ ...complete, cutting: 8 }], shipments: [shipment] }).orders[0].needsReason, true);
  assert.equal(deliveryView({ lines: [{ ...complete, plan: 8 }], shipments: [shipment] }).orders[0].needsReason, true);
  assert.equal(orders[0].needsReason, true);
  assert.equal(deliveryView({ lines: [complete], shipments: [{ ...shipment, dispatchedDate:null, receivedDate: null, receiver: null }] }).orders[0].canClose, false);
  assert.equal(deliveryView({ lines: [complete], shipments: [] }).orders[0].canClose, false);
});

test('Delivery and Tracking sort global SJ serials before dates and retain full-number search', () => {
  const low = { ...shipment, number: 'SJ/09-ZZZ/261226/999', date: '2026-12-26' };
  const high = { ...shipment, id: 'backdated', number: 'SJ/01-LVU/011226/1000' };
  const foreign = { ...shipment, id: 'foreign', client: 'B', number: 'SJ/02-CSC/261226/001', lines: [shipment.lines[1]] };
  const snapshot = { ...data, shipments: [foreign, low, high] };
  assert.deepEqual(deliveryView(snapshot).shipments.map(s => s.number), [high.number, low.number, foreign.number]);
  const query = high.number.toLowerCase();
  assert.deepEqual(deliveryView(snapshot, '1', query).shipments.map(s => s.number), [high.number]);
  const variation = trackingView(snapshot, '1', query).orders[0].variations[0];
  assert.deepEqual(variation.shipments.map(s => s.number), [high.number, low.number]);
});

test('newest shipments first, numeric tie break, searchable by sender and order', () => {
  const items = [shipment, { ...shipment, number: 'SJ/202612/00010' }, { ...shipment, number: 'SJ/202612/00001', date: '2026-12-04' }];
  assert.deepEqual(deliveryView({ ...data, shipments: items }, undefined, 'tia').shipments.map(s => s.number), ['SJ/202612/00001', 'SJ/202612/00010', 'SJ/202612/00009']);
  assert.equal(deliveryView(data, '1', 'PO-2').shipments.length, 0);
});
test('partial shipment spans orders but rejects mixed clients, invalid quantities and unavailable items', () => {
  const lines = [line, other, second];
  assert.deepEqual(shipmentLines(lines, 'A', { a: '1', c: '2' }), [{ woId: 'a', qty: 1 }, { woId: 'c', qty: 2 }]);
  for (const qty of ['3', '-1', '0', '1.5', '1e0']) assert.equal(shipmentLines(lines, 'A', { a: qty }), null);
  assert.equal(shipmentLines(lines, 'A', { b: '1' }), null);
  assert.equal(shipmentLines([line, { ...other, client: 'B' }], 'A', { a: '1', c: '1' }), null);
  assert.equal(shipmentLines([{ ...line, status: 'CLOSED' }], 'A', { a: '1' }), null);
});

test('finance, inventory, owner and access ceilings', () => {
  assert.deepEqual(rights('finance', 'full'), { write: false, close: false });
  assert.deepEqual(rights('owner', 'view'), { write: false, close: false });
  assert.deepEqual(rights('inventory', 'edit'), { write: true, close: false });
  assert.deepEqual(rights('owner', 'full'), { write: true, close: true });
});

test('evidence must be a non-empty JPEG, PNG or WebP', () => {
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) assert.ok(validImage(new File(['x'], 'proof', { type })));
  assert.ok(!validImage(new File([], 'empty', { type: 'image/png' })));
  assert.ok(!validImage(new File(['x'], 'pdf', { type: 'application/pdf' })));
  assert.ok(!validImage(null));
});
test('physical dispatch is independent of optional receipt and reserved pieces', () => {
  const shipped = {...shipment,receiver:null,receivedDate:null};
  const done = {...line,received:0,delivered:8,available:0,status:'DELIVERED' as const};
  assert.equal(deliveryView({lines:[done],shipments:[shipped]}).orders[0].canClose,true);
  assert.equal(deliveryView({lines:[done],shipments:[{...shipped,dispatchedDate:null}]}).orders[0].canClose,false);
});

test('shipment receipt status distinguishes partial, full and legacy receipts', () => {
  const partial = { ...shipment, id: 'p', receivedDate: null, lines: [
    { ...line, note: '', qty: 6, received: 2 },
    { ...line, woId: 'b', note: '', qty: 4, received: 0 },
  ] };
  assert.deepEqual(shipmentReceipt(partial), { total: 10, received: 2, status: 'partial' });
  const full = { ...partial, lines: [
    { ...line, note: '', qty: 6, received: 6 },
    { ...line, woId: 'b', note: '', qty: 4, received: 4 },
  ] };
  assert.equal(shipmentReceipt(full).status, 'full');
  const surplus = { ...partial, lines: [
    { ...line, note: '', qty: 6, received: 10 },
    { ...line, woId: 'b', note: '', qty: 4, received: 0 },
  ] };
  assert.equal(shipmentReceipt(surplus).status, 'partial');
  const legacy = { ...shipment, id: 'l', receivedDate: '2026-12-02', lines: [
    { ...line, received: undefined, note: '', qty: 6 },
    { ...line, woId: 'b', received: undefined, note: '', qty: 4 },
  ] };
  assert.deepEqual(shipmentReceipt(legacy), { total: 10, received: 10, status: 'full' });
  const byReceipts = { ...partial, lines: [
    { ...line, received: undefined, note: '', qty: 6 },
    { ...line, woId: 'b', received: undefined, note: '', qty: 4 },
  ], receipts: [{ id: 'r', date: '2026-12-03', receiver: 'Ina', lines: [{ woId: 'a', qty: 3 }] }] };
  assert.deepEqual(shipmentReceipt(byReceipts), { total: 10, received: 3, status: 'partial' });
  const none = { ...shipment, id: 'n', receivedDate: null, lines: [{ ...line, received: undefined, note: '', qty: 6 }] };
  assert.equal(shipmentReceipt(none).status, 'none');
});

function totals(row: { ordered: number; sent: number; received: number; unsent: number; inTransit: number }) {
  return [row.ordered, row.sent, row.received, row.unsent, row.inTransit];
}

test('tracking PO uses actual Cutting and counts an SJ once before and after dispatch', () => {
  const wo = { ...line, cutting: 351, ordered: null, delivered: 0, received: 0 };
  for (const dispatchedDate of [null, '2026-12-01']) {
    const sj = { ...shipment, dispatchedDate, receivedDate: null, lines: [{ ...wo, note: '', qty: 1 }] };
    const [po] = trackingView({ lines: [wo], shipments: [sj] }).orders;
    assert.deepEqual(totals(po), [351, 1, 0, 350, 1]);
    assert.deepEqual(totals(po.variations[0]), totals(po));
  }
});

test('tracking PO counts each SJ line once across variations and partial receipts', () => {
  const first = { ...line, ordered: 10, cutting: 12, delivered: 0, received: 0, plan: 10 };
  const second = { ...first, woId: 'b', size: 'L', ordered: 5, cutting: 8 };
  const empty = { ...other, ordered: null, cutting: 0, delivered: 0, received: 0 };
  const sent = {
    ...shipment, id: 's1', number: 'SJ/202612/00009', date: '2026-12-01', dispatchedDate: '2026-12-01',
    receiver: 'Ina', receivedDate: null,
    lines: [{ ...first, note: '', qty: 8, received: 3 }, { ...second, note: '', qty: 7, received: 7 }],
    receipts: [{ id: 'r1', date: '2026-12-03', receiver: 'Ina', lines: [{ woId: 'a', qty: 3 }, { woId: 'b', qty: 7 }] }],
  };
  const waiting = {
    ...shipment, id: 's2', number: 'SJ/202612/00010', date: '2026-12-02', dispatchedDate: null,
    receiver: null, receivedDate: null, lines: [{ ...first, note: '', qty: 2 }],
  };
  const tracking = { lines: [first, second, empty], shipments: [sent, waiting] };
  const { orders } = trackingView(tracking);
  assert.equal(orders.length, 2);
  const po1 = orders.find(order => order.orderId === '1')!;
  assert.deepEqual(totals(po1), [20, 17, 10, 3, 7]);
  assert.deepEqual(po1.variations.map(totals), [[12, 10, 3, 2, 7], [8, 7, 7, 1, 0]]);
  assert.equal(po1.shipments, 2);
  const a = po1.variations.find(variation => variation.woId === 'a')!;
  assert.equal(a.shipments.length, 2);
  assert.equal(a.shipments[0].number, 'SJ/202612/00010');
  assert.equal(a.shipments[0].dispatchedDate, null);
  assert.equal(a.shipments[1].qty, 8);
  assert.equal(a.shipments[1].receipts[0].date, '2026-12-03');
  const po2 = orders.find(order => order.orderId === '2')!;
  assert.deepEqual(totals(po2), [0, 0, 0, 0, 0]);
  assert.equal(po2.shipments, 0);
  assert.equal(po2.variations.length, 1);
});

test('tracking PO searches whole orders and scopes to one order without hiding shipment links', () => {
  const first = { ...line, ordered: 10, delivered: 0, received: 0 };
  const second = { ...first, woId: 'b', size: 'L', ordered: 5 };
  const empty = { ...other, ordered: null, delivered: 0, received: 0 };
  const sent = { ...shipment, id: 's1', number: 'SJ/202612/00009', date: '2026-12-01', dispatchedDate: '2026-12-01',
    lines: [{ ...first, note: '', qty: 6, received: 2 }, { ...second, note: '', qty: 2, received: 2 }] };
  const data = { lines: [first, second, empty], shipments: [sent] };
  assert.deepEqual(trackingView(data, undefined, 'po-2').orders.map(order => order.orderId), ['2']);
  assert.deepEqual(trackingView(data, undefined, '00009').orders.map(order => order.orderId), ['1']);
  const scoped = trackingView(data, '1', 'po-2');
  assert.equal(scoped.orders.length, 0);
  assert.equal(trackingView(data, '1').orders[0].variations[0].shipments[0].qty, 6);
  assert.equal(trackingView(data, '1').orders[0].variations[0].shipments[0].received, 2);
});

test('Delivery page exposes compact Surat Jalan / Tracking PO tabs and partial receipt action', () => {
  const page = readFileSync(new URL('../src/pages/DeliveryPage.tsx', import.meta.url), 'utf8');
  const tracking = readFileSync(new URL('../src/components/Delivery/TrackingPanel.tsx', import.meta.url), 'utf8');
  assert.match(page, /TabsTrigger/);
  assert.match(page, /Tracking PO/);
  assert.match(page, /receivePartial/);
  assert.match(page, /permissions\.write/);
  assert.match(page, /<LoadError error=\{error\} onRetry=/, 'gagal memuat menawarkan coba lagi');
  assert.match(tracking, /trackingView/);
  assert.match(tracking, /Cari PO/);
});

/** Halaman aslinya; hanya data, akun, dan komponen tampilan yang ditiru. */
async function renderPage(props: Record<string, unknown>, role = 'owner', read: () => Promise<unknown> = async () => data) {
  const harness = createHarness({
    real: ['@/components/Delivery/model'],
    stubs: {
      '@/contexts/AuthContext': { useAuth: () => ({ profile: { id: 'u', role } }) },
      '@/services/delivery': { readDelivery: read },
      '@/lib/notify': {},
    },
  });
  return { harness, tree: await harness.mount(harness.load('@/pages/DeliveryPage').DeliveryPage, { access: 'full', ...props }) };
}

test('halaman Outbound hanya judul dan tab: tanpa Buat Surat Jalan, tanpa tombol muat ulang', async () => {
  const { tree } = await renderPage({});
  const header = elements(tree).find(node => node.type === 'PageHeader');
  assert.equal(header?.props.title, 'Outbound · Delivery');
  assert.equal(header?.props.children, undefined, 'kepala halaman tidak membawa tombol');
  assert.deepEqual(elements(tree).filter(node => node.type === 'TabsTrigger').map(text), ['Surat Jalan', 'Tracking PO']);
  assert.deepEqual(elements(tree).filter(node => node.type === 'Button').map(text), []);
});

test('Buat Surat Jalan hanya ada di tab Outbound milik satu order, untuk yang boleh mengirim', async () => {
  const { harness, tree } = await renderPage({ orderId: '1' });
  assert.equal(elements(tree).some(node => node.type === 'PageHeader'), false, 'judulnya sudah ada di order');
  assert.equal(button(tree, 'Buat Surat Jalan')?.props.disabled, false);
  assert.equal(elements(tree).some(node => /muat ulang/i.test(String(node.props['aria-label']))), false);
  click(button(tree, 'Buat Surat Jalan'));
  const dialog = elements(await harness.settle()).find(node => node.type === 'DeliveryDialog');
  assert.deepEqual(dialog?.props.task, { type: 'create' });
  assert.deepEqual((dialog?.props.available as { woId: string }[]).map(item => item.woId), ['a'], 'hanya barang order ini');

  const habis = await renderPage({ orderId: '1' }, 'owner', async () => ({ ...data, lines: [{ ...line, available: 0 }] }));
  assert.equal(button(habis.tree, 'Buat Surat Jalan')?.props.disabled, true, 'mati kalau belum ada barang siap kirim');
  for (const [role, access] of [['finance', 'full'], ['inventory', 'view']]) {
    const { tree } = await renderPage({ orderId: '1', access }, role);
    assert.equal(button(tree, 'Buat Surat Jalan'), undefined, `${role} ${access}`);
  }
});

function suratJalanRow(tree: unknown) {
  const grid = elements(tree).find(node => node.type === 'ProductionListGrid')!;
  const { headers, rows, cells } = grid.props as { headers: string[]; rows: unknown[]; cells: (row: unknown) => unknown[] };
  const row = cells(rows[0]);
  assert.equal(row.length, headers.length);
  return Object.fromEntries(headers.map((name, i) => [name, row[i]]));
}

test('Aksi membuka detail utuh dari surat jalan gabungan yang belum dikirim, termasuk dari kartu Kanban', async () => {
  for (const [bookedBy, action] of [['CLIENT', 'Serahkan'], ['KONVEKSI', 'Kirim'], [null, 'Kirim']] as const) {
    const pending = { ...shipment, bookedBy, dispatchedDate: null, carrier: null, receiver: null, receivedDate: null };
    const read = async () => ({ ...data, shipments: [pending] });
    const { harness, tree } = await renderPage({ orderId: '1' }, 'inventory', read);
    const row = suratJalanRow(tree);
    assert.equal(text(row.Status), 'Menunggu Pengiriman');
    assert.equal(row.Qty, 6, 'daftar di kartu hanya menghitung order aktif');
    assert.equal(text(row.Aksi), action);
    click(button(row.Aksi, action));
    const dialog = elements(await harness.settle()).find(node => node.type === 'DeliveryDialog');
    assert.deepEqual(dialog?.props.task, { type: 'detail', shipment: { ...pending, partialView: false } });
    for (const [role, access] of [['finance', 'full'], ['owner', 'view']]) {
      const denied = await renderPage({ access }, role, read);
      assert.equal('Aksi' in suratJalanRow(denied.tree), false);
    }
  }
});

test('Client terkirim: tidak ada resi atau biaya, tombol Terima tetap terpisah', async () => {
  const sent = { ...shipment, hasHandover: true, receiver: null, receivedDate: null,
    lines: shipment.lines.map(item => ({ ...item, received: 0 })) };
  const { harness, tree } = await renderPage({}, 'owner', async () => ({ ...data, shipments: [sent] }));
  const row = suratJalanRow(tree);
  assert.equal(text(row.Status), 'Terkirim');
  assert.equal(row.Resi, null); // Grid menampilkan nilai kosong sebagai strip.
  assert.equal(row['Tagihan Logistik'], '—');
  assert.equal(row.Ongkir, '—');
  assert.equal(text(row.Aksi), 'Terima');
  click(button(row.Aksi, 'Terima'));
  const dialog = elements(await harness.settle()).find(node => node.type === 'DeliveryDialog');
  assert.deepEqual(dialog?.props.task, { type: 'receivePartial', shipment: { ...sent, partialView: false } });
  assert.equal(suratJalanRow((await renderPage({})).tree).Aksi, '—', 'penerimaan lengkap');
});

test('gagal memuat ditawari coba lagi, lalu datanya tampil', async () => {
  let gagal = true;
  const { harness, tree } = await renderPage({}, 'owner', async () => { if (gagal) throw new Error('putus'); return data; });
  const error = elements(tree).find(node => node.type === 'LoadError');
  assert.equal(error?.props.error, 'putus');
  gagal = false;
  (error!.props.onRetry as () => void)();
  const grid = elements(await harness.settle()).find(node => node.type === 'ProductionListGrid');
  assert.deepEqual((grid?.props.rows as { number: string }[]).map(row => row.number), [shipment.number]);
});

test('tab Delivery yang tidak aktif tidak memakan tinggi layar', () => {
  const page = readFileSync(new URL('../src/pages/DeliveryPage.tsx', import.meta.url), 'utf8');
  const tabs = [...page.matchAll(/<TabsContent value="(sj|tracking)" className="([^"]+)">/g)];
  assert.equal(tabs.length, 2);
  for (const tab of tabs) {
    assert.ok(
      tab[2].includes('data-[state=inactive]:hidden'),
      `TabsContent ${tab[1]} harus menyembunyikan state inactive`,
    );
  }
});
