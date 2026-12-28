import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  classifyQrCustomerPublishError,
  createQrCustomerPublishService,
} from '../src/services/qrCustomerPublish.ts';

const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const stationSource = read('src/components/Production/QrOperatorStation.tsx');
const pageSource = read('src/pages/QrOperatorPage.tsx');
const serviceSource = read('src/services/qrCustomerPublish.ts');
const clientSource = read('src/services/qrCustomerPublishClient.ts');

test('publish calls qr_customer_publish with exactly {p_product_token}', async () => {
  const calls: unknown[] = [];
  const service = createQrCustomerPublishService(async (name, args) => {
    calls.push([name, args]);
    return { data: true, error: null };
  });
  const result = await service.publishQrCustomerPublication(token.toUpperCase());
  assert.deepEqual(result, { status: 'published', message: 'Sudah terbit — customer dapat memutar video.' });
  assert.deepEqual(calls, [['qr_customer_publish', { p_product_token: token }]]);
});

test('publish refuses a malformed token without calling the RPC (no fabricated token path)', async () => {
  let rpcCalls = 0;
  const service = createQrCustomerPublishService(async () => { rpcCalls++; return { data: true, error: null }; });
  for (const bad of ['', '   ', 'bukan-uuid', 'aaaaaaaa-bbbb-4ccc-8ddd', `${token}/extra`, 'aaaaaaaa bbbb 4ccc 8ddd eeeeeeeeeeee']) {
    const result = await service.publishQrCustomerPublication(bad);
    assert.equal(result.status, 'error', bad);
    assert.equal(result.message, 'Token produk tidak valid.');
  }
  assert.equal(rpcCalls, 0);
});

test('error codes map to honest Indonesian states', () => {
  assert.deepEqual(classifyQrCustomerPublishError('QR_PUBLICATION_FORBIDDEN'),
    { status: 'forbidden', message: 'Hanya owner yang dapat menerbitkan halaman produk.' });
  assert.deepEqual(classifyQrCustomerPublishError('... QR_PUBLICATION_PROOF_REQUIRED ...'),
    { status: 'proof-required', message: 'Belum ada video Jahit dan Finishing terverifikasi untuk pcs ini.' });
  assert.deepEqual(classifyQrCustomerPublishError('QR_PUBLICATION_HELD'),
    { status: 'held', message: 'Penerbitan belum aktif.' });
  assert.deepEqual(classifyQrCustomerPublishError('QR_PUBLICATION_REVOKED'),
    { status: 'revoked', message: 'Halaman produk pcs ini sudah dicabut.' });
  assert.deepEqual(classifyQrCustomerPublishError('some other failure'),
    { status: 'error', message: 'Penerbitan belum terkonfirmasi. Coba lagi.' });
});

test('RPC errors surface the mapped message, never a fake success', async () => {
  const service = createQrCustomerPublishService(async () => ({ data: null, error: { message: 'QR_PUBLICATION_HELD' } }));
  assert.deepEqual(await service.publishQrCustomerPublication(token),
    { status: 'held', message: 'Penerbitan belum aktif.' });
});

test('only boolean true counts as published; anything else is unconfirmed', async () => {
  for (const data of [false, null, undefined, 'true', 1]) {
    const service = createQrCustomerPublishService(async () => ({ data, error: null }));
    const result = await service.publishQrCustomerPublication(token);
    assert.equal(result.status, 'error', String(data));
    assert.equal(result.message, 'Penerbitan belum terkonfirmasi. Coba lagi.');
  }
});

test('a throwing RPC transport is unconfirmed, never published', async () => {
  const service = createQrCustomerPublishService(async () => { throw new Error('network'); });
  assert.deepEqual(await service.publishQrCustomerPublication(token),
    { status: 'error', message: 'Penerbitan belum terkonfirmasi. Coba lagi.' });
});

test('the operator station neither offers nor requests customer publication', () => {
  for (const source of [pageSource, stationSource]) {
    assert.doesNotMatch(source, /canPublish|publishCustomer|qrCustomerPublish|publishQrCustomer|qr_customer_publish/i);
    assert.doesNotMatch(source, /Terbitkan|Konfirmasi penerbitan|Menerbitkan halaman produk|Sudah terbit/);
  }
});

test('owners can still publish pending pieces from Finishing history', () => {
  const history = read('src/components/Production/QrHistoryVideo.tsx');
  assert.match(history, /finishing && profile\.role === 'owner' && <CustomerPublication/);
  assert.match(history, /piece\.status === 'pending'/);
  assert.match(history, /Terbitkan untuk customer/);
  assert.match(history, /Konfirmasi penerbitan/);
  assert.match(history, /Terbitkan ke customer/);
  assert.match(history, /publishQrCustomerPublication\(piece\.productToken\)/);
  assert.match(history, /Menerbitkan halaman produk…/);
  assert.match(history, /Sudah terbit/);
  assert.match(history, /result\.message/);
  assert.match(serviceSource, /Belum ada video Jahit dan Finishing terverifikasi untuk pcs ini\./);
});

test('service and client contain no hardcoded token and keep the RPC contract literal', () => {
  assert.match(serviceSource, /'qr_customer_publish'/);
  assert.match(serviceSource, /p_product_token/);
  assert.doesNotMatch(serviceSource, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  assert.match(clientSource, /supabase\.rpc\(name, args\)/);
  assert.match(clientSource, /publishQrCustomerPublication/);
});

test('the public scan page and prototype stay untouched by publish wiring', () => {
  const publicScan = read('src/pages/PublicScanPage.tsx');
  assert.doesNotMatch(publicScan, /qr_customer_publish|Terbitkan halaman produk|publishQrCustomer/);
  const prototype = read('src/pages/QrPrototypeMobile.tsx');
  assert.match(prototype, /publishQrPrototype/);
  assert.doesNotMatch(prototype, /qr_customer_publish|publishQrCustomerPublication/);
});
