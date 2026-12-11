import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

// Regression: the permanent-delete RPCs are granted to `authenticated`, not
// to the service role. The worker must forward the verified caller JWT in
// `Authorization` (keeping the service key only in `apikey`), otherwise
// PostgREST executes as service_role and rejects with 42501.
const code = (await build({
  entryPoints: [new URL('../src/cleanup.ts', import.meta.url).pathname],
  bundle: true, format: 'esm', write: false,
})).outputFiles[0].text;
const { authorizeMediaDelete } = await import(`data:text/javascript,${encodeURIComponent(code)}`);

test('authorizeMediaDelete forwards the caller JWT, not the service key, to the RPC', async () => {
  const seen = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), headers: init.headers });
    return new Response('true', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    await authorizeMediaDelete(
      { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'fixture-server-key' },
      '04640263-ba8d-4463-81b8-b1e0ae28a4a0',
      'product-photos',
      ['xl2-order/probe.png'],
      'caller-user-jwt',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(seen.length, 1);
  assert.match(seen[0].url, /\/rest\/v1\/rpc\/permanent_delete_authorize_media$/);
  assert.equal(seen[0].headers.Authorization, 'Bearer caller-user-jwt');
  assert.equal(seen[0].headers.apikey, 'fixture-server-key');
});
