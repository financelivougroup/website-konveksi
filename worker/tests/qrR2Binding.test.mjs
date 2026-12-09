import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Miniflare } from 'miniflare';

// Use the Worker package's locked Wrangler/Miniflare runtime, not a cloud binding.
test('local R2 binding conditionally creates and retains SHA-256 for recovery HEAD', async () => {
  const mf = new Miniflare({ workers: [{
    config: {
      name: 'qr-r2-test', compatibilityDate: '2025-01-01',
      manifest: { mainModule: 'index.js', modules: { 'index.js': { type: 'esm', contents: 'export default { fetch: () => new Response() };' } } },
      env: { QR_EVIDENCE_VIDEO_BUCKET: { type: 'r2', name: 'private-qr-r2-test' } },
    },
  }] });
  try {
    const bucket = await mf.getR2Bucket('QR_EVIDENCE_VIDEO_BUCKET', 'qr-r2-test');
    const key = 'qr-evidence-video/v1/11111111-1111-4111-8111-111111111111.mp4';
    const bytes = new Uint8Array([1, 2, 3]);
    const sha256 = await crypto.subtle.digest('SHA-256', bytes);
    const onlyIf = new Headers({ 'If-None-Match': '*' });
    await assert.rejects(bucket.put(key, bytes, { onlyIf, sha256: new ArrayBuffer(32) }));
    assert.equal(await bucket.head(key), null);
    const created = await bucket.put(key, bytes, { onlyIf, sha256, httpMetadata: { contentType: 'video/mp4' }, customMetadata: { actorId: 'actor' } });
    assert.ok(created);
    assert.deepEqual(created.checksums.sha256, sha256);
    assert.equal(await bucket.put(key, new Uint8Array([4, 5, 6]), { onlyIf }), null);
    const found = await bucket.head(key);
    assert.equal(found?.etag, created.etag);
    assert.equal(found?.size, bytes.length);
    assert.equal(found?.httpMetadata.contentType, 'video/mp4');
    assert.equal(found?.customMetadata.actorId, 'actor');
    assert.deepEqual(found?.checksums.sha256, sha256);
  } finally { await mf.dispose(); }
});
