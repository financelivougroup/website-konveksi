import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as r2 from '../src/lib/r2.ts';
const metadata = { actor: 'actor', request: 'request', attempt: 'attempt', path: 'path', size: '8', type: 'image/png' };
function harness(retry = false, mismatch = false) {
  const calls: RequestInit[] = [];
  const exports = {} as { putSamplingObject: (...args: unknown[]) => Promise<{ etag: string }> };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../worker/src/sign.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, require(name: string) {
    if (name === '../../src/lib/r2') return r2;
    if (name === 'aws4fetch') return { AwsClient: class { async fetch(_url: string, init: RequestInit) {
      calls.push(init);
      if (retry && init.method === 'PUT') return new Response(null, { status: 412 });
      const headers: Record<string, string> = { ETag: 'receipt', 'Content-Type': 'image/png', 'Content-Length': '8' };
      for (const [k, v] of Object.entries(metadata)) headers['x-amz-meta-' + k] = v;
      if (mismatch) headers['x-amz-meta-actor'] = 'other';
      return new Response(null, { status: 200, headers });
    } } };
    throw new Error(name);
  } });
  return { calls, put: () => exports.putSamplingObject({ R2_ACCOUNT_ID: 'account', R2_BUCKET: 'bucket' }, 'path', 'image/png', new ArrayBuffer(8), metadata) };
}
test('Sampling PUT signs immutable condition and server metadata', async () => {
  const h = harness();
  assert.equal((await h.put()).etag, 'receipt');
  assert.equal((h.calls[0].headers as Record<string, string>)['If-None-Match'], '*');
  assert.equal((h.calls[0].headers as Record<string, string>)['x-amz-meta-actor'], 'actor');
  assert.equal(h.calls.length, 1);
});
test('existing matching object recovers receipt with HEAD, never overwrites', async () => {
  const h = harness(true);
  assert.equal((await h.put()).etag, 'receipt');
  assert.deepEqual(h.calls.map(c => c.method), ['PUT', 'HEAD']);
});
test('existing object with another actor cannot be verified', async () => {
  await assert.rejects(harness(true, true).put());
});
