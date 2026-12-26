import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { availablePdff, productIdFromClientCode, requiresPdff, searchClientOrders } from '../src/lib/clientProductionCodes.ts';

test('Product ID comes only from the client production code, never the sample', () => {
  for (const code of ['PDFF_CSC-PNT-02_B-01', 'PDFF_CSC-PNT-02_B-01_PRDN', 'CSC-PNT-02_B-01']) {
    assert.equal(productIdFromClientCode(code), 'CSC-PNT-02');
  }
  assert.equal(productIdFromClientCode('JCR-DRS-02_B-00'), 'JCR-DRS-02');
  for (const code of [null, '', ' ', 'P001', 'PDFF_', 'PO/03-JCR/2612/P001/B03/G0003']) {
    assert.equal(productIdFromClientCode(code), '');
  }
});

const noir = { code: 'PDFF_CSC-PNT-02_B-00_PRDN', brand: 'Cassca', clientId: '2', clientCode: '02-CSC',
  productId: 'CSC-PNT-02', product: 'Noir Pants', date: '2026-12-01', orderNumber: 'PO-22', quantity: 0 };
const gena = { ...noir, code: 'PDFF_LVU-PNT-03_B-00_PRDN', clientId: '1', clientCode: '01-LVU', brand: 'Livou',
  productId: 'LVU-PNT-03', product: 'Gena Pants', date: '2026-12-02', orderNumber: 'PO-23' };

test('latest normalized PDFF wins; zero POS qty is valid and unknown dates come last', () => {
  const stale = { ...noir, date: '', code: ` ${noir.code.toLowerCase()} `, quantity: 100 };
  assert.deepEqual(availablePdff([stale, noir, gena]), [gena, noir]);
  assert.deepEqual(availablePdff([]), []);
  assert.throws(() => availablePdff([{ ...noir, product: '' }]));
  assert.throws(() => availablePdff(null));
});

test('a PDFF name loses only the suffix that repeats its own Product ID', () => {
  const name = (product: string, productId = gena.productId) => availablePdff([{ ...gena, product, productId }])[0].product;
  assert.equal(name('Gena Pants | LVU-PNT-03'), 'Gena Pants');
  assert.equal(name(' Sheen Pants  | CSC-PNT-05 ', 'CSC-PNT-05'), 'Sheen Pants');
  for (const product of ['Gena Pants', 'Gena Pants | LVU-PNT-02', 'Gena Pants | LVU-PNT-03 | XL', 'Top | Skirt Set', 'Gena Pants LVU-PNT-03', 'LVU-PNT-03']) {
    assert.equal(name(product), product);
  }
});

test('search both brands by code, order, client, product or SKU without changing order', () => {
  for (const text of [' noir ', 'po-22', 'CSC-PNT', '02-csc', 'cassca', noir.code]) {
    assert.deepEqual(searchClientOrders([gena, noir], text), [noir]);
  }
  assert.deepEqual(searchClientOrders([gena, noir], '  '), [gena, noir]);
  assert.deepEqual(searchClientOrders([gena, noir], 'Mii'), []);
  for (const brand of [' LIVOU ', 'Cassca']) assert.equal(requiresPdff(brand), true);
  assert.equal(requiresPdff('Other'), false);
});

test('create does not render a stage picker or copy and validate order prices', () => {
  const create = readFileSync('src/components/Production/CreateOrderDetail.tsx', 'utf8');
  const form = readFileSync('src/components/OrderEntry/OrderEntryDialog.tsx', 'utf8');
  assert.doesNotMatch(create, /lifecycleNavigation=\{<LifecycleStepper/);
  assert.doesNotMatch(form, /fetchLastPrice|priceDraftIssue|componentSchema|sample.sampleCode} —/);
});
