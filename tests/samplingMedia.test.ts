import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as r2 from '../src/lib/r2.ts';

const requestId = '11111111-1111-4111-8111-111111111111';
const attemptId = '22222222-2222-4222-8222-222222222222';
const fileId = '33333333-3333-4333-8333-333333333333';
function harness(uploadError: Error | null = null) {
  const calls: unknown[] = [];
  const exports = {} as typeof import('../src/services/samplingMedia.ts');
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/samplingMedia.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Error, crypto: { randomUUID: () => fileId }, require(name: string) {
    if (name === './samplingDevEvidence') return { useDevEvidence: false };
    if (name === '@/lib/r2') return r2;
    if (name === '@/lib/utils') return { randomUuid: () => fileId };
    if (name === '@/services/r2Storage') return {
      uploadToR2: async (input: unknown) => { calls.push(input); return { error: uploadError }; },
      publicUrlFor: (bucket: string, path: string) => `https://media.example/${bucket}/${path}`,
    };
    throw new Error(name);
  } });
  return { calls, service: exports };
}

test('uploads video into its exact request/attempt prefix, not a persisted database reference', async () => {
  const h = harness();
  const file = new File(['video'], '../../unsafe.mp4', { type: 'video/mp4' });
  Object.defineProperty(file, 'size', { value: 20 * 1024 * 1024 });
  const result = await h.service.uploadSamplingMedia({ requestId, attemptId, file });
  assert.equal(result.error, null);
  assert.ok(result.data);
  assert.equal(result.data.path, `${requestId}/${attemptId}/${fileId}.mp4`);
  assert.equal(result.data.mediaType, 'VIDEO');
  assert.equal(result.data.sizeBytes, 20971520);
  assert.equal('persisted' in result.data, false);
  assert.equal((h.calls[0] as { logicalBucket: string }).logicalBucket, 'sampling-evidence');
});

for (const type of ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']) {
  test('accepts Sampling MIME ' + type, async () => {
    const h = harness();
    const result = await h.service.uploadSamplingMedia({ requestId, attemptId, file: new File(['x'], 'x', { type }) });
    assert.equal(result.error, null);
    assert.equal(h.calls.length, 1);
  });
}
for (const type of ['', 'image/svg+xml', 'image/gif', 'application/pdf', 'application/octet-stream', 'video/quicktime']) {
  test('rejects unsupported Sampling MIME before transport ' + type, async () => {
    const h = harness();
    const result = await h.service.uploadSamplingMedia({ requestId, attemptId, file: new File(['x'], 'x', { type }) });
    assert.ok(result.error);
    assert.equal(result.data, null);
    assert.equal(h.calls.length, 0);
  });
}
for (const size of [0, 20971521, -1, 1.5]) {
  test('rejects invalid Sampling byte size ' + size, async () => {
    const h = harness();
    const file = new File(['x'], 'x.jpg', { type: 'image/jpeg' });
    Object.defineProperty(file, 'size', { value: size });
    assert.ok((await h.service.uploadSamplingMedia({ requestId, attemptId, file })).error);
    assert.equal(h.calls.length, 0);
  });
}
test('rejects malformed identity before transport and unsafe URL paths', async () => {
  const h = harness();
  for (const id of ['../other', requestId + '/extra', requestId + '%2f', ' ' + requestId]) {
    assert.ok((await h.service.uploadSamplingMedia({ requestId: id, attemptId, file: new File(['x'], 'x.png', { type: 'image/png' }) })).error);
  }
  assert.equal(h.calls.length, 0);
  for (const path of ['../x', `${requestId}/${attemptId}/${fileId}Xjpg`, `${requestId}/${attemptId}/${fileId}.jpg?x=1`]) {
    assert.equal(h.service.samplingMediaUrl(path), null);
  }
  assert.equal(h.service.samplingMediaUrl(`${requestId}/${attemptId}/${fileId}.jpg`), `https://media.example/sampling-evidence/${requestId}/${attemptId}/${fileId}.jpg`);
});
test('ambiguous retry of the same File preserves its reserved object identity', async () => {
  const h = harness(new Error('association unavailable'));
  const file = new File(['x'], 'x.png', { type: 'image/png' });
  await h.service.uploadSamplingMedia({ requestId, attemptId, file });
  await h.service.uploadSamplingMedia({ requestId, attemptId, file });
  assert.equal(h.calls.length, 2);
  assert.equal((h.calls[0] as { path: string }).path, (h.calls[1] as { path: string }).path);
});

test('Worker authorization/upload failure never returns an evidence reference', async () => {
  const denied = new Error('SAMPLING_UPLOAD_NOT_CONFIGURED');
  const h = harness(denied);
  const result = await h.service.uploadSamplingMedia({ requestId, attemptId, file: new File(['x'], 'x.png', { type: 'image/png' }) });
  assert.equal(result.data, null);
  assert.equal(result.error, denied);
});
