import assert from 'node:assert/strict';
import test from 'node:test';
import { priceDraftIssue } from '../src/lib/orderEntryPriceDraft.ts';

const zeros = [0, 0, 0, 0, 0, 0, 0, 0].map(value => ({ value }));
const empties = [null, null, null, null, null, null, null, null].map(value => ({ value }));

test('a Request draft saves while every price component is still zero', () => {
  assert.equal(priceDraftIssue(zeros, 0), null);
});

test('a Request draft saves while every price component is empty', () => {
  assert.equal(priceDraftIssue(empties, 0), null);
});

test('a partially entered price still requires the other components', () => {
  const partial = [{ value: 5000 }, ...empties.slice(1)];
  assert.equal(priceDraftIssue(partial, 5000), 'Total harga per potong harus lebih dari Rp0');
});

test('a complete price must total more than zero', () => {
  const allZeroButFilled = [0, 0, 0, 0, 0, 0, 0, 1].map(value => ({ value }));
  assert.equal(priceDraftIssue(allZeroButFilled, 1), null);
});
