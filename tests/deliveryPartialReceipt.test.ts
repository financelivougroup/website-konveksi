import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import { parseReceiptLines, receiptReceived, receiptRemaining } from '../src/components/Delivery/receipt.ts';

const SHIPMENT_ID = '11111111-1111-4111-8111-111111111111';
const RECEIPT_ID = '22222222-2222-4222-8222-222222222222';
const NOTE_ID = '33333333-3333-4333-8333-333333333333';
const require = createRequire(import.meta.url);

function shipment(overrides: Record<string, unknown> = {}) {
  return {
    id: SHIPMENT_ID, number: 'SJ/202612/00001', client: 'PT Contoh', date: '2026-12-20', sender: 'Konveksi Livou',
    address: 'Jl. Merdeka', receiver: null, receivedDate: null, bookedBy: 'CLIENT', dispatchedDate: '2026-12-20',
    carrier: 'Pickup', tracking: null, logistics: null,
    lines: [{ woId: 'wo-a', orderId: 'order-a', code: 'KPK-001', product: 'Kemeja', color: 'Navy', size: 'M', qty: 10, note: '', received: 2 }],
    ...overrides,
  };
}

function deliveryLine(overrides: Record<string, unknown> = {}) {
  return {
    woId: 'wo-a', orderId: 'order-a', code: 'KPK-001', product: 'Kemeja', color: 'Navy', size: 'M', client: 'PT Contoh',
    address: 'Jl. Merdeka', plan: 10, cutting: 10, sewing: 10, finished: 10, delivered: 10, received: 2, available: 0,
    invoiceQty: null, invoiceStatus: 'OPEN', paymentStatus: 'UNPAID', status: 'PARTIAL', reason: null,
    ...overrides,
  };
}

function loadService() {
  const source = readFileSync(new URL('../src/services/delivery.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {};
  const events: string[] = [];
  const supabase = { rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (!handlers[name]) throw new Error(`unexpected rpc ${name}`);
    return { data: await handlers[name](args), error: null };
  } };
  const exports: Record<string, (...args: unknown[]) => unknown> = {};
  new Function('exports', 'require', 'window', 'Event', outputText)(exports,
    (id: string) => id === '@/lib/supabase' ? { supabase } : id === '@/lib/warehouseNumber' ? require('../src/lib/warehouseNumber.ts') : require(id),
    { dispatchEvent: (event: Event) => { events.push(event.type); } },
    class { type: string; constructor(type: string) { this.type = type; } });
  return { exports, calls, handlers, events, supabase };
}

test('create and reload preserve new SJ numbers and accept legacy confirmations', async () => {
  const { exports: service, handlers } = loadService();
  for (const number of ['SJ/01-LVU/2612/001', 'SJ/02-CSC/2701/1000', 'SJ/01-LVU/261226/001', 'SJ/02-CSC/011226/1000', 'SJ/202612/00001']) {
    handlers.delivery_create = () => number;
    assert.equal(await service.createDelivery({}), number);
    handlers.delivery_read = () => ({ lines: [deliveryLine()], shipments: [shipment({ number })] });
    const snapshot = await service.readDelivery() as { shipments: { number: string }[] };
    assert.equal(snapshot.shipments[0].number, number);
  }
  for (const invalid of ['SJ/01-LVU/2613/002', 'SJ/01-LVU/2600/001', 'IN/01-LVU/261226/001', 'SJ/01-LVU/261226/01', 'SJ/01-LVU/261226/001x']) {
    handlers.delivery_create = () => invalid;
    await assert.rejects(async () => service.createDelivery({}), /Nomor surat jalan/);
  }
});

class FakeFileReader {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  readAsDataURL(file: File) {
    this.result = `data:${file.type};base64,QUJD`;
    queueMicrotask(() => this.onload?.());
  }
}

test('partial receipt helper reads legacy full receipts, explicit line totals and remaining pieces', () => {
  const legacy = { receivedDate: '2026-12-21' };
  assert.equal(receiptReceived(legacy, { qty: 10 }), 10);
  assert.equal(receiptReceived(legacy, { qty: 10, received: 3 }), 3);
  assert.equal(receiptReceived({ receivedDate: null }, { qty: 10, received: 0 }), 0);
  assert.equal(receiptReceived({ receivedDate: null }, { qty: 10 }), 0);
  assert.equal(receiptRemaining(legacy, { qty: 10, received: 4 }), 6);
  assert.equal(receiptRemaining(legacy, { qty: 10, received: 12 }), 0);
});

test('receipt lines default blank, allow a subset and reject over-receipt or malformed quantities', () => {
  const shipped = shipment({ receivedDate: null, lines: [
    { woId: 'wo-a', orderId: 'o', code: 'A', product: 'Kemeja', color: 'Navy', size: 'M', qty: 10, note: '', received: 4 },
    { woId: 'wo-b', orderId: 'o', code: 'B', product: 'Kemeja', color: 'Navy', size: 'L', qty: 6, note: '' },
  ] }) as never;
  assert.equal(parseReceiptLines(shipped, {}), null);
  assert.equal(parseReceiptLines(shipped, { 'wo-a': '', 'wo-b': '  ' }), null);
  assert.deepEqual(parseReceiptLines(shipped, { 'wo-a': '6' }), [{ woId: 'wo-a', qty: 6 }]);
  assert.deepEqual(parseReceiptLines(shipped, { 'wo-a': '2', 'wo-b': '1' }), [{ woId: 'wo-a', qty: 2 }, { woId: 'wo-b', qty: 1 }]);
  for (const value of ['7', '0', '-1', '1.5', '1e0', ' 6 ']) assert.equal(parseReceiptLines(shipped, { 'wo-a': value }), null, value);
  assert.equal(parseReceiptLines(shipped, { 'wo-b': '7' }), null);
  assert.equal(parseReceiptLines(shipped, { missing: '1' }), null);
  const complete = shipment({ receivedDate: '2026-12-21', lines: [
    { woId: 'wo-a', orderId: 'o', code: 'A', product: 'Kemeja', color: 'Navy', size: 'M', qty: 10, note: '' },
  ] }) as never;
  assert.equal(parseReceiptLines(complete, { 'wo-a': '1' }), null, 'legacy receivedDate marks every line fully received');
});

test('delivery_read accepts ordered, per-line received and receipt history while keeping legacy shipments valid', async () => {
  const service = loadService();
  const snapshot = {
    lines: [deliveryLine({ ordered: 12 }), deliveryLine({ woId: 'wo-b', ordered: null })],
    shipments: [
      shipment({ date: '2026-12-22', dispatchedDate: '2026-12-20', hasHandover: true, receipts: [{ id: RECEIPT_ID, date: '2026-12-21', receiver: 'Budi', lines: [{ woId: 'wo-a', qty: 2 }], hasPhoto: true, hasSignature: false }] }),
      shipment({ id: '44444444-4444-4444-8444-444444444444', receivedDate: '2026-12-21', lines: [
        { woId: 'wo-a', orderId: 'order-a', code: 'KPK-001', product: 'Kemeja', color: 'Navy', size: 'M', qty: 10, note: '' },
      ] }),
    ],
  };
  service.handlers.delivery_read = () => snapshot;
  const read = await service.exports.readDelivery() as {
    lines: { ordered?: number | null }[];
    shipments: { date: string; dispatchedDate: string | null; hasHandover?: boolean; lines: { received?: number }[]; receipts?: { id: string }[] }[];
  };
  assert.equal(read.lines[0].ordered, 12);
  assert.equal(read.lines[1].ordered, null);
  assert.equal(read.shipments[0].date, '2026-12-22');
  assert.equal(read.shipments[0].dispatchedDate, '2026-12-20');
  assert.equal(read.shipments[0].hasHandover, true);
  assert.equal(read.shipments[1].hasHandover, undefined);
  assert.equal(read.shipments[0].lines[0].received, 2);
  assert.equal(read.shipments[0].receipts?.[0].id, RECEIPT_ID);
  assert.equal(read.shipments[1].receipts, undefined);
  assert.equal(read.shipments[1].lines[0].received, undefined);

  service.handlers.delivery_read = () => ({ ...snapshot, shipments: [shipment({ receipts: [
    { id: RECEIPT_ID, date: '2026-12-21', receiver: 'Budi', lines: [{ woId: 'wo-a', qty: 0 }], hasPhoto: true, hasSignature: false },
  ] })] });
  await assert.rejects(() => service.exports.readDelivery() as Promise<unknown>, /Data Delivery tidak lengkap/);
});

test('penyerahan Client hanya mengirim identitas, tanggal, pengambil dan foto serta membaca bukti sesuai permintaan', async () => {
  const { exports: api, handlers, calls, events } = loadService();
  const photo = 'data:image/jpeg;base64,/9j/AA==';
  const input = { id: SHIPMENT_ID, date: '2026-12-21', carrier: '  Kurir QA  ', photo };
  handlers.delivery_handover = () => true;
  await api.handoverDelivery(input);
  assert.deepEqual(calls, [{ name: 'delivery_handover', args: {
    p_id: SHIPMENT_ID, p_date: input.date, p_carrier: 'Kurir QA', p_photo: photo,
  } }]);
  assert.deepEqual(events, ['konveksi:delivery-changed']);
  handlers.delivery_evidence = () => photo;
  assert.equal(await api.deliveryEvidence(SHIPMENT_ID, 'handover'), photo);
  assert.deepEqual(calls[1], { name: 'delivery_evidence', args: { p_id: SHIPMENT_ID, p_kind: 'handover' } });
  handlers.delivery_handover = () => false;
  await assert.rejects(api.handoverDelivery(input) as Promise<void>, /belum terkonfirmasi/);
  assert.equal(events.length, 1, 'tanpa konfirmasi tidak ada notifikasi');
  await assert.rejects(api.dispatchDelivery({ ...input, bookedBy: 'CLIENT', tracking: '' }) as Promise<void>, /Unggah bukti penyerahan barang\./);
  assert.equal(calls.some(call => call.name === 'delivery_dispatch'), false);
});

test('partial receipt submits the jsonb payload, verifies readback and supports idempotent retries', async () => {
  const service = loadService();
  const stored = shipment({ lines: [{ woId: 'wo-a', orderId: 'order-a', code: 'KPK-001', product: 'Kemeja', color: 'Navy', size: 'M', qty: 10, note: '', received: 4 }],
    receipts: [{ id: RECEIPT_ID, date: '2026-12-21', receiver: 'Budi', lines: [{ woId: 'wo-a', qty: 2 }], hasPhoto: true, hasSignature: false }] });
  service.handlers.delivery_receive_partial = () => RECEIPT_ID;
  service.handlers.delivery_read = () => ({ lines: [deliveryLine()], shipments: [stored] });
  const reader = globalThis.FileReader;
  (globalThis as unknown as { FileReader: unknown }).FileReader = FakeFileReader;
  try {
    const input = {
      id: SHIPMENT_ID, noteId: NOTE_ID, receiver: '  Budi  ', date: '2026-12-21',
      lines: [{ woId: 'wo-a', qty: 2 }],
      photo: new File(['abc'], 'foto.png', { type: 'image/png' }), signature: null,
    };
    const result = await service.exports.receiveDeliveryPartial(input) as { id: string; shipment: { id: string } };
    assert.equal(result.id, RECEIPT_ID);
    assert.equal(result.shipment.id, SHIPMENT_ID);
    assert.deepEqual(service.events, ['konveksi:delivery-changed']);
    const call = service.calls[0];
    assert.equal(call.name, 'delivery_receive_partial');
    assert.deepEqual(call.args, { p_input: {
      id: SHIPMENT_ID, noteId: NOTE_ID, date: '2026-12-21', receiver: 'Budi',
      lines: [{ woId: 'wo-a', qty: 2 }], photo: 'data:image/png;base64,QUJD', signature: null,
    } });
    assert.equal(service.calls[1].name, 'delivery_read');

    await service.exports.receiveDeliveryPartial(input);
    assert.equal(service.calls[2].args.p_input && (service.calls[2].args.p_input as { noteId: string }).noteId, NOTE_ID);
    assert.deepEqual(service.calls[0].args, service.calls[2].args, 'retry keeps the same payload and noteId');
  } finally {
    (globalThis as unknown as { FileReader: unknown }).FileReader = reader;
  }
});

test('partial receipt rejects malformed input before rpc and requires the receipt in readback', async () => {
  const service = loadService();
  const base = { id: SHIPMENT_ID, noteId: NOTE_ID, receiver: 'Budi', date: '2026-12-21', photo: null, signature: null };
  for (const lines of [[], [{ woId: 'wo-a', qty: 0 }], [{ woId: 'wo-a', qty: 1.5 }], [{ woId: 'wo-a', qty: 1 }, { woId: 'wo-a', qty: 2 }]]) {
    await assert.rejects(() => service.exports.receiveDeliveryPartial({ ...base, lines }) as Promise<unknown>, /minimal satu variasi/);
  }
  await assert.rejects(() => service.exports.receiveDeliveryPartial({ ...base, receiver: '   ', lines: [{ woId: 'wo-a', qty: 1 }] }) as Promise<unknown>, /Penerimaan belum lengkap/);
  assert.equal(service.calls.length, 0);

  service.handlers.delivery_receive_partial = () => RECEIPT_ID;
  service.handlers.delivery_read = () => ({ lines: [deliveryLine()], shipments: [shipment({ receipts: [] })] });
  await assert.rejects(() => service.exports.receiveDeliveryPartial({ ...base, lines: [{ woId: 'wo-a', qty: 1 }] }) as Promise<unknown>, /belum tercatat/);
  assert.deepEqual(service.events, []);

  service.handlers.delivery_read = () => ({ lines: [deliveryLine()], shipments: [shipment({ receipts: [
    { id: RECEIPT_ID, date: '2026-12-21', receiver: 'Budi', lines: [{ woId: 'wo-a', qty: 2 }], hasPhoto: false, hasSignature: false },
  ] })] });
  await assert.rejects(() => service.exports.receiveDeliveryPartial({ ...base, lines: [{ woId: 'wo-a', qty: 1 }] }) as Promise<unknown>, /belum tercatat/);
  assert.deepEqual(service.events, []);
});

test('receipt evidence reads the requested kind and rejects non-image data', async () => {
  const service = loadService();
  service.handlers.delivery_receipt_evidence = () => 'data:image/png;base64,QUJD';
  assert.equal(await service.exports.receiptEvidence(RECEIPT_ID, 'signature'), 'data:image/png;base64,QUJD');
  assert.deepEqual(service.calls[0], { name: 'delivery_receipt_evidence', args: { p_id: RECEIPT_ID, p_kind: 'signature' } });
  service.handlers.delivery_receipt_evidence = () => 'data:text/html;base64,PHNjcmlwdD4=';
  await assert.rejects(() => service.exports.receiptEvidence(RECEIPT_ID, 'photo') as Promise<unknown>, /Bukti tidak tersedia/);
});

test('delivery print joins references by PO and only shows a unique, readable client contact', async () => {
  const service = loadService();
  const contacts = [{ nama_client: ' TEST ', no_hp: ' TEST-HP ' }];
  let denied = false;
  Object.assign(service.supabase, { from: (table: string) => ({ select: () => ({
    ilike: async () => ({ data: contacts }),
    in: async () => {
      assert.equal(table, 'production_orders');
      if (denied) throw new Error('denied');
      return { data: [{ id: 'b', client_production_code: ' REF-B ' }, { id: 'a', client_production_code: null }] };
    },
  }) }) });
  const lookup = () => service.exports.readDeliveryDetails('Test', ['a', 'b']);
  assert.deepEqual(await lookup(), { phone: 'TEST-HP', references: new Map([['b', 'REF-B']]) });
  contacts.push({ nama_client: 'test', no_hp: 'OTHER' });
  assert.deepEqual(await lookup(), { phone: undefined, references: new Map([['b', 'REF-B']]) });
  denied = true;
  contacts.length = 0;
  assert.deepEqual(await lookup(), { phone: undefined, references: new Map() });
});
