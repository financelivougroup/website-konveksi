import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHargaCodes } from '../src/lib/registerHargaCodes.ts';

const po = 'PO/01-ABC/2601/P003/B01/G0001';
const pdff = 'PDFF_ABC-PNT-01_B-00_PRDN';

test('Register Harga restores the PO and PDFF from a reversed historical snapshot', () => {
  assert.deepEqual(registerHargaCodes(pdff, po), { productionCode: po, clientProductionCode: pdff });
});

test('Register Harga keeps correctly ordered, incomplete and unrelated snapshots intact', () => {
  for (const [productionCode, clientProductionCode] of [
    [po, pdff], [po, 'ABC-01'], [pdff, null], [null, po], ['ABC-01', po], [pdff, 'ABC-01'],
  ]) {
    assert.deepEqual(registerHargaCodes(productionCode, clientProductionCode), { productionCode, clientProductionCode });
  }
});
