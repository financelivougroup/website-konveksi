import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as r2 from '../src/lib/r2.ts';

const reservationId = '11111111-1111-4111-8111-111111111111';
const actorId = '22222222-2222-4222-8222-222222222222';
const endpoint = `https://worker.test/qr-evidence/video/${reservationId}`;

function harness() {
  const modules = new Map<string, Record<string, unknown>>();
  function load(name: string): Record<string, unknown> {
    if (modules.has(name)) return modules.get(name)!;
    const exports = {};
    modules.set(name, exports);
    vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../worker/src/${name}.ts`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, {
      exports, URL, Headers, Response, crypto, Uint8Array, DataView, console,
      fetch: (...args: Parameters<typeof fetch>) => h.rpc(...args),
      require(dep: string) {
        if (dep === '../../src/lib/r2') return r2;
        if (dep === './auth') return {
          requireUser: async (request: Request) => {
            if (request.headers.get('authorization') !== 'Bearer operator-session') {
              const ErrorType = load('errors').HttpError as new (s: number, c: string, m: string) => Error;
              throw new ErrorType(401, 'INVALID_TOKEN', 'Invalid token');
            }
            return { userId: actorId };
          },
        };
        if (dep === './sign') return {
          getObject: async () => { h.legacyReads++; return null; },
          putObject: async () => { throw new Error('Unexpected legacy put'); },
          deleteObject: async () => { throw new Error('Unexpected legacy delete'); },
        };
        return load(dep.slice(2));
      },
    });
    return exports;
  }
  const h = {
    env: {
      SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'test-server-only', ALLOWED_ORIGINS: 'https://app.test',
      QR_EVIDENCE_VIDEO_BUCKET: undefined as object | undefined,
      QR_EVIDENCE_VIDEO_ENABLED: 'false',
    },
    rpc: async (...args: Parameters<typeof fetch>): Promise<Response> => { throw new Error(`Unexpected RPC ${args[0]}`); },
    legacyReads: 0,
    signedHeaders: { authorization: 'Bearer operator-session', origin: 'https://app.test', 'content-type': 'video/mp4' },
    call(request: Request) {
      const worker = load('index').default as { fetch(request: Request, env: object): Promise<Response> };
      return worker.fetch(request, h.env);
    },
  };
  return h;
}

test('missing QR private configuration fails closed after authentication; public and legacy media stay isolated', async () => {
  const h = harness();
  const disabled = await h.call(new Request(endpoint, { method: 'POST', headers: h.signedHeaders }));
  assert.equal(disabled.status, 503);
  assert.equal(disabled.headers.get('cache-control'), 'no-store');
  assert.equal((await h.call(new Request(endpoint, { method: 'POST' }))).status, 401);
  assert.equal((await h.call(new Request(endpoint))).status, 404);
  for (const path of [
    `/media/qr-evidence-video/v1/${reservationId}.mp4`,
    `/media/%71r-evidence-video/v1/${reservationId}.mp4`,
  ]) assert.equal((await h.call(new Request(`https://worker.test${path}`))).status, 404);
  assert.equal(h.legacyReads, 0);
  await h.call(new Request('https://worker.test/media/product-photos/some/path.jpg'));
  assert.equal(h.legacyReads, 1);
});

function fixture(ext: 'mp4' | 'webm') {
  return new Uint8Array(readFileSync(new URL(`../worker/tests/fixtures/clip.${ext}`, import.meta.url)));
}

function configured(ext: 'mp4' | 'webm' = 'mp4') {
  const h = harness();
  const bytes = fixture(ext);
  const pending = { reservationId, actorId, objectKey: `qr-evidence-video/v1/${reservationId}.${ext}`, contentType: `video/${ext}`, sizeBytes: bytes.length, state: 'pending', etag: null, sha256: null };
  type PutOptions = { onlyIf: Headers; httpMetadata: { contentType: string }; customMetadata: { actorId: string; reservationId: string }; sha256: ArrayBuffer };
  type Stored = { key: string; size: number; httpMetadata: PutOptions['httpMetadata']; customMetadata: PutOptions['customMetadata']; checksums: { sha256: ArrayBuffer }; etag: string };
  const state = { decision: pending as object | null, stored: null as Stored | null, authorizeStatus: 200, attestStatus: 200, attestOverride: {} as object, storageFail: false };
  const events: string[] = [];
  h.env.QR_EVIDENCE_VIDEO_ENABLED = 'true';
  h.env.QR_EVIDENCE_VIDEO_BUCKET = {
    async put(key: string, value: Uint8Array, options: PutOptions) {
      events.push('put');
      assert.equal(key, pending.objectKey);
      assert.equal(options.onlyIf.get('if-none-match'), '*');
      assert.equal(options.httpMetadata.contentType, pending.contentType);
      assert.equal(options.customMetadata.reservationId, reservationId);
      assert.equal(options.customMetadata.actorId, actorId);
      const checksum = await crypto.subtle.digest('SHA-256', value);
      assert.deepEqual(new Uint8Array(checksum), new Uint8Array(options.sha256));
      if (state.storageFail) throw new Error('R2 unavailable');
      if (state.stored) return null;
      state.stored = { key, size: value.length, httpMetadata: options.httpMetadata, customMetadata: options.customMetadata, checksums: { sha256: checksum }, etag: 'r2-etag' };
      return state.stored;
    },
    async head(key: string) { events.push('head'); assert.equal(key, pending.objectKey); return state.stored; },
  };
  h.rpc = async (url, init) => {
    assert.equal(init?.redirect, 'manual');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-server-only');
    assert.equal(new Headers(init?.headers).get('apikey'), 'test-server-only');
    const payload = JSON.parse(String(init?.body));
    if (url === 'https://db.test/rest/v1/rpc/qr_evidence_video_authorize_upload') {
      events.push('authorize');
      assert.deepEqual(payload, { p_actor_id: actorId, p_reservation_id: reservationId });
      return Response.json(state.decision, { status: state.authorizeStatus });
    }
    assert.equal(url, 'https://db.test/rest/v1/rpc/qr_evidence_video_attest');
    events.push('attest');
    assert.ok(state.stored);
    const sha256 = Buffer.from(state.stored.checksums.sha256).toString('hex');
    assert.deepEqual(payload, { p_actor_id: actorId, p_reservation_id: reservationId, p_object_key: pending.objectKey, p_content_type: pending.contentType, p_size_bytes: pending.sizeBytes, p_sha256: sha256, p_etag: 'r2-etag' });
    return Response.json({ ...pending, state: 'attested', etag: 'r2-etag', sha256, ...state.attestOverride }, { status: state.attestStatus });
  };
  function upload(body: Uint8Array | ReadableStream = bytes, headers: Record<string, string> = {}, url = endpoint) {
    return h.call(new Request(url, {
      method: 'POST', headers: { ...h.signedHeaders, 'content-type': pending.contentType, ...headers },
      body, duplex: 'half',
    } as RequestInit));
  }
  return { h, bytes, pending, state, events, upload };
}

for (const ext of ['mp4', 'webm'] as const) test(`real ${ext} clip is stored conditionally before exact Worker-only attestation`, async () => {
  const t = configured(ext);
  const response = await t.upload(t.bytes, { 'content-type': `${t.pending.contentType}; codecs=example`, 'x-r2-path': '../do-not-trust', 'x-r2-bucket': 'product-photos' });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { reservationId, verified: true, contentType: t.pending.contentType, sizeBytes: t.bytes.length });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://app.test');
  assert.deepEqual(t.events, ['authorize', 'put', 'attest']);
});

test('denied, undeployed or mismatched authorization cannot touch private R2', async () => {
  const t = configured();
  t.state.decision = null;
  assert.equal((await t.upload()).status, 404);
  t.state.authorizeStatus = 404;
  assert.equal((await t.upload()).status, 503);
  t.state.authorizeStatus = 200;
  for (const override of [{ actorId: reservationId }, { reservationId: actorId }, { objectKey: 'product-photos/other.mp4' }, { sizeBytes: 21 * 1024 * 1024 }, { etag: 'forged' }]) {
    t.state.decision = { ...t.pending, ...override };
    assert.equal((await t.upload()).status, 502);
  }
  assert.ok(t.events.every(event => event === 'authorize'));
  const calls = t.events.length;
  assert.equal((await t.upload(t.bytes, {}, `${endpoint}%2Fother`)).status, 404);
  assert.equal(t.events.length, calls);
  t.h.env.QR_EVIDENCE_VIDEO_BUCKET = undefined;
  assert.equal((await t.upload()).status, 503);
  assert.equal(t.events.length, calls);
});

test('streamed byte counts and parsed video structure are enforced before storage', async () => {
  const t = configured();
  assert.equal((await t.upload(t.bytes.slice(0, -1))).status, 400);
  const split = new ReadableStream({ start(c) { c.enqueue(t.bytes); c.enqueue(new Uint8Array(1)); c.close(); } });
  assert.equal((await t.upload(split, { 'content-length': String(t.bytes.length) })).status, 400);
  const max = 20 * 1024 * 1024;
  t.state.decision = { ...t.pending, sizeBytes: max };
  const tooLong = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(max)); c.enqueue(new Uint8Array(1)); c.close(); } });
  assert.equal((await t.upload(tooLong)).status, 413);
  t.state.decision = t.pending;
  const magicOnly = new Uint8Array(t.bytes.length);
  magicOnly.set(t.bytes.subarray(0, 32));
  assert.equal((await t.upload(magicOnly)).status, 415);
  assert.equal((await t.upload(t.bytes, { 'content-type': 'video/webm' })).status, 415);
  assert.equal((await t.upload(t.bytes, { 'content-encoding': 'gzip' })).status, 415);
  const broken = new ReadableStream({ start(c) { c.error(new Error('connection dropped')); } });
  assert.equal((await t.upload(broken)).status, 400);
  assert.ok(t.events.every(event => event === 'authorize'));
});

test('an ambiguous attest can recover only identical persisted content; attested keys are never recreated', async () => {
  const t = configured();
  t.state.attestStatus = 500;
  assert.equal((await t.upload()).status, 502);
  const first = t.state.stored!;
  t.state.attestStatus = 200;
  assert.equal((await t.upload()).status, 200);
  assert.equal(t.state.stored, first);
  assert.deepEqual(t.events, ['authorize', 'put', 'attest', 'authorize', 'put', 'head', 'attest']);
  const changed = t.bytes.slice();
  changed[changed.length - 1] ^= 1;
  assert.equal((await t.upload(changed)).status, 409);
  assert.deepEqual(t.events.slice(-3), ['authorize', 'put', 'head']);
  t.state.decision = { ...t.pending, state: 'attested', etag: first.etag, sha256: Buffer.from(first.checksums.sha256).toString('hex') };
  assert.equal((await t.upload()).status, 200);
  assert.deepEqual(t.events.slice(-3), ['authorize', 'head', 'attest']);
  t.state.stored = null;
  assert.equal((await t.upload()).status, 409);
  assert.deepEqual(t.events.slice(-2), ['authorize', 'head']);
});

test('R2 errors and a malformed attestation never produce a verified receipt', async () => {
  const t = configured();
  t.state.storageFail = true;
  assert.equal((await t.upload()).status, 502);
  assert.deepEqual(t.events, ['authorize', 'put']);
  t.state.storageFail = false;
  for (const bad of [{ state: 'pending', sha256: null, etag: null }, { etag: 'wrong' }, { sha256: 'a'.repeat(64) }, { sizeBytes: 1 }]) {
    t.state.attestOverride = bad;
    const response = await t.upload();
    assert.equal(response.status, 502);
    assert.equal((await response.json()).verified, undefined);
  }
});
