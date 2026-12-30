import test from 'node:test';
import assert from 'node:assert/strict';
import { warehouseAccess, matchesShipment, shipmentStatus } from '../src/lib/gudang.ts';
import type { Shipment } from '../src/services/delivery.ts';

const warehouse = { role: 'staff', isGudang: true, rules: {
  delivery: 'edit', 'production-monitoring': 'none', 'receive-barang': 'view',
} } as const;

test('explicit warehouse permissions are independent of dashboard production rights and fail closed', () => {
  assert.deepEqual(warehouseAccess(warehouse), { inbound: 'view', outbound: 'edit', receive: false, dispatch: true });
  assert.deepEqual(warehouseAccess({ ...warehouse, rules: {} }), { inbound: 'none', outbound: 'none', receive: false, dispatch: false });
  assert.equal(warehouseAccess({ ...warehouse, isGudang: false }).outbound, 'none');
  assert.equal(warehouseAccess({ role: 'owner', rules: {} }).dispatch, true);
  assert.equal(warehouseAccess({ role: 'finance', rules: { delivery: 'edit' } }).dispatch, false);
});

const slip: Shipment = {
  id: 'abc', number: 'SJ/A/2612/001', date: '2026-12-20', client: 'Test', sender: '', address: '',
  receiver: null, receivedDate: null, carrier: null, tracking: null, logistics: null, dispatchedDate: null, bookedBy: 'CLIENT',
  lines: ['Shirt', 'Pants'].map((product, i) => ({ product, code: `PO-${i}`, orderId: `${i}`, woId: `${i}`, color: 'Red', size: 'M', qty: 5, note: '' })),
};

test('combined shipment remains in transit until the last line, including legacy completion', () => {
  assert.equal(shipmentStatus(slip), 0);
  const sent = { ...slip, dispatchedDate: slip.date };
  assert.equal(shipmentStatus(sent), 1);
  assert.equal(shipmentStatus({ ...sent, lines: sent.lines.map((line, i) => ({ ...line, received: 5 - i })) }), 1);
  assert.equal(shipmentStatus({ ...sent, lines: sent.lines.map(line => ({ ...line, received: 5 })) }), 2);
  assert.equal(shipmentStatus({ ...sent, receivedDate: slip.date }), 2);
});

test('search selects the complete SJ by any product, code, number or client', () => {
  for (const q of ['  pAnTs ', 'PO-1', 'sj/a', 'TEST']) assert.deepEqual([slip].filter(s => matchesShipment(s, q)), [slip]);
  assert.equal(matchesShipment(slip, 'absent'), false);
});