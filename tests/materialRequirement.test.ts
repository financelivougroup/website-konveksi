import test from 'node:test';
import assert from 'node:assert/strict';
import { materialRequirement, totalMaterialPlan } from '../src/lib/materialRequirement.ts';

test('each BOM line multiplies the full plan without rounding small decimals', () => {
  const total = totalMaterialPlan([{ plannedQuantity: 7 }, { plannedQuantity: 13 }]);
  assert.equal(total, 20);
  assert.equal(materialRequirement('1,75', total), '35');
  assert.equal(materialRequirement('0.0000125', total), '0,00025');
  assert.equal(materialRequirement('0.1', 3), '0,3');
  assert.equal(materialRequirement('0.00125', 1), '0,00125');
  assert.equal(materialRequirement('', total), '—');
});

test('incomplete plans do not present partial requirements', () => {
  for (const plannedQuantity of [0, -1, undefined, null, 1.5]) {
    const total = totalMaterialPlan([{ plannedQuantity: 10 }, { plannedQuantity }]);
    assert.equal(total, null);
    assert.equal(materialRequirement('1.25', total), '—');
  }
  assert.equal(totalMaterialPlan([]), null);
});
