import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createQrProductScanService,
  scanIssueText,
  scanTokenFromPayload,
  type ScannedProduct,
} from '../src/services/qrProductScan.ts';

const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const origin = 'https://qr.konveksi.example';
const product: ScannedProduct = {
  workOrderId: 'WO-1', orderId: 'ORD-1', variationId: token, serialNo: 7,
  productName: 'Petal Top', kodeKonveksi: 'PDFF_CSC-TOP-20_B-00_PRDN',
  kodeClient: 'PO/02-CSC/2609/P032/B01/G0027', warna: 'Hitam', size: 'M', brand: 'Cassca',
};

test('scan token accepts the printed payload and the customer URL, nothing else', () => {
  assert.equal(scanTokenFromPayload(`KONVEKSI:QR:1:PRODUCT:${token.toUpperCase()}`), token);
  assert.equal(scanTokenFromPayload(`  KONVEKSI:QR:1:PRODUCT:${token.toUpperCase()}\n`), token);
  assert.equal(scanTokenFromPayload(`${origin}/qr-customer#p=${token}`, origin), token);
  // The URL is only trusted for the configured public origin.
  assert.throws(() => scanTokenFromPayload(`${origin}/qr-customer#p=${token}`), /QR_SCAN_UNREADABLE/);
  assert.throws(() => scanTokenFromPayload(`https://evil.example/qr-customer#p=${token}`, origin), /QR_SCAN_UNREADABLE/);
  assert.throws(() => scanTokenFromPayload(`KONVEKSI:QR:1:TAILOR:${token.toUpperCase()}`), /QR_SCAN_TAILOR_LABEL/);
  assert.throws(() => scanTokenFromPayload('not-a-label'), /QR_SCAN_UNREADABLE/);
  assert.throws(() => scanTokenFromPayload(''), /QR_SCAN_UNREADABLE/);
});

test('resolve sends exactly {token} to the RPC and returns the scanned identity', async () => {
  const calls: unknown[] = [];
  const service = createQrProductScanService(async (name, args) => {
    calls.push([name, args]);
    return { data: product, error: null };
  }, origin);
  assert.deepEqual(await service.resolve(`${origin}/qr-customer#p=${token}`), product);
  assert.deepEqual(calls, [['qr_product_scan_resolve', { p_input: { token } }]]);
});

test('unknown labels surface as NOT_FOUND, other RPC errors stay verbatim', async () => {
  const missing = createQrProductScanService(async () => ({ data: null, error: { message: 'QR_PRODUCT_NOT_FOUND' } }));
  await assert.rejects(missing.resolve(`KONVEKSI:QR:1:PRODUCT:${token.toUpperCase()}`), /QR_PRODUCT_NOT_FOUND/);
  const broken = createQrProductScanService(async () => ({ data: null, error: { message: 'PGRST202' } }));
  await assert.rejects(broken.resolve(`KONVEKSI:QR:1:PRODUCT:${token.toUpperCase()}`), /PGRST202/);
});

test('malformed RPC payloads never become a form selection', async () => {
  const sparse = (patch: Record<string, unknown>) => createQrProductScanService(async () => ({ data: { ...product, ...patch }, error: null }));
  const cases: Array<Record<string, unknown>> = [
    { workOrderId: '' },
    { workOrderId: null },
    { variationId: 'not-a-uuid' },
    { serialNo: 0 },
    { serialNo: '7' },
    { productName: 42 },
    { unexpectedField: true },
  ];
  for (const patch of cases) {
    await assert.rejects(sparse(patch).resolve(`KONVEKSI:QR:1:PRODUCT:${token.toUpperCase()}`), /QR_SCAN_INVALID_RESPONSE/);
  }
  const missingFields = createQrProductScanService(async () => ({ data: {}, error: null }));
  await assert.rejects(missingFields.resolve(`KONVEKSI:QR:1:PRODUCT:${token.toUpperCase()}`), /QR_SCAN_INVALID_RESPONSE/);
  const empty = createQrProductScanService(async () => ({ data: null, error: null }));
  await assert.rejects(empty.resolve(`KONVEKSI:QR:1:PRODUCT:${token.toUpperCase()}`), /QR_SCAN_INVALID_RESPONSE/);
});

test('operator-facing scan errors are Indonesian and never blank', () => {
  assert.match(scanIssueText(new Error('QR_PRODUCT_NOT_FOUND')), /tidak terdaftar/);
  assert.match(scanIssueText(new Error('QR_SCAN_TAILOR_LABEL')), /milik penjahit/);
  assert.match(scanIssueText(new Error('QR_SCAN_NOT_ELIGIBLE')), /belum memenuhi syarat/);
  assert.match(scanIssueText(new Error('SOMETHING_ELSE')), /SOMETHING_ELSE/);
  assert.match(scanIssueText('not an error'), /Coba lagi/);
});

test('a /scan/ URL carrying a tailor token surfaces the tailor-label error via the probe', async () => {
  const probed: string[] = [];
  const service = createQrProductScanService(
    async () => ({ data: null, error: { message: 'QR_PRODUCT_NOT_FOUND' } }),
    origin,
    async (t) => { probed.push(t); return true; },
  );
  await assert.rejects(
    service.resolve(`http://192.168.1.10:5173/scan/${token}`),
    /QR_SCAN_TAILOR_LABEL/,
  );
  assert.deepEqual(probed, [token]);
});

test('/scan/ unknown token with probe false stays QR_PRODUCT_NOT_FOUND', async () => {
  const service = createQrProductScanService(
    async () => ({ data: null, error: { message: 'QR_PRODUCT_NOT_FOUND' } }),
    origin,
    async () => false,
  );
  await assert.rejects(service.resolve(`http://host:5173/scan/${token}`), /QR_PRODUCT_NOT_FOUND/);
});

test('without a probe, /scan/ not-found behaviour is unchanged', async () => {
  const service = createQrProductScanService(
    async () => ({ data: null, error: { message: 'QR_PRODUCT_NOT_FOUND' } }),
    origin,
  );
  await assert.rejects(service.resolve(`http://host:5173/scan/${token}`), /QR_PRODUCT_NOT_FOUND/);
});

test('probe is never consulted for internal payloads or successful resolves', async () => {
  let probeCalls = 0;
  const probe = async () => { probeCalls++; return true; };
  const missing = createQrProductScanService(
    async () => ({ data: null, error: { message: 'QR_PRODUCT_NOT_FOUND' } }),
    origin,
    probe,
  );
  await assert.rejects(missing.resolve(`KONVEKSI:QR:1:PRODUCT:${token.toUpperCase()}`), /QR_PRODUCT_NOT_FOUND/);
  const found = createQrProductScanService(async () => ({ data: product, error: null }), origin, probe);
  assert.deepEqual(await found.resolve(`http://host:5173/scan/${token}`), product);
  assert.equal(probeCalls, 0);
});

test('probe errors propagate verbatim', async () => {
  const service = createQrProductScanService(
    async () => ({ data: null, error: { message: 'QR_PRODUCT_NOT_FOUND' } }),
    origin,
    async () => { throw new Error('PGRST202'); },
  );
  await assert.rejects(service.resolve(`http://host:5173/scan/${token}`), /PGRST202/);
});
