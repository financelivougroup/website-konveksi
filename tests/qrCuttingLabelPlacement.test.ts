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

test('first issuance is not blocked by lifecycle stage (existing Completed orders can issue)', () => {
  assert.doesNotMatch(admin, /Penerbitan pertama hanya tersedia/);
  assert.match(admin, /const canIssue = true/);
  assert.match(admin, /issueBatch/);
});

test('preflight alert clears preview, disables print and retries by reading, never issuing', () => {
  const report = admin.slice(admin.indexOf('function report'), admin.indexOf('async function load'));
  assert.match(report, /setError\(qrBatchErrorMessage\(error\)\)/);
  assert.match(report, /setBatch\(null\)/);
  assert.match(report, /setVerified\(false\)/);
  const alert = admin.slice(admin.indexOf('{error &&'), admin.indexOf('{!working && verified'));
  assert.match(alert, /role="alert"/);
  assert.match(alert, /disabled>Cetak semua label/);
  assert.match(alert, /load\(false\)/);
  assert.match(admin, /orderId && verified && batch &&[\s\S]*<QrPrintButton[^>]*prepare=\{prepareLabels\}/);
  assert.match(admin, /async function prepareLabels\(\)[\s\S]*await qrLabels.readBatch\(orderId\)/);
  assert.match(admin, /await prepareLabels\(\).*[\s\S]*await sendZebra/);
});
