import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Env } from './env';
import { HttpError } from './errors';

/**
 * Verifikasi sesi Supabase memakai kunci PUBLIK (JWKS, ES256).
 *
 * Project ini sudah memakai penandatanganan asimetris, jadi Worker cukup
 * mengambil kunci publik dari JWKS — TIDAK perlu menyimpan JWT secret bersama.
 * Itu jauh lebih aman: membocorkan kunci publik tidak berguna bagi penyerang,
 * sementara membocorkan secret HS256 berarti siapa pun bisa membuat token admin.
 *
 * JWKS diambil sekali per isolate lalu di-cache oleh `jose`.
 *
 * Fallback HS256: stack self-hosted tertentu masih menandatangani token
 * dengan HS256 (JWKS kosong, tanpa secret bersama yang boleh disimpan di
 * Worker). Bila verifikasi JWKS gagal, Worker MEMINTA GoTrue sendiri
 * memverifikasi token lewat `GET /auth/v1/user` dan hanya memakai `id` dari
 * respons GoTrue. Kegagalan apa pun di fallback tetap fail-closed (401).
 */
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GOTRUE_TIMEOUT_MS = 10_000;

function jwksFor(supabaseUrl: string): ReturnType<typeof createRemoteJWKSet> {
  const cached = jwksCache.get(supabaseUrl);
  if (cached) return cached;
  const jwks = createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`));
  jwksCache.set(supabaseUrl, jwks);
  return jwks;
}

/**
 * Verifikasi token oleh GoTrue sendiri (jalur fallback HS256).
 *
 * Mengembalikan userId (lowercase) HANYA bila GoTrue menjawab 200 dengan
 * body JSON berisi `id` UUID valid. Selain itu — status bukan 200, body
 * tidak valid, fetch gagal, atau timeout — null (fail-closed).
 * Claim token tidak pernah dipercaya di jalur ini; token tidak pernah di-log.
 */
async function userIdFromGoTrue(token: string, env: Env): Promise<string | null> {
  const base = env.SUPABASE_URL?.replace(/\/+$/, '');
  if (!base || !token) return null;
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const apiKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (apiKey) headers.apikey = apiKey;
  let response: Response;
  try {
    response = await fetch(`${base}/auth/v1/user`, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal:
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(GOTRUE_TIMEOUT_MS)
          : undefined,
    });
  } catch {
    return null;
  }
  if (response.status !== 200) return null;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const id = (body as Record<string, unknown>).id;
  if (typeof id !== 'string' || !UUID_PATTERN.test(id)) return null;
  return id.toLowerCase();
}

/**
 * Pastikan permintaan membawa token sesi yang sah, lalu kembalikan id pengguna.
 *
 * Jalur utama: `payload.sub` terverifikasi JWKS (issuer/audience tetap ketat).
 * Fallback: id dari respons GoTrue. Keduanya tidak pernah mengambil identitas
 * dari nilai yang dikirim klien selain token itu sendiri.
 */
export async function requireUser(request: Request, env: Env): Promise<{ userId: string; token: string }> {
  const header = request.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    throw new HttpError(401, 'MISSING_TOKEN', 'Token sesi tidak ditemukan.');
  }
  try {
    const { payload } = await jwtVerify(token, jwksFor(env.SUPABASE_URL), {
      issuer: `${env.SUPABASE_URL}/auth/v1`,
      audience: 'authenticated',
    });
    if (typeof payload.sub !== 'string' || !UUID_PATTERN.test(payload.sub)) {
      // Token terverifikasi tapi subjeknya tidak valid: perilaku lama (401),
      // tanpa fallback — jangan longgarkan jalur ES256.
      throw new HttpError(401, 'INVALID_TOKEN', 'Sesi tidak valid atau sudah kedaluwarsa.');
    }
    return { userId: payload.sub.toLowerCase(), token };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // jwtVerify gagal (mis. JWKS kosong pada stack HS256): coba GoTrue.
  }
  const userId = await userIdFromGoTrue(token, env);
  if (userId) return { userId, token };
  throw new HttpError(401, 'INVALID_TOKEN', 'Sesi tidak valid atau sudah kedaluwarsa.');
}
