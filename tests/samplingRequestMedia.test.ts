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
      uploadToR2: async (input: unknown) => { calls.push(input); return { error }; },
      durableAttachmentUrlFor: () => '',
      publicUrlFor: (bucket: string, path: string) => `https://media.example/${bucket}/${path}`,
    };
    throw new Error(name);
  } });
  return { calls, service: exports };
}

for (const kind of ['document', 'design'] as const) {
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
    test(`${kind} accepts ${type} with a request-level path`, async () => {
      const h = harness();
      const result = await h.service.uploadSamplingRequestMedia({ requestId, kind, file: new File(['x'], 'photo', { type }) });
      assert.equal(result.error, null);
      assert.ok(result.data?.path.startsWith(`${requestId}/${kind}/`));
      assert.equal(h.calls.length, 1);
      assert.ok(h.service.samplingRequestMediaUrl(result.data!.path)?.startsWith('https://media.example/sampling-request-media/'));
    });
  }
  for (const type of ['', 'application/octet-stream', 'application/msword', 'image/svg+xml', 'image/gif', 'video/mp4', ...(kind === 'design' ? ['application/pdf'] : [])]) {
    test(`${kind} rejects unsupported ${type}`, async () => {
      const h = harness();
      assert.ok((await h.service.uploadSamplingRequestMedia({ requestId, kind, file: new File(['x'], 'x', { type }) })).error);
      assert.equal(h.calls.length, 0);
    });
  }
}
for (const size of [0, -1, 1.5, 10485761, NaN]) {
  test(`rejects invalid size ${size} before upload`, async () => {
    const h = harness();
    const file = new File(['x'], 'x.pdf', { type: 'application/pdf' });
    Object.defineProperty(file, 'size', { value: size });
    assert.ok((await h.service.uploadSamplingRequestMedia({ requestId, kind: 'document', file })).error);
    assert.equal(h.calls.length, 0);
  });
}
test('accepts the existing 10 MB cap, rejects unsafe identity/path and propagates denial', async () => {
  const h = harness();
  const file = new File(['x'], 'x.png', { type: 'image/png' });
  Object.defineProperty(file, 'size', { value: 10485760 });
  assert.equal((await h.service.uploadSamplingRequestMedia({ requestId, kind: 'design', file })).error, null);
  for (const id of ['../x', requestId + '/extra', requestId + '%2f', ' ' + requestId]) {
    assert.ok((await h.service.uploadSamplingRequestMedia({ requestId: id, kind: 'design', file })).error);
  }
  assert.equal(h.calls.length, 1);
  for (const path of [null, '../x', `${requestId}/design/${objectId}.pdf`, `${requestId}/document/${objectId}.pdf?x`, `${requestId}/${objectId}/${objectId}.jpg`]) {
    assert.equal(h.service.samplingRequestMediaUrl(path), null);
  }
  const denied = new Error('SAMPLING_REQUEST_UPLOAD_NOT_CONFIGURED');
  const result = await harness(denied).service.uploadSamplingRequestMedia({ requestId, kind: 'design', file });
  assert.equal(result.data, null);
  assert.equal(result.error, denied);
});

test('Request PDF upload uses request/document/object path and returns upload metadata only', async () => {
  const h = harness();
  const file = new File(['pdf'], '../../document.pdf', { type: 'application/pdf' });
  const result = await h.service.uploadSamplingRequestMedia({ requestId, kind: 'document', file });
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    kind: 'document', path: `${requestId}/document/${objectId}.pdf`, fileName: '../../document.pdf',
    contentType: 'application/pdf', sizeBytes: 3, fileUrl: '',
  });
  assert.equal((h.calls[0] as { logicalBucket: string }).logicalBucket, 'sampling-request-media');
  assert.equal('persisted' in result.data!, false);
});
