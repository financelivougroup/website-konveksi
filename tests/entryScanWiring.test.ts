import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const pages = [
  ['SewingEntryForm', 'sewing-scan'],
  ['KancingEntryForm', 'kancing-scan'],
  ['FinishingEntryForm', 'finishing-scan'],
] as const;
const source = (name: string) => readFileSync(new URL(`../src/pages/${name}.tsx`, import.meta.url), 'utf8');

for (const [name, scanId] of pages) {
  test(`${name} records entry from a scanned product, not a Work Order picker`, () => {
    const page = source(name);
    assert.doesNotMatch(page, /WorkOrderCardPicker|entryProductSuggestions|searchEntryWorkOrders/);
    assert.match(page, /import \{ ScanProductField \} from '@\/components\/Production\/ScanProductField';/);
    assert.match(page, new RegExp(`<ScanProductField\\s+id="${scanId}"`));
    assert.match(page, /eligibleWorkOrderIds=\{availableWO\.map\(\(wo\) => wo\.id\)\}/);
    assert.match(page, /onResolved=\{handleScanResolved\}/);
    assert.match(page, /disabled=\{busy \|\| Boolean\(loadError\)\}/);
    // The selection contract the quantity form depends on stays intact.
    assert.match(page, /const \{ woId \} = selection;/);
    assert.match(page, /setSelection\(nextId \? selectEntryWorkOrder\(availableWO, nextId\) : EMPTY_ENTRY_SELECTION\);/);
    assert.match(page, /workOrderId: woId/);
    assert.match(page, /const handleScanResolved = \(product: ScannedProduct \| null\) => \{\s*handleWorkOrderSelect\(product\?\.workOrderId \?\? ''\);\s*\};/);
    // No manual product search box survives on entry pages.
    assert.doesNotMatch(page, /type="search"/);
    assert.doesNotMatch(page, /Pilih Produksi/);
  });
}
