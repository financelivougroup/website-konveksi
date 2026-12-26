import assert from 'node:assert/strict';
import test from 'node:test';
import { materialSubtotals } from '../src/lib/costingSummary.ts';
import { materialSourcingPayload, materialScope, newSourcingRow, sourcingRowsFromServer, updateSourcingRow } from '../src/lib/materialSourcingDraft.ts';
import { materialRequirement, sizedRequirement, totalMaterialPlan } from '../src/lib/materialRequirement.ts';

const sizes = ['M','L','XL'];
const plans = [66,51].flatMap((plannedQuantity, i) => sizes.map(size => ({
  color: i ? 'Smoked Espresso' : 'Black', size, plannedQuantity,
})));
const fabric = (materialId: string) => newSourcingRow({ materialId, unit: 'm', category: 'fabric', providedBy: 'CLIENT',
  qtyPerPiece: '1.4', sizeRates: sizes.map((size,i) => ({ size, qtyPerPiece: ['1,40','1.52','1.70'][i] })),
});

test('Gena Pants: inferred scopes survive serialization and reordering without stacking rates', () => {
  const rows = [fabric('Twill | SEO'), fabric('Twill-BLK')];
  const saved = materialSourcingPayload(rows, plans);
  assert.equal(saved.error, null);
  assert.deepEqual(saved.rows.map(r => r.variationColor), ['Smoked Espresso','Black']);
  const reopened = sourcingRowsFromServer(JSON.parse(JSON.stringify(saved.rows)));
  assert.deepEqual(reopened.map(row => sizedRequirement(row.sizeRates!, materialScope(row, plans.toReversed()).plans)), ['235,62','304,92']);
  assert.deepEqual(materialSourcingPayload(reopened, plans), saved);
  const priced = saved.rows.map((row,i) => ({...row, providedBy: 'KONVEKSI' as const, unitPrice: i ? 100 : 200 }));
  assert.deepEqual(materialSubtotals(priced, [plans[0], plans[4]]), [
    {size:'Black · M', value:140}, {size:'Smoked Espresso · L', value:304},
  ]);
});

test('ambiguous, conflicting and missing matches require selection; explicit all and legacy stay shared', () => {
  for (const id of ['Unspecified', 'BLK-SEO', 'BLKISH']) assert.match(materialSourcingPayload([fabric(id)], plans).error!, /warna/);
  assert.equal(materialScope(fabric('Kain SMK'), plans).color, 'Smoked Espresso');
  assert.equal(materialScope(fabric('Kain 01'), plans, [{materialId:'Kain 01', name:'Twill Black'}]).color, 'Black');
  const shared = { ...fabric('BLK'), variationColor: null, sizeRates: undefined };
  const saved = materialSourcingPayload([shared], plans);
  assert.equal('variationColor' in saved.rows[0], false);
  const [legacy] = sourcingRowsFromServer(saved.rows);
  assert.equal(materialScope(legacy, plans).plans.length, 6);
  const [replacement] = updateSourcingRow([legacy], legacy.key, { materialId: 'Kain SEO' });
  assert.equal(materialScope(replacement, plans).color, 'Smoked Espresso');
  assert.equal(materialScope({...shared, variationColor:'Black'}, plans).plans.length, 3);
  assert.equal(materialScope({...fabric('BLK'), category:'LABEL BRAND'}, plans).plans.length, 6);
});

test('scope limits shared rates, size coverage, incomplete plans, and rejects a removed selection', () => {
  const row = { ...fabric('SEO'), variationColor:'Black' };
  const changed = [plans[1], {...plans[3], size:'XXL', plannedQuantity:null}];
  const scoped = materialScope(row, changed);
  assert.equal(materialRequirement(row.qtyPerPiece, totalMaterialPlan(scoped.plans)), '92,4');
  assert.deepEqual(materialSourcingPayload([row],changed).rows[0].sizeRates, [{size:'L', qtyPerPiece:1.52}]);
  assert.match(materialSourcingPayload([row],[changed[1]]).error!, /warna/);
  assert.match(materialSourcingPayload([row],[...changed,{...plans[1],size:'XS'}]).error!, /size XS/);
});
