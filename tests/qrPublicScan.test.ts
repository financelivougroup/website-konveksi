import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';
import {
  createQrPublicScanService,
  normalizePublicScanToken,
  type PublicScannedProduct,
  type PublicScannedTailor,
} from '../src/services/qrPublicScan.ts';
import { parseQrLabelPayload, qrLabelPayload } from '../src/services/qrLabels.ts';
import { publicScanTokenFromPath, QR_PUBLIC_SCAN_PREFIX } from '../src/pages/publicScanRoute.ts';
import { encodeQrMatrix, printedLabelEncoding, publicScanUrl } from '../src/services/qrLabelGraphic.ts';
import { scanTokenFromPayload } from '../src/services/qrProductScan.ts';

const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const product: PublicScannedProduct = {
  workOrderId: 'WO-1', orderId: 'ORD-1', variationId: token, serialNo: 7,
  productName: 'Petal Top', kodeKonveksi: 'PDFF_CSC-TOP-20_B-00_PRDN',
  kodeClient: 'PO/02-CSC/2609/P032/B01/G0027', warna: 'Ivory', size: 'M', brand: 'Cassca',
};

const tailor: PublicScannedTailor = {
  kind: 'tailor', tailorId: 1, tailorCode: 'PNJ-01', name: 'Arief Budiman',
  avatarKey: 'biru', joinDate: '2025-10-06',
};

test('publicScanTokenFromPath extracts the segment after /scan/ only', () => {
  assert.equal(QR_PUBLIC_SCAN_PREFIX, '/scan/');
  assert.equal(publicScanTokenFromPath(`/scan/${token}`), token);
  assert.equal(publicScanTokenFromPath('/scan/'), '');
  assert.equal(publicScanTokenFromPath('/scan'), null);
  assert.equal(publicScanTokenFromPath('/qr-customer'), null);
  assert.equal(publicScanTokenFromPath(`/scanning/${token}`), null);
  assert.equal(publicScanTokenFromPath('/'), null);
});

test('token normalization lowercases valid UUIDs and rejects everything else', () => {
  assert.equal(normalizePublicScanToken(token), token);
  assert.equal(normalizePublicScanToken(token.toUpperCase()), token);
  assert.equal(normalizePublicScanToken(`  ${token}  `), token);
  assert.equal(normalizePublicScanToken('not-a-uuid'), null);
  assert.equal(normalizePublicScanToken(''), null);
  assert.equal(normalizePublicScanToken(`${token}/extra`), null);
  assert.equal(normalizePublicScanToken(token.replace(/-/g, '')), null);
});

test('resolvePublicScan sends exactly {p_token} and returns the validated identity', async () => {
  const calls: unknown[] = [];
  const service = createQrPublicScanService(async (name, args) => {
    calls.push([name, args]);
    return { data: product, error: null };
  });
  assert.deepEqual(await service.resolvePublicScan(token.toUpperCase()), product);
  assert.deepEqual(calls, [['qr_public_scan', { p_token: token }]]);
});

test('resolvePublicScan never calls the RPC for a non-UUID token', async () => {
  const service = createQrPublicScanService(async () => assert.fail('RPC called for invalid token'));
  await assert.rejects(service.resolvePublicScan('PNJ-23'), /QR_SCAN_INVALID_INPUT/);
  await assert.rejects(service.resolvePublicScan(''), /QR_SCAN_INVALID_INPUT/);
});

test('RPC error codes map to typed errors (not-found / disabled / invalid input)', async () => {
  for (const code of ['QR_PRODUCT_NOT_FOUND', 'QR_PUBLIC_SCAN_DISABLED', 'QR_SCAN_INVALID_INPUT']) {
    const service = createQrPublicScanService(async () => ({ data: null, error: { message: code } }));
    await assert.rejects(service.resolvePublicScan(token), new RegExp(code));
  }
  // Codes embedded in a longer PostgREST message still surface cleanly.
  const wrapped = createQrPublicScanService(async () => ({
    data: null,
    error: { message: 'function qr_public_scan(uuid) error: QR_PRODUCT_NOT_FOUND' },
  }));
  await assert.rejects(wrapped.resolvePublicScan(token), /^Error: QR_PRODUCT_NOT_FOUND$/);
  const other = createQrPublicScanService(async () => ({ data: null, error: { message: 'PGRST202' } }));
  await assert.rejects(other.resolvePublicScan(token), /PGRST202/);
});

test('malformed RPC payloads become QR_SCAN_INVALID_RESPONSE', async () => {
  const sparse = (patch: Record<string, unknown>) =>
    createQrPublicScanService(async () => ({ data: { ...product, ...patch }, error: null }));
  for (const patch of [
    { workOrderId: '' }, { workOrderId: null }, { variationId: 'not-a-uuid' },
    { serialNo: 0 }, { serialNo: '7' }, { productName: 42 },
  ]) {
    await assert.rejects(sparse(patch).resolvePublicScan(token), /QR_SCAN_INVALID_RESPONSE/);
  }
  // Unknown extra keys are now stripped (loose object) so a newer RPC shape
  // never breaks identity resolution; detail fields degrade tolerantly.
  assert.equal((await sparse({ unexpectedField: true }).resolvePublicScan(token)).productName, 'Petal Top');
  for (const data of [{}, null]) {
    const service = createQrPublicScanService(async () => ({ data, error: null }));
    await assert.rejects(service.resolvePublicScan(token), /QR_SCAN_INVALID_RESPONSE/);
  }
  // Nullable text fields stay nullable (a label without brand/client resolves).
  const lean = createQrPublicScanService(async () => ({
    data: { ...product, kodeClient: null, warna: null, size: null, brand: null }, error: null,
  }));
  assert.equal((await lean.resolvePublicScan(token)).brand, null);
});

test('resolvePublicScanAny returns the product without probing the tailor RPC', async () => {
  const calls: unknown[] = [];
  const service = createQrPublicScanService(async (name, args) => {
    calls.push([name, args]);
    return { data: product, error: null };
  });
  assert.deepEqual(await service.resolvePublicScanAny(token), product);
  assert.deepEqual(calls, [['qr_public_scan', { p_token: token }]]);
});

test('resolvePublicScanAny falls back to qr_public_tailor_scan on product not-found', async () => {
  const calls: unknown[] = [];
  const service = createQrPublicScanService(async (name, args) => {
    calls.push([name, args]);
    if (name === 'qr_public_scan') return { data: null, error: { message: 'QR_PRODUCT_NOT_FOUND' } };
    return { data: tailor, error: null };
  });
  assert.deepEqual(await service.resolvePublicScanAny(token.toUpperCase()), tailor);
  assert.deepEqual(calls, [
    ['qr_public_scan', { p_token: token }],
    ['qr_public_tailor_scan', { p_token: token }],
  ]);
});

test('resolvePublicScanAny maps tailor-not-found back to QR_PRODUCT_NOT_FOUND', async () => {
  const service = createQrPublicScanService(async (name) => ({
    data: null,
    error: { message: name === 'qr_public_scan' ? 'QR_PRODUCT_NOT_FOUND' : 'QR_TAILOR_NOT_FOUND' },
  }));
  await assert.rejects(service.resolvePublicScanAny(token), /^Error: QR_PRODUCT_NOT_FOUND$/);
});

test('resolvePublicScanAny propagates disabled and invalid-input without probing tailor', async () => {
  for (const code of ['QR_PUBLIC_SCAN_DISABLED', 'QR_SCAN_INVALID_INPUT']) {
    const calls: unknown[] = [];
    const service = createQrPublicScanService(async (name, args) => {
      calls.push([name, args]);
      return { data: null, error: { message: code } };
    });
    await assert.rejects(service.resolvePublicScanAny(token), new RegExp(code));
    assert.deepEqual(calls, [['qr_public_scan', { p_token: token }]]);
  }
});

test('resolvePublicScanAny rejects malformed tailor payloads as QR_SCAN_INVALID_RESPONSE', async () => {
  for (const patch of [
    { kind: 'product' }, { tailorId: 0 }, { tailorId: '1' }, { name: '' },
    { avatarKey: 'merah' }, { joinDate: '06/10/2025' },
  ]) {
    const service = createQrPublicScanService(async (name) => (name === 'qr_public_scan'
      ? { data: null, error: { message: 'QR_PRODUCT_NOT_FOUND' } }
      : { data: { ...tailor, ...patch }, error: null }));
    await assert.rejects(service.resolvePublicScanAny(token), /QR_SCAN_INVALID_RESPONSE/);
  }
  // Unknown extra keys are stripped rather than rejected (loose object).
  const loose = createQrPublicScanService(async (name) => (name === 'qr_public_scan'
    ? { data: null, error: { message: 'QR_PRODUCT_NOT_FOUND' } }
    : { data: { ...tailor, unexpectedField: true }, error: null }));
  assert.deepEqual(await loose.resolvePublicScanAny(token), tailor);
});

test('resolvePublicScan stays product-only (no tailor probing)', async () => {
  const calls: unknown[] = [];
  const service = createQrPublicScanService(async (name, args) => {
    calls.push([name, args]);
    return { data: null, error: { message: 'QR_PRODUCT_NOT_FOUND' } };
  });
  await assert.rejects(service.resolvePublicScan(token), /QR_PRODUCT_NOT_FOUND/);
  assert.deepEqual(calls, [['qr_public_scan', { p_token: token }]]);
});

test('parseQrLabelPayload accepts bare /scan/{uuid} URLs from any origin as product', () => {
  for (const origin of ['http://192.168.1.10:5173', 'http://100.109.148.58:5173', 'https://labels.example.com', 'http://localhost:5173']) {
    assert.deepEqual(parseQrLabelPayload(`${origin}/scan/${token}`), { kind: 'product', token }, origin);
    assert.deepEqual(parseQrLabelPayload(`${origin}/scan/${token.toUpperCase()}`), { kind: 'product', token }, origin);
  }
  // Exact full match only: suffixes, queries, fragments and wrong paths fail.
  for (const bad of [
    `http://host:5173/scan/${token}/`, `http://host:5173/scan/${token}?x=1`,
    `http://host:5173/scan/${token}#frag`, `http://host:5173/scan/${token}/extra`,
    `http://host:5173/SCAN/${token}`, `http://host:5173/scan/not-a-uuid`,
    `ftp://host/scan/${token}`, `http://host/scan/${token.replace(/-/g, '')}`,
  ]) {
    assert.equal(parseQrLabelPayload(bad), null, bad);
  }
  // Existing internal + customer branches unchanged.
  assert.deepEqual(parseQrLabelPayload(qrLabelPayload('product', token)), { kind: 'product', token });
  assert.deepEqual(parseQrLabelPayload(qrLabelPayload('tailor', token)), { kind: 'tailor', token });
  const origin = 'https://labels.example.com';
  assert.deepEqual(parseQrLabelPayload(`${origin}/qr-customer#p=${token}`, origin), { kind: 'product', token });
  assert.deepEqual(parseQrLabelPayload(`${origin}/qr-customer#t=${token}`, origin), { kind: 'tailor', token });
});

test('in-app scanner accepts /scan URLs without a configured origin', () => {
  assert.equal(scanTokenFromPayload(`http://192.168.1.10:5173/scan/${token}`), token);
  assert.equal(scanTokenFromPayload(`  http://100.109.148.58:5173/scan/${token.toUpperCase()}\n`), token);
  assert.throws(() => scanTokenFromPayload(`http://host/scan/${token}/extra`), /QR_SCAN_UNREADABLE/);
});

test('printed label encodes the runtime-origin /scan URL as a scannable QR', () => {
  const origin = 'http://192.168.1.10:5173';
  assert.equal(publicScanUrl(origin, token), `${origin}/scan/${token}`);
  assert.equal(publicScanUrl(origin, token.toUpperCase()), `${origin}/scan/${token}`);
  assert.throws(() => publicScanUrl(origin, 'PNJ-23'), /QR_INVALID_INPUT/);

  const encoding = printedLabelEncoding('product', token, origin);
  assert.equal(encoding.graphic, 'qr');
  if (encoding.graphic !== 'qr') assert.fail('expected qr graphic');
  const { url, matrix } = encoding;
  assert.equal(url, `${origin}/scan/${token}`);

  // Decode the matrix we would print back to the URL (same trick as qrLabelService tests).
  const qr = qrcode(0, 'M');
  qr.addData(url, 'Byte');
  qr.make();
  assert.equal(matrix.moduleCount, qr.getModuleCount());
  assert.equal(matrix.extent, qr.getModuleCount() + 8);
  const scale = 6;
  const width = matrix.extent * scale;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  // Rebuild dark modules from the SVG path commands (M{x} {y}h{w}v1h-{w}z, quiet zone 4).
  for (const m of matrix.path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const [, xs, ys, ws] = m;
    const x0 = Number(xs), y0 = Number(ys), w = Number(ws);
    for (let row = 0; row < scale; row++) for (let col = 0; col < w * scale; col++) {
      const offset = ((y0 * scale + row) * width + x0 * scale + col) * 4;
      pixels.fill(0, offset, offset + 3);
    }
  }
  assert.equal(jsQR(pixels, width, width)?.data, url);

  // Without a runtime origin the label falls back to the internal payload.
  const fallback = printedLabelEncoding('tailor', token, null);
  assert.deepEqual(fallback, {
    graphic: 'barcode',
    internalPayload: qrLabelPayload('tailor', token),
  });
  // Tailor labels also print a /scan/ URL; qr_public_tailor_scan resolves
  // those tokens on the public page (see resolvePublicScanAny tests below).
  const tailorEncoding = printedLabelEncoding('tailor', token, origin);
  assert.equal(tailorEncoding.graphic, 'qr');
  if (tailorEncoding.graphic === 'qr') assert.equal(tailorEncoding.url, `${origin}/scan/${token}`);
});

test('encodeQrMatrix builds a run-length SVG path with a 4-module quiet zone', () => {
  const matrix = encodeQrMatrix(`http://localhost:5173/scan/${token}`);
  assert.equal(matrix.extent, matrix.moduleCount + 8);
  assert.match(matrix.path, /^M\d+ \d+h\d+v1h-\d+z(M|$)/);
  // Every dark module run starts at >= 4 and ends <= extent-4.
  for (const m of matrix.path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const x = Number(m[1]), y = Number(m[2]), w = Number(m[3]);
    assert.ok(x >= 4 && y >= 4 && x + w <= matrix.extent - 4 && y < matrix.extent - 4);
  }
});

test('route wiring: main/App special-case /scan/, page is read-only, no login wall', () => {
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
  assert.match(main, /PublicScanRoute && publicScanTokenFromPath\(window\.location\.pathname\) !== null/);
  assert.match(main, /window\.location\.pathname === QR_CUSTOMER_PATH/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /PublicScanRoute && publicScanTokenFromPath\(pathname\) !== null/);
  assert.match(app, /pathname\.startsWith\('\/terima\/'\)/);
  const page = readFileSync(new URL('../src/pages/PublicScanPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /Memeriksa label/);
  assert.match(page, /Label tidak ditemukan/);
  assert.match(page, /Scan publik sedang tidak aktif/);
  assert.doesNotMatch(page, /Label produksi Konveksi|Pencatatan produksi dilakukan di aplikasi/);
  assert.match(page, /<PublicAvatar name=\{tailor.name\}/);
  assert.match(page, /<PublicAvatar name=\{product.tailorName/);
  assert.doesNotMatch(page, /AbortSignal\.(any|timeout)/);
  assert.match(page, /muted playsInline preload="auto"/);
  assert.doesNotMatch(page, /autoPlay|Video proses|<footer|<img|LIVOU|Gena Pants/);
  assert.match(page, /product.avatarKey/);
  assert.match(page, /<details[\s\S]+<summary>Detail kode/);
  assert.match(page, /<h3>\{title\}<\/h3>[\s\S]+<video/);
  assert.match(page, /#t=0\.001/);
  assert.match(page, /qrPublicScan\.(resolvePublicScanAny|resolvePublicScanDetail)/);
  // Customer-page composition + order: brand header -> tailor -> product -> both videos.
  assert.match(page, /product.brand/);
  assert.match(page, /Dijahit oleh/);
  assert.match(page, /Penjahit belum tercatat\./);
  assert.match(page, /Kode Konveksi/);
  assert.match(page, /Kode Client/);
  assert.match(page, /Nomor label/);
  assert.match(page, /Video Produk/);
  assert.match(page, /Video Finishing/);
  const orderOf = (needle: string) => page.indexOf(needle);
  assert.ok(orderOf('product.brand') > -1);
  assert.ok(orderOf('Dijahit oleh') > orderOf('product.brand'), 'tailor identity after header');
  assert.ok(orderOf('product.serialNo') > orderOf('Dijahit oleh'), 'product identity after tailor identity');
  // Video titles live in the map at the top; the RENDER order is videoStages
  // (sewing -> finishing) mapped after the product identity block.
  assert.ok(orderOf('videoStages.map') > orderOf('product.serialNo'), 'videos rendered after product identity');
  assert.match(page, /videoTitles: Record<CustomerProofStage, string> = \{ sewing: 'Video Produk', finishing: 'Video Finishing' \}/);
  assert.match(page, /videoStages: CustomerProofStage\[\] = \['sewing', 'finishing'\]/);
  // The /scan render target is the customer page, never the production dashboard.
  assert.doesNotMatch(page, /ProductionMonitoring/);
  assert.match(main, /PublicScanPage|PublicScanRoute/);
  assert.doesNotMatch(main, /ProductionMonitoring/);
  assert.match(page, /Kode penjahit/);
  assert.match(page, /tailorLabelDisplayName/);
  assert.doesNotMatch(page, /useAuth|AuthGate/);
  // Worker video playback is attempted via the shared qrCustomer service (the
  // same VITE_R2_SIGN_ENDPOINT wiring as QrCustomerPage); a null result shows
  // the honest "Video belum dapat diputar." state instead of fake playback.
  assert.match(page, /createQrCustomerService/);
  assert.match(page, /VITE_R2_SIGN_ENDPOINT/);
  assert.doesNotMatch(page, /not resolvable|accepted.*limitation/i);
  const route = readFileSync(new URL('../src/pages/publicScanRoute.ts', import.meta.url), 'utf8');
  // The gate is ALWAYS on (no build flag): the SQL switch qr_public_scan_ready
  // is the real control (RPC raises QR_PUBLIC_SCAN_DISABLED, page says so).
  // A literal env read behind a cast never inlines in production bundles —
  // the served bundle shipped `PublicScanRoute === null`, so every /scan hit
  // fell through to the authenticated dashboard (login wall / ProductionMonitoring).
  assert.match(route, /export const isPublicScanAvailable = \(\) => true/);
  assert.match(route, /qr_public_scan_ready/);
  assert.doesNotMatch(route, /import\.meta\.env as/);
  assert.doesNotMatch(route, /VITE_QR_PUBLIC_SCAN_READY/);
});