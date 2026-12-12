import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as r2 from '../src/lib/r2.ts';

const requestId = '11111111-1111-4111-8111-111111111111';
const objectId = '33333333-3333-4333-8333-333333333333';
const path = `${requestId}/design/${objectId}.png`;
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const verification = {
  requestId, path, actorId: 'actor', kind: 'design',
  contentType: 'image/png', sizeBytes: png.byteLength,
};
class HttpError extends Error { status: number; code: string; constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; } }
function harness(fail = '') {
  const calls: { name: string; body?: object; authorization?: string }[] = [];
  const exports = {} as { uploadSamplingRequestDesignPhoto: (r: Request, e: object, a: string) => Promise<unknown> };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../worker/src/samplingRequestMedia.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, Uint8Array, TextDecoder, URL, fetch: async (url: string, init: RequestInit) => {
      const name = url.split('/').at(-1)!;
      calls.push({ name, body: JSON.parse(init.body as string), authorization: (init.headers as Record<string, string>).Authorization });
      return new Response(JSON.stringify(name === 'sampling_request_design_photo_verify' ? verification : { requestId, kind: 'design', path, contentType: 'image/png', sizeBytes: png.byteLength }), { status: fail === name ? 403 : 200 });
    }, require(name: string) {
      if (name === '../../src/lib/r2') return r2;
      if (name === './errors') return { HttpError };
      if (name === './sign') return { putRequestMediaObject: async () => { calls.push({ name: 'put' }); if (fail === 'put') throw new Error('put failed'); return { key: 'sampling-request-media/' + path, etag: 'etag' }; } };
      throw new Error(name);
    },
  });
  return {
    calls, upload: (body: Uint8Array = png, p = path, type = 'image/png') => exports.uploadSamplingRequestDesignPhoto(new Request('https://worker/sign/upload', { method: 'POST', headers: { Authorization: 'Bearer original-user', 'content-type': type, 'x-r2-path': p, 'x-r2-content-type': type }, body }), { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'test-service' }, 'actor'),
  };
}
test('reserve uses original JWT; R2 write precedes service verify; strict receipt match', async () => {
  const h = harness();
  const receipt = await h.upload() as { verified: boolean };
  assert.equal(receipt.verified, true);
  assert.deepEqual(h.calls.map(c => c.name), ['sampling_request_design_photo_reserve', 'put', 'sampling_request_design_photo_verify']);
  assert.equal(h.calls[0].authorization, 'Bearer original-user');
  assert.equal(h.calls[2].authorization, 'Bearer test-service');
  assert.equal((h.calls[2].body as { p_etag: string }).p_etag, 'etag');
  assert.deepEqual((h.calls[0].body as { p_input: object }).p_input, { requestId, kind: 'design', path, contentType: 'image/png', sizeBytes: png.byteLength });
});
for (const fail of ['sampling_request_design_photo_reserve', 'put', 'sampling_request_design_photo_verify']) test(fail + ' failure never returns verified upload', async () => {
  const h = harness(fail);
  await assert.rejects(h.upload());
  if (fail === 'sampling_request_design_photo_reserve') assert.equal(h.calls.length, 1);
  if (fail === 'put') assert.equal(h.calls.some(c => c.name === 'sampling_request_design_photo_verify'), false);
});
test('invalid path, document kind and mismatched bytes never reserve or write', async () => {
  const h = harness();
  await assert.rejects(h.upload(png, `${requestId}/document/${objectId}.pdf`));
  await assert.rejects(h.upload(png, '../arbitrary'));
  await assert.rejects(h.upload(png, `${requestId}/design/${objectId}.pdf`));
  await assert.rejects(h.upload(new Uint8Array([1, 2, 3])));
  assert.equal(h.calls.length, 0);
});
test('streamed oversized data rejected before reserve or storage', async () => {
  const h = harness();
  await assert.rejects(h.upload(new Uint8Array(r2.MAX_SAMPLING_UPLOAD_BYTES + 1)), (e: HttpError) => e.status === 413);
  assert.equal(h.calls.length, 0);
});
test('route: sampling-request-media no longer fails closed with 503 before reserve', async () => {
  let writes = 0;
  const exports: Record<string, { fetch: (request: Request, env: object) => Promise<Response> }> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../worker/src/index.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, URL, Response, Headers, console, require(name: string) {
    if (name === '../../src/lib/r2') return r2;
    if (name === './auth') return { requireUser: async () => ({ userId: 'signed-in-user' }) };
    if (name === './env') return { allowedOrigins: () => [] };
    if (name === './errors') return { HttpError, errorBody: (e: HttpError) => ({ error: { code: e.code, message: e.message } }), json: (body: unknown, status: number) => new Response(JSON.stringify(body), { status }) };
    if (name === './cleanup') return { requireLogicalBucket: (value: string) => value };
    if (name === './sampling') return { uploadSampling: async () => { throw new Error('Unexpected Sampling upload'); } };
    if (name === './samplingRequestMedia') return { uploadSamplingRequestDesignPhoto: async () => { writes++; return { verified: true }; } };
    if (name === './qrEvidenceVideo') return { QR_VIDEO_UPLOAD_PREFIX: '/qr-evidence/video/' };
    if (name === './qrCustomer') return { QR_CUSTOMER_PREFIX: '/qr-customer' };
    if (name === './sign') return { putObject: async () => ({ key: 'x' }) };
    throw new Error(name);
  } });
  const response = await exports.default.fetch(new Request('https://worker.example/sign/upload', {
    method: 'POST', headers: { 'x-r2-bucket': 'sampling-request-media', 'x-r2-path': path, 'x-r2-content-type': 'image/png' }, body: 'x',
  }), {});
  assert.equal(response.status, 200);
  assert.equal((await response.json()).verified, true);
  assert.equal(writes, 1);
});
