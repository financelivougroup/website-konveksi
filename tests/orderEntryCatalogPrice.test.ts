import * as draftsModule from '../src/lib/materialSourcingDraft.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/components/OrderEntry/OrderEntryDialog.tsx', import.meta.url), 'utf8')
  + readFileSync(new URL('../src/lib/materialSourcingDraft.ts', import.meta.url), 'utf8').replace(/^export /gm, '')
  + readFileSync(new URL('../src/components/OrderEntry/MaterialSourcingEditor.tsx', import.meta.url), 'utf8');

test('material_catalog_list price prefills Konveksi rows on save, including initial rows', () => {
  const fns = draftsModule;
  const prices = new Map([['benang-01', 750], ['kain-01', 4000]]);
  const base = { key: 'a', materialId: 'BENANG-01', category: 'accessories', unit: 'pcs', qtyPerPiece: '4', shippedQty: '', shippedUnit: '', manual: false };
  const initial = fns.materialSourcingPayload([{ ...base, providedBy: 'KONVEKSI', unitPrice: '' }], [], prices) as { rows: Array<Record<string, unknown>> };
  assert.equal(initial.rows[0].unitPrice, 750);
  const override = fns.materialSourcingPayload([{ ...base, providedBy: 'KONVEKSI', unitPrice: '900' }], [], prices) as { rows: Array<Record<string, unknown>> };
  assert.equal(override.rows[0].unitPrice, 900);
  const client = fns.materialSourcingPayload([{ ...base, providedBy: 'CLIENT', unitPrice: '' }], [], prices) as { rows: Array<Record<string, unknown>> };
  assert.equal(client.rows[0].unitPrice, null);
});

test('catalog prices fill only blank Konveksi rows and never clear user input', () => {
  const fns = draftsModule;
  const prices = new Map([['benang-01', 750]]);
  const rows = fns.applyCatalogPrices([
    { key: 'a', materialId: 'BENANG-01', providedBy: 'KONVEKSI', unitPrice: '' },
    { key: 'b', materialId: 'BENANG-01', providedBy: 'KONVEKSI', unitPrice: '1000' },
    { key: 'c', materialId: 'BENANG-01', providedBy: 'CLIENT', unitPrice: '' },
    { key: 'd', materialId: 'BENANG-01', providedBy: '', unitPrice: '' },
  ], prices) as Array<Record<string, unknown>>;
  assert.deepEqual(rows.map(row => row.unitPrice), ['750', '1000', '', '']);
});

test('register average price overrides catalog price by material name and keeps catalog fallback', () => {
  const fns = draftsModule;
  const merged = fns.mergeCatalogPrices(
    [{ materialId: 'BENANG-01', unitPrice: 750 }, { materialId: 'KAIN-01', unitPrice: 4000 }, { materialId: 'NO PRICE', unitPrice: null }],
    [{ name: '  Benang-01 ', avgPrice: 820.5 }, { name: 'Label', avgPrice: 300 }],
  ) as Map<string, number | null>;
  assert.equal(merged.get('benang-01'), 820.5);
  assert.equal(merged.get('label'), 300);
  assert.equal(merged.get('kain-01'), 4000);
  assert.equal(merged.get('no price'), null);
  assert.equal(merged.get('missing'), undefined);
});

test('OrderEntry loads catalog prices and prefills them when Konveksi is selected', () => {
  assert.match(source, /materialCatalogSvc\.list\(\{ includeInactive: false \}\)/);
  assert.match(source, /materialCatalogSvc\.listRegister\(\)/);
  assert.match(source, /mergeCatalogPrices\(/);
  assert.match(source, /value === 'KONVEKSI'[\s\S]*?unitPrice: row\.unitPrice \|\| catalogPriceText\(catalogPrices, row\.materialId\)/);
  assert.match(source, /materialSourcingPayload\(sourcingRows, plans, catalogPrices, catalog\)/);
});
