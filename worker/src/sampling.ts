import { isSamplingMediaContentType, isSamplingMediaPath, MAX_SAMPLING_UPLOAD_BYTES, SAMPLING_MEDIA_EXTENSIONS } from '../../src/lib/r2';
import type { Env } from './env';
import { HttpError } from './errors';
import { putSamplingObject } from './sign';

async function rpc(env: Env, name: 'sampling_media_reserve' | 'sampling_media_verify', authorization: string, body: object): Promise<unknown> {
  if (!env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_URL) throw new HttpError(503, 'SAMPLING_UPLOAD_NOT_CONFIGURED', 'Konfigurasi unggah Sampling belum tersedia.');
  let response: Response;
  try {
    response = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/${name}`, {
      method: 'POST', redirect: 'manual',
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch { throw new HttpError(502, 'SAMPLING_ASSOCIATION_FAILED', 'Pencatatan bukti Sampling gagal. Ulangi unggah.'); }
  if (!response.ok) throw new HttpError(response.status === 401 || response.status === 403 ? 403 : 409, 'SAMPLING_ASSOCIATION_FAILED', 'Bukti Sampling tidak diizinkan atau pencatatan belum tersedia.');
  const result: unknown = await response.json();
  if (!result || (typeof result === 'object' && 'error' in result && result.error)) throw new HttpError(502, 'SAMPLING_ASSOCIATION_FAILED', 'Respons pencatatan bukti Sampling tidak valid.');
  return result;
}

function matchesBytes(bytes: Uint8Array, type: string): boolean {
  const ascii = (start: number, text: string) => [...text].every((c, i) => bytes[start + i] === c.charCodeAt(0));
  if (type === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (type === 'image/png') return bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((b, i) => bytes[i] === b);
  if (type === 'image/webp') return bytes.length >= 12 && ascii(0, 'RIFF') && ascii(8, 'WEBP');
  if (type === 'video/mp4') return bytes.length >= 12 && ascii(4, 'ftyp');
  // EBML alone also identifies Matroska; require the WebM DocType in the header.
  if (type === 'video/webm') return bytes.length >= 8 && [26,69,223,163].every((b, i) => bytes[i] === b) && new TextDecoder().decode(bytes.slice(0, 4096)).includes('webm');
  return false;
}

export async function uploadSampling(request: Request, env: Env, actor: string): Promise<object> {
  const path = request.headers.get('x-r2-path');
  const contentType = request.headers.get('x-r2-content-type');
  if (!isSamplingMediaPath(path)) throw new HttpError(403, 'INVALID_PATH', 'Path bukti Sampling tidak valid.');
  if (!isSamplingMediaContentType(contentType) || !path.endsWith(`.${SAMPLING_MEDIA_EXTENSIONS[contentType]}`)) throw new HttpError(415, 'CONTENT_TYPE_NOT_ALLOWED', 'Tipe bukti Sampling tidak valid.');
  if (request.headers.get('content-type') !== contentType) throw new HttpError(415, 'CONTENT_TYPE_NOT_ALLOWED', 'Tipe isi dan metadata harus sama.');
  if (!request.body) throw new HttpError(400, 'EMPTY_FILE', 'Berkas kosong.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_SAMPLING_UPLOAD_BYTES) { await reader.cancel(); throw new HttpError(413, 'FILE_TOO_LARGE', 'Batas bukti Sampling 20 MB.'); }
    chunks.push(value);
  }
  if (!size) throw new HttpError(400, 'EMPTY_FILE', 'Berkas kosong.');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  if (!matchesBytes(bytes, contentType)) throw new HttpError(415, 'CONTENT_MISMATCH', 'Isi berkas tidak sesuai tipe bukti.');
  const [requestId, attemptId] = path.split('/');
  await rpc(env, 'sampling_media_reserve', request.headers.get('Authorization') ?? '', { p_input: { requestId, attemptId, path, contentType, sizeBytes: size } });
  const receipt = await putSamplingObject(env, path, contentType, bytes.buffer, { actor, request: requestId, attempt: attemptId, path, size: String(size), type: contentType });
  const verified = await rpc(env, 'sampling_media_verify', `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, { p_actor: actor, p_path: path, p_etag: receipt.etag, p_size_bytes: size, p_content_type: contentType });
  if (typeof verified !== 'object' || verified === null || Array.isArray(verified)
    || !('requestId' in verified) || verified.requestId !== requestId
    || !('attemptId' in verified) || verified.attemptId !== attemptId
    || !('path' in verified) || verified.path !== path
    || !('actorId' in verified) || verified.actorId !== actor
    || !('contentType' in verified) || verified.contentType !== contentType
    || !('sizeBytes' in verified) || verified.sizeBytes !== size) {
    throw new HttpError(502, 'SAMPLING_ASSOCIATION_FAILED', 'Server belum mengonfirmasi bukti Sampling. Ulangi unggah.');
  }
  return { key: receipt.key, verified: true, path, contentType, sizeBytes: size };
}
