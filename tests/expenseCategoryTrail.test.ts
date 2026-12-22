import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrailLayout, trailPath, trailLevelLabel } from '../src/lib/expenseCategoryTrail.ts';
import { selectionFromEntry, selectionFromNames, selectionNames } from '../src/lib/expenseCategorySelection.ts';
import type { ExpenseCategory } from '../src/lib/expenseCategories.ts';

const cat = (id: number, level: ExpenseCategory['level'], parentId: number | null, name: string, sortOrder = 0, isActive = true): ExpenseCategory => ({
  id, level, parentId, name, sortOrder, isActive,
});

const rows: ExpenseCategory[] = [
  cat(1, 'type', null, 'SEWING', 1),
  cat(2, 'main', 1, 'THREAD', 1),
  cat(3, 'main', 1, 'NEEDLE', 2),
  cat(4, 'sub', 2, 'COTTON', 1),
  cat(5, 'sub', 3, 'JUKI', 1),
  cat(6, 'item', 4, '40/2', 1),
  cat(7, 'item', 4, '30/2', 2, false),
  cat(8, 'item', 5, 'DBx1', 1),
  cat(9, 'type', null, 'CUTTING', 2),
];

test('trail layout menempatkan empat kolom dan menjaga Division di tengah cabang', () => {
  const layout = buildTrailLayout(rows, 1)!;
  assert.ok(layout);
  assert.equal(layout.mainCount, 2);
  assert.equal(layout.subCount, 2);
  assert.equal(layout.itemCount, 3);
  assert.equal(layout.nodes.length, 8);
  assert.equal(layout.edges.length, 7);

  const root = layout.nodes.find((node) => node.id === 'root')!;
  const mains = layout.nodes.filter((node) => node.level === 'main');
  assert.equal(root.col, 0);
  assert.ok(mains.every((node) => node.col === 1));
  const mean = (mains[0].y + mains[1].y) / 2;
  assert.ok(Math.abs(root.y - mean) < 0.001);

  // Main kedua berada di bawah cabang pertama (tidak bertumpuk).
  assert.ok(mains[1].y > mains[0].y);
  // Item non-aktif tetap tampil di trail pengelola.
  assert.equal(layout.nodes.some((node) => node.label === '30/2' && !node.isActive), true);
  assert.ok(layout.height > Math.max(...layout.nodes.map((node) => node.y)));
});

test('trail layout mengembalikan null untuk type yang tidak ada', () => {
  assert.equal(buildTrailLayout(rows, 999), null);
});

test('trailPath menyusun rantai Division → Item dan label tingkat', () => {
  const layout = buildTrailLayout(rows, 1)!;
  assert.deepEqual(trailPath(layout, 'c-6').map((node) => node.label), ['SEWING', 'THREAD', 'COTTON', '40/2']);
  assert.deepEqual(trailPath(layout, 'c-3').map((node) => node.label), ['SEWING', 'NEEDLE']);
  assert.equal(trailLevelLabel('division'), 'Type');
  assert.equal(trailLevelLabel('main'), 'Main Category');
  assert.equal(trailLevelLabel('sub'), 'Sub Category');
  assert.equal(trailLevelLabel('item'), 'Item');
});

test('selection helpers mengubah nama/ID kategori menjadi pilihan cascade', () => {
  const byName = selectionFromNames(rows, ['SEWING', 'THREAD', 'COTTON', '40/2']);
  assert.deepEqual(byName, { typeId: 1, mainId: 2, subId: 4, itemId: 6 });
  assert.deepEqual(selectionNames(rows, byName), {
    typeName: 'SEWING', mainCategoryName: 'THREAD', subCategoryName: 'COTTON', itemName: '40/2',
  });
  assert.deepEqual(selectionFromNames(rows, ['SEWING', 'NEEDLE', 'JUKI', 'missing']), {
    typeId: 1, mainId: 3, subId: 5, itemId: null,
  });

  const byId = selectionFromEntry(rows, { categoryId: 4, itemId: 6 });
  assert.deepEqual(byId, { typeId: 1, mainId: 2, subId: 4, itemId: 6 });
  // Data lama tanpa ID jatuh ke pencarian nama.
  const legacy = selectionFromEntry(rows, { categoryId: null, itemId: null, typeName: 'SEWING', mainCategoryName: 'NEEDLE', subCategoryName: 'JUKI', itemName: 'DBx1' });
  assert.deepEqual(legacy, { typeId: 1, mainId: 3, subId: 5, itemId: 8 });
});
