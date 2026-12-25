import test from 'node:test';
import assert from 'node:assert/strict';
import { receiptTotals } from '../src/lib/materialReceiptTotals.ts';

test('mixed receipts group pieces without double counting lengths', () => {
  assert.deepEqual(receiptTotals(620, [
    { unit: 'm', qty: 320, qtyM: 320 }, { unit: 'm', qty: 300, qtyM: 300 },
    { unit: 'pcs', qty: 200, qtyM: null }, { unit: ' PCS ', qty: 200, qtyM: null },
  ]), { mixed: true, value: '620,00 m · 400 pcs' });
});
test('unmeasured rolls and packs retain original units', () => {
  assert.equal(receiptTotals(null, [{ unit: 'roll', qty: 2, qtyM: null }, { unit: 'pack', qty: 2, qtyM: null }]).value, '2 roll · 2 pack');
  assert.equal(receiptTotals(null, []).value, '—');
  assert.deepEqual(receiptTotals(9.14, [{ unit: 'yd', qty: 10, qtyM: 9.14 }]), { mixed: false, value: '9,14' });
});
