import assert from 'node:assert/strict';
import test from 'node:test';
import { createQrCustomerService, readQrCustomerFragment } from '../src/services/qrCustomer.ts';

const productToken = '11111111-1111-4111-8111-111111111111';
const tailorToken = '22222222-2222-4222-8222-222222222222';
const proof = (stage: string) => ({ stage, state: 'published', expiresAt: '2050-01-01T00:00:00+00:00', playback: 'available' });
const product = { kind: 'product', product: 'TEST Garment', color: null, size: 'M', tailor: { alias: 'Jahit Rapi', avatarKey: 'biru' }, proofs: [proof('finishing'), proof('sewing')] };
const worker = 'https://worker.invalid';

function fixture(response: () => Response, origin = worker) {
  const calls: { url: string; options: RequestInit }[] = [];
  const service = createQrCustomerService(origin, async (url, options) => {
    calls.push({ url: String(url), options: options ?? {} });
    return response();
  });
  return { calls, service };
}

test('accepts only one opaque UUID in the customer QR fragment', () => {
  assert.deepEqual(readQrCustomerFragment(`#p=${productToken}`), { productToken });
  assert.deepEqual(readQrCustomerFragment(`#t=${tailorToken}`), { tailorToken });
  for (const hash of ['', `?p=${productToken}`, '#p=G0005-005', `#p=${productToken}&t=${tailorToken}`, `#t=${tailorToken}&t=${tailorToken}`, `#unknown=${productToken}`, `#p=${productToken}%20`, `#p=${productToken}\n`]) {
    assert.equal(readQrCustomerFragment(hash), null);
  }
});

test('posts anonymous JSON to the exact Worker URLs with credentials, referrers, redirects and caching disabled', async () => {
  const { calls, service } = fixture(() => Response.json(product), `${worker}/`);
  const result = await service.lookup({ productToken }, new AbortController().signal);
  assert.equal(result?.kind, 'product');
  assert.deepEqual(calls.map(({ url, options }) => [url, options.method, options.credentials, options.referrerPolicy, options.redirect, options.cache, options.headers, JSON.parse(String(options.body))]), [
    [`${worker}/qr-customer/lookup`, 'POST', 'omit', 'no-referrer', 'error', 'no-store', { 'Content-Type': 'application/json' }, { productToken }],
  ]);
  for (const origin of ['', 'http://worker.invalid', 'https://worker.invalid/rpc', 'https://worker.invalid/?key=secret', 'https://name@worker.invalid']) {
    const blocked = fixture(() => Response.json(product), origin);
    assert.equal(await blocked.service.lookup({ productToken }, new AbortController().signal), null);
    assert.deepEqual(blocked.calls, []);
  }
});

test('returns only public fields; tailor QR cannot select or receive a product', async () => {
  const result = await fixture(() => Response.json({ ...product, serial: 'INTERNAL', tailor: { ...product.tailor, registerName: 'INTERNAL' } })).service.lookup({ productToken }, new AbortController().signal);
  assert.deepEqual(result, { ...product, proofs: [proof('sewing'), proof('finishing')] });
  const tailor = { kind: 'tailor', requiresProductQr: true, tailor: { alias: null, avatarKey: 'hijau' } };
  const valid = fixture(() => Response.json({ ...tailor, items: [product] }));
  assert.deepEqual(await valid.service.lookup({ tailorToken }, new AbortController().signal), tailor);
  assert.deepEqual(JSON.parse(String(valid.calls[0].options.body)), { tailorToken });
  assert.equal(await fixture(() => Response.json(product)).service.lookup({ tailorToken }, new AbortController().signal), null);
});

test('both proofs are validated on the wire; only playable Finishing is included alongside Sewing', async () => {
  const signal = new AbortController().signal;
  const unavailable = { ...proof('finishing'), playback: 'unavailable' };
  for (const sewing of [proof('sewing'), { ...proof('sewing'), playback: 'unavailable', state: 'expired' }]) {
    const { service } = fixture(() => Response.json({ ...product, proofs: [unavailable, sewing] }));
    assert.deepEqual(await service.lookup({ productToken }, signal), { ...product, proofs: [sewing] });
  }
  for (const proofs of [[proof('sewing')], [proof('sewing'), { ...unavailable, expiresAt: 'not a date' }]]) {
    const { service } = fixture(() => Response.json({ ...product, proofs }));
    assert.equal(await service.lookup({ productToken }, signal), null);
  }
});

test('network failures, non-public and malformed responses collapse to unavailable', async () => {
  const signal = new AbortController().signal;
  for (const response of [() => Response.json(null), () => new Response('private detail', { status: 403 }),
    () => new Response('not JSON'), () => Response.json({ ...product, proofs: [proof('sewing'), proof('sewing')] }),
    () => Response.json({ ...product, proofs: [{ ...proof('sewing'), expiresAt: 'never' }, proof('finishing')] }),
    () => { throw new TypeError('internal network failure'); },
  ]) assert.equal(await fixture(response).service.lookup({ productToken }, signal), null);
});

test('video is posted with only product token and stage; only supported nonempty video bytes pass', async () => {
  const signal = new AbortController().signal;
  const { calls, service } = fixture(() => new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'video/webm' } }));
  const video = await service.video(productToken, 'finishing', signal);
  assert.equal(video?.type, 'video/webm');
  assert.equal(video?.size, 3);
  assert.deepEqual(calls.map(({ url, options }) => [url, options.method, JSON.parse(String(options.body))]), [[`${worker}/qr-customer/video`, 'POST', { productToken, stage: 'finishing' }]]);
  assert.equal(await service.video('G0005-005', 'sewing', signal), null);
  // A caller bypassing the public TypeScript union still cannot request an unsupported stage.
  assert.equal(await Reflect.apply(service.video, service, [productToken, 'cutting', signal]), null);
  assert.equal(calls.length, 1);
  for (const response of [() => Response.json({ url: 'https://private.invalid' }), () => new Response('', { headers: { 'Content-Type': 'video/mp4' } }),
    () => new Response('abc', { headers: { 'Content-Type': 'video/mp4' }, status: 206 }), () => new Response('unavailable', { status: 404 }),
  ]) assert.equal(await fixture(response).service.video(productToken, 'sewing', signal), null);
});
