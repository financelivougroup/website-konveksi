import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { createQrCustomerService } from '../../src/services/qrCustomer.ts';

const app = 'https://customer.example';
const productToken = '11111111-1111-4111-8111-111111111111';
const tailorToken = '22222222-2222-4222-8222-222222222222';
const reservationId = '33333333-3333-4333-8333-333333333333';
const actorId = '44444444-4444-4444-8444-444444444444';
const objectKey = `qr-evidence-video/v1/${reservationId}.mp4`;
const bytes = new Uint8Array(await readFile(new URL('./fixtures/clip.mp4', import.meta.url)));
const expiresAt = '2099-01-02T00:00:00+00:00';
const payload = { productToken, stage: 'sewing' };
const code = (await build({ entryPoints: [new URL('../src/index.ts', import.meta.url).pathname], bundle: true, format: 'esm', write: false })).outputFiles[0].text;

async function usingRuntime(run, enabled = true) {
  const pending = [];
  const unexpected = [];
  const mf = new Miniflare({ workers: [{
    dev: { outboundService: { type: 'fetcher', handler: async request => {
      if (request.url === 'https://db.example/auth/v1/user' && request.method === 'GET'
        && request.headers.get('authorization') === 'Bearer fixture-session') return Response.json({ id: tailorToken });
      const index = pending.findIndex(x => x.url === request.url && request.method === 'POST');
      if (index === -1) { unexpected.push(request.url); return new Response(null, { status: 500 }); }
      const [call] = pending.splice(index, 1);
      assert.equal(request.headers.get('authorization'), 'Bearer fixture-server-key');
      assert.equal(request.headers.get('apikey'), 'fixture-server-key');
      assert.deepEqual(await request.json(), call.body);
      return call.response instanceof Response ? call.response : Response.json(call.response);
    } } },
    config: {
      name: 'qr-customer-test', compatibilityDate: '2025-01-01',
      manifest: { mainModule: 'index.js', modules: { 'index.js': { type: 'esm', contents: code } } },
      env: {
        QR_EVIDENCE_VIDEO_ENABLED: { type: 'json', value: String(enabled) },
        QR_CUSTOMER_ENABLED: { type: 'json', value: String(enabled) },
        ALLOWED_ORIGINS: { type: 'json', value: app },
        SUPABASE_SERVICE_ROLE_KEY: { type: 'json', value: 'fixture-server-key' },
        SUPABASE_URL: { type: 'json', value: 'https://db.example' },
        QR_EVIDENCE_VIDEO_BUCKET: { type: 'r2', name: 'qr-customer-test-bucket' },
        QR_CUSTOMER_RATE_LIMIT: { type: 'rate-limit', namespace: '1111', simple: { limit: 20, period: 60 } },
      },
    },
  }] });
  try {
    const rpc = (name, body, response) => pending.push({ url: `https://db.example/rest/v1/rpc/${name}`, body, response });
    const post = (route, body, headers = {}) => mf.dispatchFetch(`https://worker.example/qr-customer/${route}`, {
      method: 'POST', headers: { Origin: app, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1', ...headers }, body: JSON.stringify(body),
    });
    const bucket = await mf.getR2Bucket('QR_EVIDENCE_VIDEO_BUCKET', 'qr-customer-test');
    await run({ mf, rpc, post, bucket });
    assert.deepEqual(pending, []);
    assert.deepEqual(unexpected, []);
  } finally { await mf.dispose(); }
}

async function store(bucket, metadata = { actorId, reservationId }, id = reservationId) {
  const objectKey = `qr-evidence-video/v1/${id}.mp4`;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const object = await bucket.put(objectKey, bytes, {
    sha256: digest, httpMetadata: { contentType: 'video/mp4', cacheControl: 'private, no-store' }, customMetadata: metadata,
  });
  return { actorId, reservationId: id, objectKey, contentType: 'video/mp4', sizeBytes: bytes.length, state: 'attested',
    etag: object.etag, sha256: Buffer.from(digest).toString('hex'), expiresAt };
}

test('internal evidence uses verified session, projection RPC and exact attested R2 object', () => usingRuntime(async ({ mf, rpc, bucket }) => {
  const url = `https://worker.example/qr-evidence/video/${reservationId}`;
  const get = (headers = {}) => mf.dispatchFetch(url, { headers: { Origin: app, Authorization: 'Bearer fixture-session', ...headers } });
  const authorize = response => rpc('qr_history_video_private', { p_viewer_id: tailorToken, p_reservation_id: reservationId }, response);
  assert.equal((await get({ Authorization: '' })).status, 401);
  assert.equal((await get({ Origin: 'https://other.example' })).status, 404);
  assert.equal((await get({ Range: 'bytes=0-1' })).status, 404);
  const stored = await store(bucket);
  for (const response of [null, { ...stored, state: 'pending' }, { ...stored, expiresAt: '2000-01-01' },
    { ...stored, actorId: productToken }, { ...stored, sha256: '0'.repeat(64) },
    { ...stored, reservationId: productToken, objectKey: `qr-evidence-video/v1/${productToken}.mp4` }]) {
    authorize(response);
    assert.equal((await get()).status, 404);
  }
  authorize(stored);
  const res = await get();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.equal(res.headers.get('access-control-allow-origin'), app);
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes);
  await bucket.delete(objectKey);
  authorize(stored);
  assert.equal((await get()).status, 404);
}));

const videoArgs = { p_product_token: productToken, p_stage: 'sewing' };
const lookupArgs = { p_product_token: productToken, p_tailor_token: tailorToken };
const projection = { kind: 'product', product: 'Fixture shirt', color: null, size: 'M', tailor: null, proofs: [
  { stage: 'sewing', state: 'published', expiresAt, playback: 'unavailable' },
  { stage: 'finishing', state: 'published', expiresAt, playback: 'unavailable' },
] };

function privateResponse(res) {
  assert.match(res.headers.get('cache-control'), /no-store/);
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('etag'), null);
  assert.equal(res.headers.get('location'), null);
}

test('customer routes default off without contacting the database', () => usingRuntime(async ({ post }) => {
  const res = await post('video', payload);
  assert.equal(res.status, 404);
  privateResponse(res);
}, false));

test('legacy product-only scan plays both published stages without login and stops on revocation', () => usingRuntime(async ({ mf, rpc, bucket }) => {
  const finishingId = crypto.randomUUID();
  const media = {
    sewing: await store(bucket),
    finishing: await store(bucket, { actorId, reservationId: finishingId }, finishingId),
  };
  const client = createQrCustomerService('https://worker.example', (url, init) => {
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
    const headers = new Headers(init.headers);
    assert.equal(headers.has('authorization'), false);
    headers.set('Origin', app);
    return mf.dispatchFetch(url, { ...init, headers });
  });
  const { signal } = new AbortController();
  const args = { p_product_token: productToken, p_tailor_token: null };
  rpc('qr_customer_lookup_private', args, null);
  assert.equal(await client.lookup({ productToken }, signal), null);
  rpc('qr_customer_lookup_private', args, { projection, media });
  const result = await client.lookup({ productToken }, signal);
  assert.deepEqual(result, { ...projection, proofs: projection.proofs.map(proof => ({ ...proof, playback: 'available' })) });
  for (const { stage } of result.proofs) {
    const video = { p_product_token: productToken, p_stage: stage };
    rpc('qr_customer_video_private', video, media[stage]);
    const clip = await client.video(productToken, stage, signal);
    assert.equal(clip?.type, 'video/mp4');
    assert.equal(clip.size, bytes.length);
    rpc('qr_customer_video_private', video, null);
    assert.equal(await client.video(productToken, stage, signal), null);
  }
}));

test('lookup maps live private metadata to playback and returns only approved projection', () => usingRuntime(async ({ rpc, post, bucket }) => {
  const stored = await store(bucket);
  rpc('qr_customer_lookup_private', lookupArgs, { projection: { ...projection, objectKey, actorId }, media: { sewing: stored, finishing: null } });
  const res = await post('lookup', { productToken, tailorToken });
  assert.equal(res.status, 200, res.status !== 200 ? await res.text() : undefined);
  privateResponse(res);
  assert.equal(res.headers.get('access-control-allow-origin'), app);
  assert.deepEqual(await res.json(), { ...projection, proofs: [ { ...projection.proofs[0], playback: 'available' }, projection.proofs[1] ] });
  await bucket.delete(objectKey);
  rpc('qr_customer_lookup_private', lookupArgs, { projection, media: { sewing: stored, finishing: null } });
  const missing = await post('lookup', { productToken, tailorToken });
  assert.equal(missing.status, 200);
  assert.deepEqual(await missing.json(), projection);
  rpc('qr_customer_lookup_private', lookupArgs, null);
  const heldOrWrongPair = await post('lookup', { productToken, tailorToken });
  assert.equal(heldOrWrongPair.status, 404);
  privateResponse(heldOrWrongPair);
  assert.deepEqual(await heldOrWrongPair.json(), { error: 'QR_CUSTOMER_UNAVAILABLE' });
}));

test('video returns only bounded full bytes and reauthorizes repeated requests', () => usingRuntime(async ({ rpc, post, bucket }) => {
  const stored = await store(bucket);
  rpc('qr_customer_video_private', videoArgs, stored);
  let res = await post('video', payload, { Range: 'bytes=0-0' });
  privateResponse(res);
  assert.equal(res.status, 200, res.status !== 200 ? await res.text() : undefined);
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  assert.equal(res.headers.get('content-length'), String(bytes.length));
  assert.equal(res.headers.get('accept-ranges'), 'none');
  assert.equal(res.headers.get('content-range'), null);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes);
  rpc('qr_customer_video_private', videoArgs, null);
  res = await post('video', payload);
  assert.equal(res.status, 404);
  const withheld = await res.json();
  rpc('qr_customer_video_private', videoArgs, { ...stored, expiresAt: '2000-01-01T00:00:00Z' });
  res = await post('video', payload);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), withheld);
  await store(bucket, { reservationId, actorId: tailorToken });
  rpc('qr_customer_video_private', videoArgs, stored);
  res = await post('video', payload);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), withheld);
  await bucket.delete(objectKey);
  rpc('qr_customer_video_private', videoArgs, stored);
  res = await post('video', payload);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), withheld);
  rpc('qr_customer_video_private', videoArgs, new Response(null, { status: 307, headers: { Location: 'https://untrusted.example' } }));
  res = await post('video', payload);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), withheld);
}));

test('browser origin, method, input and rate limits fail before the database', () => usingRuntime(async ({ mf, post, rpc }) => {
  let res = await post('video', payload, { Origin: 'https://unrelated.example' });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  res = await mf.dispatchFetch('https://worker.example/qr-customer/lookup', { method: 'OPTIONS', headers: { Origin: app, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  assert.equal(res.status, 204);
  privateResponse(res);
  assert.equal(res.headers.get('access-control-allow-origin'), app);
  res = await mf.dispatchFetch('https://worker.example/qr-customer/lookup?token=example');
  assert.equal(res.status, 404);
  privateResponse(res);
  assert.equal((await post('lookup', { productToken: `${productToken}\n` })).status, 400);
  assert.equal((await post('lookup', { productToken, filler: 'x'.repeat(512) })).status, 400);
  const throttled = await Promise.all(Array.from({ length: 40 }, () => post('video', { ...payload, extra: 'no' })));
  const statuses = throttled.map(res => res.status);
  assert.ok(statuses.includes(400));
  assert.ok(statuses.includes(429));
  rpc('qr_customer_lookup_private', { p_product_token: null, p_tailor_token: tailorToken }, { projection: { kind: 'tailor', requiresProductQr: true, tailor: null }, media: {} });
  res = await post('lookup', { tailorToken }, { 'CF-Connecting-IP': '192.0.2.2' });
  assert.equal(res.status, 200, res.status !== 200 ? await res.text() : undefined);
  assert.deepEqual(await res.json(), { kind: 'tailor', requiresProductQr: true, tailor: null });
}));
