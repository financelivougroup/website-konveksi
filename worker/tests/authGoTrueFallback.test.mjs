import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

// Bundle auth.ts exactly like the other worker tests bundle index.ts, then
// drive requireUser with a mocked global fetch — no real network.
const code = (await build({
  entryPoints: [new URL('../src/auth.ts', import.meta.url).pathname],
  bundle: true, format: 'esm', write: false,
})).outputFiles[0].text;
const { requireUser } = await import(`data:text/javascript,${encodeURIComponent(code)}`);

const USER_ID = 'A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D';
const HS256_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJhdXRoZW50aWNhdGVkIn0.sig';

let seq = 0;
function envFor(overrides = {}) {
  seq += 1;
  // Unique base URL per case: busts the module-level JWKS cache in auth.ts.
  return {
    SUPABASE_URL: `https://db-${seq}.example`,
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-server-key',
    ALLOWED_ORIGINS: 'https://app.example',
    SIGN_EXPIRY_SECONDS: '900',
    ...overrides,
  };
}

function requestWith(token) {
  return new Request('https://worker.example/sign/upload', {
    method: 'POST',
    headers: token === null ? {} : { Authorization: `Bearer ${token}` },
  });
}

/**
 * Installs a fetch mock. `userResponse` is a Response, or a function, or
 * the string 'throw'. `jwks` defaults to a real ES256 public JWK when an
 * object is given, or the live-stack empty key set when 'empty'.
 */
async function withFetchMock(userResponse, run, { jwks = 'empty' } = {}) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.includes('/.well-known/jwks.json')) {
      const keys = jwks === 'empty' ? [] : [jwks];
      return Response.json({ keys });
    }
    if (url.endsWith('/auth/v1/user')) {
      if (userResponse === 'throw') throw new Error('network down');
      return typeof userResponse === 'function' ? userResponse() : userResponse;
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

const invalidToken = (error) => {
  assert.equal(error.status, 401);
  assert.equal(error.code, 'INVALID_TOKEN');
  assert.equal(error.message, 'Sesi tidak valid atau sudah kedaluwarsa.');
  return true;
};

test('missing Authorization header -> 401 MISSING_TOKEN, no network call', async () => {
  await withFetchMock('throw', async (calls) => {
    await assert.rejects(requireUser(requestWith(null), envFor()), (error) => {
      assert.equal(error.status, 401);
      assert.equal(error.code, 'MISSING_TOKEN');
      assert.equal(error.message, 'Token sesi tidak ditemukan.');
      return true;
    });
    assert.deepEqual(calls, []);
  });
});

test('JWKS-empty HS256 token: GoTrue 200 with valid id -> lowercase userId, apikey forwarded', async () => {
  await withFetchMock(Response.json({ id: USER_ID }), async (calls) => {
    const env = envFor();
    const { userId } = await requireUser(requestWith(HS256_TOKEN), env);
    assert.equal(userId, USER_ID.toLowerCase());

    const userCall = calls.find((c) => c.url.endsWith('/auth/v1/user'));
    assert.ok(userCall, 'GoTrue fallback must be called');
    assert.equal(userCall.init.method, 'GET');
    assert.equal(userCall.url, `${env.SUPABASE_URL}/auth/v1/user`);
    assert.equal(userCall.init.headers.Authorization, `Bearer ${HS256_TOKEN}`);
    assert.equal(userCall.init.headers.apikey, 'fixture-server-key');
    assert.ok(userCall.init.signal instanceof AbortSignal, 'timeout signal must be set');
  });
});

test('GoTrue fallback works without service role key (Authorization only)', async () => {
  await withFetchMock(Response.json({ id: USER_ID }), async (calls) => {
    const { userId } = await requireUser(
      requestWith(HS256_TOKEN),
      envFor({ SUPABASE_SERVICE_ROLE_KEY: '' }),
    );
    assert.equal(userId, USER_ID.toLowerCase());
    const userCall = calls.find((c) => c.url.endsWith('/auth/v1/user'));
    assert.equal('apikey' in userCall.init.headers, false);
  });
});

test('SUPABASE_URL with trailing slash still builds the right GoTrue URL', async () => {
  await withFetchMock(Response.json({ id: USER_ID }), async (calls) => {
    const env = envFor();
    env.SUPABASE_URL = `${env.SUPABASE_URL}/`;
    const { userId } = await requireUser(requestWith(HS256_TOKEN), env);
    assert.equal(userId, USER_ID.toLowerCase());
    assert.ok(calls.some((c) => c.url === `${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/user`));
  });
});

test('GoTrue non-200 -> 401 INVALID_TOKEN (fail-closed)', async () => {
  await withFetchMock(new Response('nope', { status: 401 }), async () => {
    await assert.rejects(requireUser(requestWith(HS256_TOKEN), envFor()), invalidToken);
  });
});

test('GoTrue 200 with non-UUID id -> 401 INVALID_TOKEN', async () => {
  await withFetchMock(Response.json({ id: 'not-a-uuid' }), async () => {
    await assert.rejects(requireUser(requestWith(HS256_TOKEN), envFor()), invalidToken);
  });
});

test('GoTrue 200 with non-JSON body -> 401 INVALID_TOKEN', async () => {
  await withFetchMock(new Response('not json', { status: 200 }), async () => {
    await assert.rejects(requireUser(requestWith(HS256_TOKEN), envFor()), invalidToken);
  });
});

test('GoTrue fetch throws -> 401 INVALID_TOKEN (fail-closed)', async () => {
  await withFetchMock('throw', async () => {
    await assert.rejects(requireUser(requestWith(HS256_TOKEN), envFor()), invalidToken);
  });
});

test('ES256 path still works and never calls the GoTrue fallback', async () => {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'test-key';
  jwk.alg = 'ES256';
  const env = envFor();
  const token = await new SignJWT({ role: 'authenticated' })
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setSubject(USER_ID)
    .setIssuer(`${env.SUPABASE_URL}/auth/v1`)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(privateKey);

  await withFetchMock('throw', async (calls) => {
    const { userId } = await requireUser(requestWith(token), env);
    assert.equal(userId, USER_ID.toLowerCase());
    assert.equal(calls.some((c) => c.url.endsWith('/auth/v1/user')), false);
  }, { jwks: jwk });
});

test('ES256 token with invalid subject -> 401 INVALID_TOKEN, no fallback, checks not loosened', async () => {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'test-key';
  jwk.alg = 'ES256';
  const env = envFor();
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setSubject('not-a-uuid')
    .setIssuer(`${env.SUPABASE_URL}/auth/v1`)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(privateKey);

  await withFetchMock(Response.json({ id: USER_ID }), async (calls) => {
    await assert.rejects(requireUser(requestWith(token), env), invalidToken);
    assert.equal(calls.some((c) => c.url.endsWith('/auth/v1/user')), false);
  }, { jwks: jwk });
});
