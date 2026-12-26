import { QR_MAX_VIDEO_BYTES } from './qrOperator.ts';

const reservation = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// qr_operator_write_projection has always used QR-<reservation UUID>, not
// imageName. This identifies a candidate only; the Worker authorizes each read.
export function historyVideoId({ stage, id }: { stage?: unknown; id?: unknown }) {
  if ((stage !== 'sewing' && stage !== 'finishing') || typeof id !== 'string' || !id.startsWith('QR-')) return null;
  return reservation.test(id.slice(3)) ? id.slice(3) : null;
}

async function currentToken() {
  const { supabase } = await import('@/lib/supabase');
  const { data, error } = await supabase.auth.getSession();
  return error ? null : data.session?.access_token ?? null;
}

export async function loadHistoryVideo(id: string, signal: AbortSignal,
  endpoint: string = import.meta.env.VITE_R2_SIGN_ENDPOINT, session: () => Promise<string | null> = currentToken,
  send: typeof fetch = fetch): Promise<Blob> {
  const unavailable = new Error('QR_HISTORY_UNAVAILABLE');
  const origin = new URL(endpoint);
  if (!reservation.test(id) || origin.protocol !== 'https:' || origin.username || origin.password
    || origin.pathname !== '/' || origin.search || origin.hash) throw unavailable;
  const token = await session();
  if (!token || signal.aborted) throw unavailable;
  const response = await send(`${origin.origin}/qr-evidence/video/${id}`, {
    method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    headers: { Authorization: `Bearer ${token}` }, signal,
  });
  if (response.status !== 200 || !['video/mp4', 'video/webm'].includes(response.headers.get('content-type') ?? '')
    || Number(response.headers.get('content-length')) > QR_MAX_VIDEO_BYTES) throw unavailable;
  const blob = await response.blob();
  if (!blob.size || blob.size > QR_MAX_VIDEO_BYTES || signal.aborted) throw unavailable;
  return blob;
}
