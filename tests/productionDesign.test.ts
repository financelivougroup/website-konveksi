import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productionDesign } from '../src/lib/productionDesign.ts';
import { registeredDesign } from '../src/lib/samplingDesign.ts';
import type { Design } from '../src/lib/designRegister';

const preparations = { po: { snapshot: { source: { clientId: '2' }, sampleCode: 'SMPL_CSC-28_AT-1' } } };
const designs = [
  { id: 8, clientId: 3, sampleCode: 'SMPL_CSC-28' },
  { id: 9, clientId: 2, sampleCode: 'SMPL_CSC-29' },
  { id: 23, clientId: 2, sampleCode: 'AD_CSC-28' },
] as Design[];

test('draft and pulled cards reconstruct the same Register identity from persisted preparation', () => {
  for (const group of [{ sourceOrderId: 'po', workOrders: [] }, { workOrders: [{ sourceOrderId: 'po' }] }]) {
    const sample = productionDesign(group, preparations);
    if (!sample) throw new Error('missing sample');
    assert.equal(registeredDesign(designs, sample)?.id, 23);
    assert.equal(registeredDesign(designs, { ...sample, clientId: '4' }), undefined);
  }
});

test('an order on a borrowed sample shows the owner photo, not the row of its own brand', () => {
  const rows = [{ id: 30, clientId: 1, sampleCode: 'SMPL_CSC-28', sharedFrom: 'Cassca' }, ...designs] as Design[];
  const sample = productionDesign({ sourceOrderId: 'po', workOrders: [] }, preparations)!;
  assert.deepEqual(sample, { clientId: '2', sampleCode: 'SMPL_CSC-28_AT-1' });
  assert.equal(registeredDesign(rows, sample)?.id, 23);
});

test('mixed-source and legacy orders retain their own photo, never infer a design by name', () => {
  for (const group of [{ workOrders: [] }, { sourceOrderId: 'other', workOrders: [] }, { workOrders: [{ sourceOrderId: 'po' }, { sourceOrderId: 'other' }] }]) {
    assert.equal(productionDesign(group, preparations), undefined);
  }
});