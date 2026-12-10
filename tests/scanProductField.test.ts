import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const field = readFileSync(new URL('../src/components/Production/ScanProductField.tsx', import.meta.url), 'utf8');

test('scan field is a big autofocus scanner box, not a product picker', () => {
  assert.match(field, /<Input[\s\S]*autoFocus/);
  assert.match(field, /className="h-14 w-full pl-10 text-base"/);
  assert.match(field, /<form onSubmit=\{\(event\) => \{ event\.preventDefault\(\); void submit\(\); \}\}>/);
  assert.match(field, /input\.current\?\.focus\(\)/);
  assert.doesNotMatch(field, /type="search"/);
  assert.doesNotMatch(field, /WorkOrderCardPicker|entryProductSuggestions|searchEntryWorkOrders/);
  assert.doesNotMatch(field, /orders=\{/);
});

test('scan field resolves through the RPC service and can be mocked', () => {
  assert.match(field, /const scanner = resolve \?\? qrProductScan\.resolve;/);
  assert.match(field, /qr_product_scan_resolve|qrProductScan/);
  assert.match(field, /onResolved\(scanned\)/);
  assert.match(field, /onResolved\(null\)/);
  assert.match(field, /eligibleWorkOrderIds\.includes\(scanned\.workOrderId\)/);
  assert.match(field, /QR_SCAN_NOT_ELIGIBLE/);
});

test('scan field reports processing, success, failure, and offers Scan ulang', () => {
  assert.match(field, /Memeriksa label…/);
  assert.match(field, /Label produk berhasil dipindai\./);
  assert.match(field, /Label belum terbaca/);
  assert.match(field, /role="alert"/);
  assert.match(field, /aria-live="polite"/);
  assert.match(field, /Scan ulang/);
  assert.match(field, /product\.productName/);
  assert.match(field, /product\.warna[\s\S]*product\.size/);
  assert.match(field, /product\.kodeKonveksi/);
  assert.match(field, /product\.kodeClient/);
  assert.match(field, /Lembar \{product\.serialNo\}/);
});

test('scan field offers an in-app camera scan reusing the operator camera utilities', () => {
  assert.match(field, /Scan pakai kamera/);
  assert.match(field, /onClick=\{\(\) => void startCamera\(\)\}/);
  assert.match(field, /openOperatorCamera\(\)/);
  assert.match(field, /qrFrameReader\(\)/);
  assert.match(field, /releaseOperatorCamera\(cameraStream\.current\)/);
  assert.match(field, /<video ref=\{cameraVideo\}[^>]*aria-label="Pratinjau kamera scan label produk"/);
  assert.match(field, /Tutup kamera/);
  assert.match(field, /onClick=\{stopCamera\}/);
  // A decoded frame goes through the exact same submit/resolve path as typing.
  assert.match(field, /void submit\(payload\)/);
  assert.match(field, /\(payloadOverride \?\? value\)\.trim\(\)/);
});

test('scan field explains an unavailable camera in Indonesian instead of failing silently', () => {
  assert.match(field, /QR_CAMERA_UNAVAILABLE/);
  assert.match(field, /Kamera tidak tersedia\. Buka halaman ini lewat HTTPS atau pakai scanner Bluetooth\./);
  assert.match(field, /CAMERA_UNAVAILABLE_TEXT/);
});
