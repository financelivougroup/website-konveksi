import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as r2 from '../src/lib/r2.ts';

const path = '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.png';
const png = new Uint8Array([137,80,78,71,13,10,26,10]);
const verification = {
  requestId: path.split('/')[0], attemptId: path.split('/')[1], path,
  actorId: 'actor', contentType: 'image/png', sizeBytes: png.byteLength,
};
class HttpError extends Error { status: number; code: string; constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; } }
function harness(fail = '') {
  const calls: { name: string; body?: object; authorization?: string }[] = [];
  const exports = {} as { uploadSampling: (r: Request, e: object, a: string) => Promise<unknown> };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../worker/src/sampling.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, Uint8Array, TextDecoder, URL, fetch: async (url: string, init: RequestInit) => {
      const name = url.split('/').at(-1)!;
      calls.push({ name, body: JSON.parse(init.body as string), authorization: (init.headers as Record<string, string>).Authorization });
      return new Response(JSON.stringify(name === 'sampling_media_verify' ? verification : true), { status: fail === name ? 403 : 200 });
    }, require(name: string) {
      if (name === '../../src/lib/r2') return r2;
      if (name === './errors') return { HttpError };
      if (name === './sign') return { putSamplingObject: async () => { calls.push({ name: 'put' }); if (fail === 'put') throw new Error('put failed'); return { key: 'sampling-evidence/' + path, etag: 'etag' }; } };
      throw new Error(name);
    },
  });
  return { calls, upload: (body: Uint8Array = png, p = path, type = 'image/png') => exports.uploadSampling(new Request('https://worker/sign/upload', { method: 'POST', headers: { Authorization: 'Bearer original-user', 'content-type': type, 'x-r2-path': p, 'x-r2-content-type': type }, body }), { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'test-service' }, 'actor') };
}
test('reserve uses original JWT; conditional storage receipt precedes service verify', async () => {
  const h = harness();
  const receipt = await h.upload() as { verified: boolean };
  assert.equal(receipt.verified, true);
  assert.deepEqual(h.calls.map(c => c.name), ['sampling_media_reserve', 'put', 'sampling_media_verify']);
  assert.equal(h.calls[0].authorization, 'Bearer original-user');
  assert.equal(h.calls[2].authorization, 'Bearer test-service');
  assert.equal((h.calls[2].body as { p_etag: string }).p_etag, 'etag');
});
for (const fail of ['sampling_media_reserve', 'put', 'sampling_media_verify']) test(fail + ' failure never returns verified upload', async () => {
  const h = harness(fail);
  await assert.rejects(h.upload());
  if (fail === 'sampling_media_reserve') assert.equal(h.calls.length, 1);
});
test('invalid path and mismatched bytes never reserve or write', async () => {
  const h = harness();
  await assert.rejects(h.upload(png, '../arbitrary'));
  await assert.rejects(h.upload(new Uint8Array([1,2,3])));
  assert.equal(h.calls.length, 0);
});
test('streamed oversized data rejected before reserve or storage', async () => {
  const h = harness();
  await assert.rejects(h.upload(new Uint8Array(r2.MAX_SAMPLING_UPLOAD_BYTES + 1)), (e: HttpError) => e.status === 413);
  assert.equal(h.calls.length, 0);
});
