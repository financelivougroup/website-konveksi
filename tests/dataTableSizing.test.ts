import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePlainColumnSizing, type DataTableColumnSize } from '../src/components/Table/dataTableSizing.ts';

const columns: DataTableColumnSize[] = [
  { id: 'product', size: 150, minSize: 90, maxSize: 250, enabled: true },
  { id: 'client', size: 110, minSize: 60, maxSize: 480, enabled: true },
  { id: 'control', size: 32, minSize: 32, maxSize: 32, enabled: false },
];

function sizes(overrides: Record<string, number>, width: number, stretch = true) {
  return Object.values(resolvePlainColumnSizing(columns, overrides, width, 28, stretch));
}

test('plain grids distribute spare width without growing a fixed control or exceeding a cap', () => {
  assert.deepEqual(sizes({}, 700), [250, 390, 32]);
  assert.deepEqual(sizes({}, 1000), [250, 480, 32]);
});

test('a manual width remains visible while untouched columns take the spare space', () => {
  assert.deepEqual(sizes({ product: 190 }, 700), [190, 450, 32]);
  assert.deepEqual(sizes({ product: 20, client: 700 }, 1000), [90, 480, 32]);
});

test('a narrow viewport scrolls, and pinned layouts retain sizing for exact offsets', () => {
  assert.deepEqual(sizes({}, 210), [150, 110, 32]);
  assert.deepEqual(sizes({ product: 220 }, 700, false), [220, 110, 32]);
});
