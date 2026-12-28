export type CustomerQr = { productToken: string; tailorToken?: never } | { productToken?: never; tailorToken: string };
export type CustomerProofStage = 'sewing' | 'finishing';
export type CustomerAvatar = 'jingga' | 'hijau' | 'biru' | 'ungu';
export type CustomerTailor = { alias: string | null; avatarKey: CustomerAvatar | null };
export type CustomerProof = { stage: CustomerProofStage; state: 'published' | 'expired'; expiresAt: string; playback: 'available' | 'unavailable' };
export type CustomerProjection =
  | { kind: 'tailor'; requiresProductQr: true; tailor: CustomerTailor | null }
  | { kind: 'product'; product: string; color: string | null; size: string | null; tailor: CustomerTailor | null; proofs: [CustomerProof] | [CustomerProof, CustomerProof] };

const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const tokenPattern = new RegExp(`^${uuid}(?![\\s\\S])`, 'i');
const fragmentPattern = new RegExp(`^#([pt])=(${uuid})(?![\\s\\S])`, 'i');
const maxVideoBytes = 20 * 1024 * 1024;

export function readQrCustomerFragment(hash: string): CustomerQr | null {
  const match = fragmentPattern.exec(hash);
  if (match?.[1] === 'p') return { productToken: match[2] };
  if (match?.[1] === 't') return { tailorToken: match[2] };
  return null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function publicTailor(value: unknown): CustomerTailor | null {
  const display = record(value);
  const avatar = display?.avatarKey;
  const avatarKey = avatar === 'jingga' || avatar === 'hijau' || avatar === 'biru' || avatar === 'ungu' ? avatar : null;
  const alias = typeof display?.alias === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{0,39}$/u.test(display.alias)
    && display.alias === display.alias.trim() ? display.alias : null;
  return alias || avatarKey ? { alias, avatarKey } : null;
}

function proofFor(value: unknown, stage: CustomerProofStage): CustomerProof | null {
  const proof = record(value);
  if (!proof || proof.stage !== stage || (proof.state !== 'published' && proof.state !== 'expired')
    || (proof.playback !== 'available' && proof.playback !== 'unavailable') || typeof proof.expiresAt !== 'string'
    || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(proof.expiresAt)
    || !Number.isFinite(Date.parse(proof.expiresAt))) return null;
  return { stage, state: proof.state, playback: proof.playback, expiresAt: proof.expiresAt };
}

function publicProjection(value: unknown, expectsProduct: boolean): CustomerProjection | null {
  const data = record(value);
  if (!data) return null;
  const tailor = publicTailor(data.tailor);
  if (!expectsProduct) return data.kind === 'tailor' && data.requiresProductQr === true ? { kind: 'tailor', tailor, requiresProductQr: true } : null;
  if (data.kind !== 'product' || typeof data.product !== 'string' || !data.product.trim()
    || (data.color !== null && typeof data.color !== 'string') || (data.size !== null && typeof data.size !== 'string')
    || !Array.isArray(data.proofs) || data.proofs.length !== 2) return null;
  const sewing = proofFor(data.proofs[0], 'sewing') ?? proofFor(data.proofs[1], 'sewing');
  const finishing = proofFor(data.proofs[0], 'finishing') ?? proofFor(data.proofs[1], 'finishing');
  if (!sewing || !finishing) return null;
  // The Worker still supplies both stages, even when Finishing has no recording.
  return { kind: 'product', product: data.product, color: data.color, size: data.size, tailor,
    proofs: finishing.playback === 'available' ? [sewing, finishing] : [sewing] };
}

function httpsOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (value === url.origin || value === `${url.origin}/`) ? url.origin : null;
  } catch { return null; }
}

export function createQrCustomerService(workerOrigin: string, request: typeof fetch = fetch) {
  const origin = httpsOrigin(workerOrigin);
  function post(path: 'lookup' | 'video', body: CustomerQr | { productToken: string; stage: CustomerProofStage }, signal: AbortSignal) {
    if (!origin) return null;
    return request(`${origin}/qr-customer/${path}`, {
      method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
    });
  }
  return {
    async lookup(scan: CustomerQr, signal: AbortSignal): Promise<CustomerProjection | null> {
      const { productToken, tailorToken } = scan;
      const body = productToken !== undefined && tailorToken === undefined && tokenPattern.test(productToken) ? { productToken }
        : tailorToken !== undefined && productToken === undefined && tokenPattern.test(tailorToken) ? { tailorToken } : null;
      if (!body) return null;
      try {
        const response = await post('lookup', body, signal);
        return response?.status === 200 ? publicProjection(await response.json(), productToken !== undefined) : null;
      } catch { return null; }
    },
    async video(productToken: string, stage: CustomerProofStage, signal: AbortSignal): Promise<Blob | null> {
      if (!tokenPattern.test(productToken) || (stage !== 'sewing' && stage !== 'finishing')) return null;
      try {
        const response = await post('video', { productToken, stage }, signal);
        if (response?.status !== 200) return null;
        const type = response.headers.get('content-type');
        if (type !== 'video/webm' && type !== 'video/mp4') return null;
        const video = await response.blob();
        return video.size > 0 && video.size <= maxVideoBytes ? video : null;
      } catch { return null; }
    },
  };
}
