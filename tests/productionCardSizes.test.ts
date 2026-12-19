import assert from 'node:assert/strict';
import test from 'node:test';
import { productionCardSizes } from '../src/lib/productionCardSizes.ts';

test('preserves first spelling and order of distinct trimmed sizes', () => {
  const rows = [{ size: ' xl ' }, {}, { size: 'S' }, { size: 'XL' }, { size: ' ' }, { size: ' M' }] as const;
  assert.equal(productionCardSizes(rows), 'xl · S · M');
});

test('shows a dash when there are no usable sizes', () => {
  assert.equal(productionCardSizes([]), '—');
  assert.equal(productionCardSizes([{}, { size: null }, { size: '  ' }, { size: '' }]), '—');
});
