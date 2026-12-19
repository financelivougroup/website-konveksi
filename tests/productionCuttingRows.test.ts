import assert from 'node:assert/strict';
import test from 'node:test';
import { cuttingRows, cuttingDifference } from '../src/lib/productionCuttingRows.ts';

const plans = [{ variationId: 'v', color: 'Black', size: 'S', plannedQuantity: 100 }];
test('draft before pull, edit and reopen by variation id', () => {
  const [draft] = cuttingRows(plans, [], []);
  assert.equal(draft.variation, 'Black / S');
  assert.equal(draft.planValue, 100);
  assert.equal(draft.actualValue, null);
  assert.equal(cuttingDifference(100, null), null);
  const [saved] = cuttingRows(plans, [{id:'w', sourceVariationId:'v', warna:'Black', size:'S'}], [{workOrderId:'w', totalCutting:105}]);
  assert.equal(saved.id, draft.id);
  assert.equal(cuttingDifference(saved.planValue, saved.actualValue), -5);
  assert.equal(cuttingDifference(100, 105, ''), null);
  assert.equal(cuttingDifference(100, null, '97'), 3);
  assert.equal(cuttingDifference(100, null, '100'), 0);
  assert.equal(cuttingDifference(null, 10), null);
});
