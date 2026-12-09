import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as r2 from '../src/lib/r2.ts';

// Route fixture: JWT verification is stubbed, so this is not live auth/R2 evidence.
for (const [bucket, code] of [
  ['sampling-request-media', 'SAMPLING_REQUEST_UPLOAD_NOT_CONFIGURED'],
]) test(`authenticated ${bucket} upload fails closed before reading body or writing R2`, async () => {
  let writes = 0;
  class HttpError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
  }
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
    if (name === './qrEvidenceVideo') return { QR_VIDEO_UPLOAD_PREFIX: '/qr-evidence/video/' };
    if (name === './qrCustomer') return { QR_CUSTOMER_PREFIX: '/qr-customer' };
    if (name === './sign') return { putObject: async () => { writes++; return { key: 'not-authorized' }; } };
    throw new Error(name);
  } });
  const response = await exports.default.fetch(new Request('https://worker.example/sign/upload', {
    method: 'POST', headers: { 'x-r2-bucket': bucket, 'x-r2-path': 'arbitrary/path.jpg', 'x-r2-content-type': 'image/jpeg' }, body: 'x',
  }), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, code);
  assert.equal(writes, 0);
});
