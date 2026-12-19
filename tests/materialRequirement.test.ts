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
import { sizedRequirement, productionSizes } from '../src/lib/materialRequirement.ts';

test('size rates replace the shared rate; colours share one size without rounding', () => {
  const plans = [{size:'S', plannedQuantity:3}, {size:' m ', plannedQuantity:5}, {size:'M', plannedQuantity:2}, {size:'L', plannedQuantity:4}];
  const rates = [{size:'S', qtyPerPiece:1.2}, {size:'M', qtyPerPiece:1.5}, {size:'L', qtyPerPiece:1.725}];
  assert.deepEqual(productionSizes(plans), ['S','M','L']);
  assert.equal(sizedRequirement(rates, plans), '21');
  assert.equal(sizedRequirement(rates.slice(1), plans), '17,4');
  assert.equal(sizedRequirement(rates, [...plans,{size:'M', plannedQuantity:null}]), '—');
  assert.equal(sizedRequirement(rates, plans.slice(1)), '—');
});
