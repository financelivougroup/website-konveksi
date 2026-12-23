import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  defaultSamplingBomUnit,
  parseSamplingBomQuantity,
  samplingBomLineHasEntry,
  samplingBomQuantityText,
  samplingBomSignature,
} from '../src/lib/samplingBom.ts';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('blank per-piece Qty is missing (null), never a silent 1; comma decimals stay valid', () => {
  assert.equal(parseSamplingBomQuantity(''), null);
  assert.equal(parseSamplingBomQuantity('   '), null);
  assert.equal(parseSamplingBomQuantity('1'), 1);
  assert.equal(parseSamplingBomQuantity('2,5'), 2.5);
  assert.equal(parseSamplingBomQuantity('0'), 0);
  assert.ok(Number.isNaN(parseSamplingBomQuantity('abc')));
  assert.equal(samplingBomQuantityText(null), '');
  assert.equal(samplingBomQuantityText(1.5), '1.5');
  assert.equal(defaultSamplingBomUnit('FABRIC'), 'm');
  assert.equal(defaultSamplingBomUnit('KANCING'), 'pcs');
});

test('BOM dirty signature strips editable text and ignores entry-less blank rows', () => {
  const saved = [{ id: 'line', category: 'Fabric', materialId: 'fabric', quantity: 1.5, unit: 'm' }];
  const typed = [{ id: 'line', category: 'Fabric', materialId: 'fabric', quantity: 1.5, quantityText: '1.50', unit: 'm' }];
  assert.equal(samplingBomSignature(typed), samplingBomSignature(saved));
  assert.equal(samplingBomLineHasEntry({ id: 'blank', category: '', materialId: '', quantity: null, unit: 'pcs' }), false);
  assert.notEqual(samplingBomSignature([{ ...saved[0], quantity: null }]), samplingBomSignature(saved));
});

test('Sampling BOM uses the shared final Production Order List grid and keeps Qty/Unit editable', () => {
  const component = read('components/Sampling/SamplingBomTable.tsx');
  assert.match(component, /import \{ DataTable \} from '@\/components\/Table\/DataTable'/);
  assert.match(component, /variant="plain"/);
  assert.match(component, /fillTemplate/);
  assert.match(component, /surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"/);
  assert.match(component, /headerRowClassName="\[&>th\]:font-medium \[&>th\]:text-neutral-950 dark:\[&>th\]:text-foreground"/);
  assert.match(component, /label: 'CATEGORY'[^\n]*\n?[\s\S]*label: 'NAME'[^\n]*\n?[\s\S]*label: 'QTY'/);
  assert.equal((component.match(/label: '/g) ?? []).length, 3, 'only Category, Name and Qty columns');
  assert.doesNotMatch(component, /Foto aksesoris/i, 'Sampling BOM has no Foto Aksesoris column');
  assert.match(component, /aria-label=\{`Qty per pcs \$\{label\}`\}/);
  assert.match(component, /aria-label=\{`Unit \$\{label\}`\}/);
  assert.doesNotMatch(component, /quantity \?\? 1|quantity \|\| 1/, 'missing qty must not become 1');
  assert.match(component, /line\.quantity == null \|\| !Number\.isFinite\(line\.quantity\) \? '—'/);
});

test('Sampling panel delegates its BOM table to the BOM component and no longer renders its own table/photo', () => {
  const panel = read('components/Sampling/SamplingAttemptPanel.tsx');
  assert.match(panel, /<SamplingBomTable/);
  assert.doesNotMatch(panel, /from '@\/components\/ui\/table'/);
  assert.doesNotMatch(panel, /Foto aksesoris/i);
  assert.match(panel, /parseSamplingBomQuantity\(value\)/);
  assert.match(panel, /quantity: line\.quantity == null \? null : line\.quantity/);
});
