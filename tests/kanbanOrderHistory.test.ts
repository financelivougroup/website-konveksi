import test from 'node:test';
import assert from 'node:assert/strict';
import { kanbanOrderHistory } from '../src/lib/kanbanOrderHistory.ts';

test('first order and first product for a returning client are distinct', () => {
  assert.deepEqual(kanbanOrderHistory('PO/03-JCR/2612/P001/B01/G0001', 'JCR-DRS-02_B-00'), { restock: 0, repeat: 0 });
  assert.deepEqual(kanbanOrderHistory('PO/03-JCR/2701/P002/B01/G0009'), { restock: 0, repeat: 8 });
});

test('use internal PO counters, never the client batch, including reversed legacy columns', () => {
  const code = 'PO/03-JCR/2702/P001/B04/G0018';
  assert.deepEqual(kanbanOrderHistory(code, 'JCR-DRS-02_B-01'), { restock: 3, repeat: 17 });
  assert.deepEqual(kanbanOrderHistory('PDFF_CSC-TOP-01_B-07_PRDN', ' PO/02-CSC/2612/P1234/B102/G10005 '), { restock: 101, repeat: 10004 });
});

test('unknown, contradictory or invalid ordinals do not invent first orders', () => {
  const missing = { restock: null, repeat: null };
  for (const value of [null, undefined, '', 'JCR-DRS-02_B-00', 'PO/03-JCR/2612/P001/B00/G0000', 'PO/03-JCR/2612/P001/B05/G0002', 'PO/03-JCR/2612/P001/B01/G999999999999999999']) {
    assert.deepEqual(kanbanOrderHistory(value), missing);
  }
  assert.deepEqual(kanbanOrderHistory('PO/03-JCR/2612/P001/B01/G0001', 'PO/03-JCR/2612/P001/B02/G0002'), missing);
});
