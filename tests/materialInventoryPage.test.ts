import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientInventory, loadInventory, movementLabels, permissions, retryKeys, stockChange } from '../src/components/MaterialInventory/inventory.ts';

const pending = { status: 'PENDING', mine: false } as const;
test('only inventory and owner write; only a different owner decides pending counts', () => {
  for (const role of ['staff', 'finance', 'supervisor'] as const) assert.equal(permissions(role, 'full').write, false);
  assert.equal(permissions('owner', 'view').decide(pending), false);
  assert.equal(permissions('inventory', 'none').write, false);
  assert.equal(permissions('inventory', 'edit').write, true);
  assert.equal(permissions('inventory', 'full').decide(pending), false);
  const owner = permissions('owner', 'full');
  assert.equal(owner.write, true);
  assert.equal(owner.decide(pending), true);
  assert.equal(owner.decide({ ...pending, mine: true }), false);
  assert.equal(owner.decide({ ...pending, status: 'APPROVED' }), false);
  assert.equal(owner.decide({ ...pending, status: 'REJECTED' }), false);
});
const lot = { lotId: 'a', orderId: 'PO1', lot: 'A', owner: 'Client A', material: 'Katun', unit: 'm',
  onHand: 10, reserved: 3, available: 7, wip: 2, consumed: 0, waste: 0 };
test('mutations bind the lot and order and use the correct stock ceiling', () => {
  const limits = { RESERVE: 7, RELEASE: 3, ISSUE: 10, RETURN: 2, CONSUME: 2, WASTE: 2, RETURN_CLIENT: 7 };
  assert.deepEqual(Object.keys(movementLabels).sort(), Object.keys(limits).sort());
  for (const [kind, limit] of Object.entries(limits)) {
    assert.equal(stockChange(lot, kind, String(limit + 1), 'valid'), null);
    assert.deepEqual(stockChange(lot, kind, String(limit), ' valid '), {
      lotId: 'a', orderId: 'PO1', kind, quantity: limit, note: 'valid',
    });
  }
  assert.equal(stockChange(lot, 'WASTE', '1', ' '), null);
  assert.equal(stockChange(lot, 'RETURN_CLIENT', '1', ''), null);
  assert.equal(stockChange({ ...lot, orderId: null }, 'ISSUE', '1', ''), null);
  assert.equal(stockChange(lot, 'RESERVE', '1,25', '')?.quantity, 1.25);
  for (const qty of ['', '-1', '0', 'NaN', '0x1']) assert.equal(stockChange(lot, 'ISSUE', qty, ''), null);
});

test('opname requires physical quantity and reason, accepts explicit zero, never writes an adjustment', () => {
  assert.equal(stockChange(lot, 'COUNT', '', 'habis'), null);
  assert.equal(stockChange(lot, 'COUNT', '8', ' '), null);
  assert.deepEqual(stockChange({ ...lot, reserved: 0 }, 'COUNT', '0', 'habis'), {
    lotId: 'a', actual: 0, expected: 10, reason: 'habis',
  });
  assert.equal(stockChange(lot, 'ADJUST_IN', '2', 'tes'), null);
});

test('same payload retries the same key, changed intent does not', () => {
  const key = retryKeys();
  const request = stockChange(lot, 'COUNT', '9', 'hilang')!;
  const first = key(request);
  assert.notEqual(key({ ...request, actual: 8 }), first);
  assert.equal(key({ ...request }), first);
  assert.notEqual(retryKeys()(request), first);
});
test('Client scope joins exact lots and orders, retains unmatched units and newest movements first', () => {
  const second = { ...lot, lotId: 'b', owner: 'Client B', orderId: 'PO2' };
  const movement = { lotId: 'a', actionKey: 'm', quantity: 1, kind: 'ISSUE', note: null, orderId: 'PO1', at: '2026-09-02T00:00:00Z' };
  const count = { id: 'c', lotId: 'a', expected: 10, actual: 9, reason: 'tes', ...pending };
  const report = { orderId: 'PO1', material: 'Katun', unit: 'roll', required: null, actual: 1, waste: 0 };
  const filtered = clientInventory({ balances: [lot, second], movements: [movement,
    { ...movement, actionKey: 'm2', at: '2026-09-02T08:00:00+07:00' }, { ...movement, actionKey: 'm3', lotId: 'b' }],
    counts: [count, { ...count, id: 'c2', lotId: 'b' }], total: 3,
    requirements: [report, { ...report, orderId: 'PO2' }] }, 'Client A');
  assert.deepEqual(filtered.balances, [lot]);
  assert.deepEqual(filtered.movements.map(m => m.actionKey), ['m2', 'm']);
  assert.deepEqual(filtered.counts, [count]);
  assert.deepEqual(filtered.requirements, [report]);
});
test('history walks every RPC page before filtering and rejects incomplete reads', async () => {
  const offsets: number[] = [];
  const first = { lotId: 'a', actionKey: 'm', quantity: 1, kind: 'ISSUE', note: null, orderId: 'PO1', at: '2026-09-02T00:00:00Z' };
  const read = async ({ offset }: { offset: number }) => {
    offsets.push(offset);
    return { data: { total: 2, balances: [lot], requirements: [], counts: [],
      movements: [{ ...first, actionKey: String(offset) }] }, error: null };
  };
  const result = await loadInventory(read, true);
  assert.deepEqual(offsets, [0, 1]);
  assert.equal(result.movements.length, 2);
  assert.equal(result.balances.length, 1);
  await assert.rejects(loadInventory(() => read({ offset: 0 }), true));
});