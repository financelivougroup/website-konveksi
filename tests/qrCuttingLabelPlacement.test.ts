import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../src/components/Production/QrCuttingAdmin.tsx', import.meta.url), 'utf8');

test('label generator lives only in the Cutting step card', () => {
  const tab = page.slice(page.indexOf('{/* CUTTING LOG */}'), page.indexOf('{/* TAB LOG DUA PANEL'));
  assert.doesNotMatch(tab, /QrCuttingAdmin/);
  assert.doesNotMatch(tab, /Label produk per batch/);

  const cutting = page.slice(page.indexOf('cuttingContent={(() => {'), page.indexOf('costingContent={(() => {'));
  assert.match(cutting, /<h3 className="text-sm font-semibold">Cutting<\/h3>/);
  assert.match(cutting, /<QrCuttingAdmin key=\{orderId\} orderId=\{isQrLabelAdmin\(profile\.role\) \? orderId : undefined\} currentCutting=\{currentLifecycleStage === 'CUTTING'\} \/>/);
});

test('the batch label button is the component moved with the card content', () => {
  assert.match(admin, /Label produk per batch/);
  assert.match(admin, /qrLabels\.(issueBatch|readBatch)/);
});
