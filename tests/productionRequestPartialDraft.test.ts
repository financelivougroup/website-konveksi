import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyOrderEntryValues, orderEntryValuesFromDetail, isOrderPriceComplete, mergeOrderPriceComponents } from '../src/lib/orderEntry.ts';
import type { OrderEntryDetail } from '../src/types/pipeline.ts';

test('new Request prices are unknown, not explicit zero', () => {
  const values = emptyOrderEntryValues();
  assert.ok(values.components.every(c => c.value === null));
  assert.equal(isOrderPriceComplete(values.components), false);
  assert.equal(mergeOrderPriceComponents([{ key: 'jahit', label: 'Jahit', value: 0 }]).find(c => c.key === 'jahit')?.value, 0);
});

test('reopening partial Request preserves row UUID and unknowns without defaults', () => {
  const detail = { productionCode: 'PO', clientProductionCode: null, productId: 'P', product: 'Shirt', brand: 'Buyer',
    variations: [{ id: 'stable', color: null, size: 'M', quantity: 0, plannedQuantity: null }], pricing: { components: [] } } as unknown as OrderEntryDetail;
  const values = orderEntryValuesFromDetail(detail);
  assert.deepEqual(values.variations, [{ id: 'stable', color: '', size: 'M', plannedQuantity: null }]);
  assert.ok(values.components.every(c => c.value === null));
});
