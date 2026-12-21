import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = (path: string) => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
for (const page of ['DeliveryPage', 'MaterialInventoryPage']) test(`${page} uses final list grid for all tabs`, () => {
  const text = source(`pages/${page}.tsx`);
  assert.match(text, /components\/Table\/ProductionListGrid/);
  assert.doesNotMatch(text, /components\/ui\/table|<TableHeader/);
  assert.equal(text.match(/<Grid[ >]/g)?.length, page === 'DeliveryPage' ? 1 : 4);
});
test('shared grid matches the Production Order List surface, size, and pagination', () => {
  const grid = source('components/Table/ProductionListGrid.tsx');
  const po = source('pages/ProductionMonitoring.tsx');
  for (const field of ['bodyTextClass', 'surfaceClassName', 'headerRowClassName', 'rowHeight']) {
    const pattern = new RegExp(field + '="[^"]+"');
    assert.equal(grid.match(pattern)?.[0], po.slice(po.indexOf('<DataTable')).match(pattern)?.[0]);
  }
  assert.match(grid, /<DataTable variant="plain" fillTemplate fillHeight/);
  assert.match(grid, /<PageFooter/);
  assert.match(grid, /useClientPagination/);
});
