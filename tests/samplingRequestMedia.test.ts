import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as r2 from '../src/lib/r2.ts';

const requestId = '11111111-1111-4111-8111-111111111111';
const objectId = '33333333-3333-4333-8333-333333333333';

function harness(error: Error | null = null) {
  const calls: unknown[] = [];
  const exports = {} as typeof import('../src/services/samplingRequestMedia.ts');
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/samplingRequestMedia.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Error, crypto: { randomUUID: () => objectId }, require(name: string) {
    if (name === '@/lib/r2') return r2;
    if (name === '@/lib/utils') return { randomUuid: () => objectId };
    if (name === '@/services/r2Storage') return {
      uploadToR2: async (input: unknown) => { calls.push(input); if (error) throw error; return { key: 'x' }; },
      durableAttachmentUrlFor: () => '',
      publicUrlFor: (bucket: string, path: string) => `https://media.example/${bucket}/${path}`,
    };
    throw new Error(name);
  } });
  return { calls, service: exports };
}

test('design accepts JPEG/PNG/WebP with a request-level path and returns upload metadata only', async () => {
  for (const [type, ext] of [['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']] as const) {
    const h = harness();
    const result = await h.service.uploadSamplingRequestMedia({ requestId, kind: 'design', file: new File(['x'], 'photo', { type }) });
    assert.equal(result.path, `${requestId}/design/${objectId}.${ext}`);
    assert.equal(result.kind, 'design');
    assert.equal(result.contentType, type);
    assert.equal(h.calls.length, 1);
    assert.equal((h.calls[0] as { logicalBucket: string }).logicalBucket, 'sampling-request-media');
    assert.equal('persisted' in result, false);
    assert.ok(h.service.samplingRequestMediaUrl(result.path)?.startsWith('https://media.example/sampling-request-media/'));
  }
});

test('design rejects PDF and every non-image type before upload', async () => {
  for (const type of ['', 'application/pdf', 'application/octet-stream', 'application/msword', 'image/svg+xml', 'image/gif', 'video/mp4']) {
    const h = harness();
    await assert.rejects(h.service.uploadSamplingRequestMedia({ requestId, kind: 'design', file: new File(['x'], 'x', { type }) }));
    assert.equal(h.calls.length, 0);
  }
});

test('size follows the 20 MB evidence ceiling end-to-end (hint, service, worker path)', async () => {
  const h = harness();
  const big = new File(['x'], 'x.png', { type: 'image/png' });
  Object.defineProperty(big, 'size', { value: 15 * 1024 * 1024 });
  assert.equal((await h.service.uploadSamplingRequestMedia({ requestId, kind: 'design', file: big })).path.endsWith('.png'), true);
  assert.equal(h.calls.length, 1);
  const h2 = harness();
  const tooBig = new File(['x'], 'x.png', { type: 'image/png' });
  Object.defineProperty(tooBig, 'size', { value: r2.MAX_SAMPLING_UPLOAD_BYTES + 1 });
  await assert.rejects(h2.service.uploadSamplingRequestMedia({ requestId, kind: 'design', file: tooBig }));
  assert.equal(h2.calls.length, 0);
  for (const size of [0, -1, 1.5, NaN]) {
    const hx = harness();
    const f = new File(['x'], 'x.png', { type: 'image/png' });
    Object.defineProperty(f, 'size', { value: size });
    await assert.rejects(hx.service.uploadSamplingRequestMedia({ requestId, kind: 'design', file: f }));
    assert.equal(hx.calls.length, 0);
  }
});

test('rejects unsafe identity/path and propagates transport denial without faking success', async () => {
  const file = new File(['x'], 'x.png', { type: 'image/png' });
  for (const id of ['../x', requestId + '/extra', requestId + '%2f', ' ' + requestId]) {
    const h = harness();
    await assert.rejects(h.service.uploadSamplingRequestMedia({ requestId: id, kind: 'design', file }));
  }
  const denied = new Error('SAMPLING_REQUEST_MEDIA_ASSOCIATION_FAILED');
  const h = harness(denied);
  await assert.rejects(h.service.uploadSamplingRequestMedia({ requestId, kind: 'design', file: new File(['x'], 'x.png', { type: 'image/png' }) }), /SAMPLING_REQUEST_MEDIA_ASSOCIATION_FAILED/);
  for (const path of [null, undefined, '../x', `${requestId}/design/${objectId}.pdf`, `${requestId}/document/${objectId}.pdf?x`, `${requestId}/${objectId}/${objectId}.jpg`]) {
    assert.equal(h.service.samplingRequestMediaUrl(path as string), null);
  }
  assert.ok(h.service.samplingRequestMediaUrl(`${requestId}/design/${objectId}.jpg`)?.startsWith('https://media.example/sampling-request-media/'));
});
