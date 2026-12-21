import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryView, shipmentLines, rights, validImage } from '../src/components/Delivery/model.ts';

const line = {
  woId: 'a', orderId: '1', code: 'PO-1', client: 'A', product: 'Dress', color: 'Blue', size: 'S',
  address: 'Jl. A', plan: 10, cutting: 9, sewing: 8, kancing: 8, finished: 8, delivered: 6, received: 6,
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
  const complete = { ...line, plan: 6, cutting: 6, sewing: 6, kancing: 6, finished: 6, available: 0, status: 'RECEIVED' as const };
  const closedReady = deliveryView({ lines: [complete], shipments: [shipment] }).orders[0];
  assert.equal(closedReady.canClose, true);
  assert.equal(closedReady.needsReason, false);
  assert.equal(deliveryView({ lines: [{ ...complete, cutting: 8 }], shipments: [shipment] }).orders[0].needsReason, true);
  assert.equal(deliveryView({ lines: [{ ...complete, plan: 8 }], shipments: [shipment] }).orders[0].needsReason, true);
  assert.equal(orders[0].needsReason, true);
  assert.equal(deliveryView({ lines: [complete], shipments: [{ ...shipment, dispatchedDate:null, receivedDate: null, receiver: null }] }).orders[0].canClose, false);
  assert.equal(deliveryView({ lines: [complete], shipments: [] }).orders[0].canClose, false);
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
