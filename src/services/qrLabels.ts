import { z } from 'zod';
import { readQrCustomerFragment } from './qrCustomer.ts';

export const QR_AVATARS = ['jingga', 'hijau', 'biru', 'ungu'] as const;
const avatarSchema = z.enum(QR_AVATARS);
export type QrAvatar = z.infer<typeof avatarSchema>;
const id = z.string().trim().min(1);
const storedText = z.string().refine(value => value.trim().length > 0);
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const date = z.iso.date();
const timestamp = z.iso.datetime({ offset: true });
const batchSummary = z.strictObject({ orderId: storedText, batchCode: storedText, product: storedText,
  quantity: z.int().min(1).max(10_000), issuedAt: timestamp });
const piece = z.strictObject({ serialNo: z.int().min(1).max(10_000), serial: storedText, token: uuid,
  workOrderId: storedText, variationId: uuid, color: z.string().nullable(), size: z.string().nullable() });
const batchPage = batchSummary.extend({ labels: z.array(piece).max(250), nextAfterSerialNo: z.int().positive().nullable() });
const tailorLabel = z.strictObject({ tailorId: z.int(), tailorCode: z.string().regex(/^[A-Z0-9-]{1,24}$/).nullable(),
  name: storedText, avatarKey: avatarSchema.nullable(), joinDate: date.nullable(), token: uuid.nullable(), issuedAt: timestamp.nullable() });

type Summary = z.infer<typeof batchSummary>;
export type QrProductLabel = z.infer<typeof piece>;
export type QrBatch = Summary & { labels: QrProductLabel[] };
export type QrTailor = z.infer<typeof tailorLabel>;
export type QrLabelKind = 'product' | 'tailor';
type RpcName = 'qr_tailor_label' | 'qr_product_labels_issue' | 'qr_product_labels_get';
type Rpc = (name: RpcName, args: Record<string, string | number | boolean | null>) => PromiseLike<{
  data: unknown; error: { message: string } | null;
}>;

export function qrLabelAdminAvailable(readiness: unknown, role: string) {
  return readiness === 'true' && (role === 'owner' || role === 'inventory');
}

// register_penjahit has no gender column, so the printed honorific (Pak/Bu) is
// a small manually maintained map keyed by tailor id until such a field exists.
// Unknown ids print the plain first name only.
const TAILOR_HONORIFICS: Readonly<Record<number, string>> = {
  1: 'Pak', 2: 'Bu', 3: 'Bu', 4: 'Pak', 6: 'Bu', 7: 'Pak',
};

export function tailorLabelDisplayName(tailorId: number, name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  if (!first) return name.trim();
  const honorific = TAILOR_HONORIFICS[tailorId];
  return honorific ? `${honorific} ${first}` : first;
}

export function productLabelBottomText(product: string, color?: string | null, size?: string | null): string {
  const variation = [color?.trim(), size?.trim()].filter(Boolean).join(' ');
  return [product.trim(), variation].filter(Boolean).join(' | ');
}

// Reserved internal scanner format. No web route is implied and the human serial is not a token.
export function qrLabelPayload(kind: QrLabelKind, token: string) {
  if (!uuid.safeParse(token).success || (kind !== 'product' && kind !== 'tailor')) throw new Error('QR_INVALID_INPUT');
  return `KONVEKSI:QR:1:${kind.toUpperCase()}:${token.toUpperCase()}`;
}

const customerPath = '/qr-customer';
const dnsName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const localName = /\.(?:local|localhost|localdomain|internal|home\.arpa)$/;

function publicQrOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    // Refuse aliases WHATWG URL would silently normalize, as well as IPs and local names.
    return url.protocol === 'https:' && value === url.origin && dnsName.test(url.hostname)
      && url.hostname.length <= 253 && !localName.test(url.hostname) ? value : null;
  } catch { return null; }
}

export function printableQrPayload(kind: QrLabelKind, token: string, customerReady: unknown, configuredOrigin: unknown) {
  const legacy = qrLabelPayload(kind, token);
  const origin = customerReady === 'true' ? publicQrOrigin(configuredOrigin) : null;
  return origin
    ? { text: `${origin}${customerPath}#${kind === 'product' ? 'p' : 't'}=${token}`, mode: 'Byte' as const }
    : { text: legacy, mode: 'Alphanumeric' as const };
}

export function parseQrLabelPayload(payload: string, configuredOrigin?: unknown, expectedKind?: QrLabelKind): { kind: QrLabelKind; token: string } | null {
  const match = /^KONVEKSI:QR:1:(PRODUCT|TAILOR):([0-9A-F-]{36})$/.exec(payload);
  if (match?.[0] === payload && uuid.safeParse(match[2].toLowerCase()).success) {
    return { kind: match[1] === 'PRODUCT' ? 'product' : 'tailor', token: match[2].toLowerCase() };
  }
  // Native-camera public scan URL (`{origin}/scan/{uuid}`): the printed label
  // carries the runtime origin of whatever host served the app, so any origin
  // is accepted here. Exact full match only — no query/fragment/path suffix.
  // The URL itself does not encode the label kind. Without a caller-supplied
  // expectedKind it stays `product` for the public page; the operator station
  // passes the step it is on, so a `/scan/` scan in the tailor step is read as
  // a tailor token (the server pair RPC still rejects foreign tokens).
  const publicScan = /^https?:\/\/[^/]+\/scan\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/.exec(payload);
  if (publicScan?.[0] === payload) {
    return { kind: expectedKind ?? 'product', token: publicScan[1].toLowerCase() };
  }
  const origin = publicQrOrigin(configuredOrigin);
  if (!origin) return null;
  const prefix = `${origin}${customerPath}`;
  // Compare the scanned spelling before parsing its fragment. Never normalize or open a scanned URL.
  if (!payload.startsWith(prefix)) return null;
  const scan = readQrCustomerFragment(payload.slice(prefix.length));
  if (scan?.productToken) return { kind: 'product', token: scan.productToken.toLowerCase() };
  if (scan?.tailorToken) return { kind: 'tailor', token: scan.tailorToken.toLowerCase() };
  return null;
}

export function qrBatchErrorMessage(error: unknown): string {
  switch (error instanceof Error ? error.message : '') {
    case 'QR_BATCH_PENDING_PROGRESS': return 'Label sudah terbit. Tutup dialog, Submit Cutting, lalu buka kembali label di tahap Cutting saat order masuk Progress.';
    case 'QR_BATCH_APPROVAL_REQUIRED': return 'Batch belum mendapat persetujuan yang sesuai. Minta Owner memeriksa aktivasi batch.';
    case 'QR_ACTIVATION_HELD': return 'Stasiun QR belum aktif. Hubungi admin sebelum mencetak.';
    case 'QR_BATCH_NOT_ELIGIBLE': return 'Batch belum memenuhi syarat operasi QR. Periksa tahap order, data Cutting, dan aktivasi batch.';
    case 'QR_BATCH_INTEGRITY_FAILED': return 'Data label tidak sesuai dengan batch. Minta admin memeriksa jumlah, variasi, dan nomor seri.';
    case 'QR_CUTTING_CHANGED': return 'Actual Cutting berubah sejak label diterbitkan. Cetak dihentikan; periksa data Cutting. (QR_CUTTING_CHANGED)';
    case 'QR_BATCH_CHANGED': return 'Batch berubah. Muat ulang dan periksa kembali label sebelum mencetak.';
    default: return 'Kesiapan label QR belum dapat dipastikan. Muat ulang label atau hubungi admin.';
  }
}

function invalid(): never { throw new Error('QR_INVALID_RESPONSE'); }
function validated<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  return parsed.success ? parsed.data : invalid();
}
function sameBatch(a: Summary, b: Summary) {
  return a.orderId === b.orderId && a.batchCode === b.batchCode && a.product === b.product && a.quantity === b.quantity && a.issuedAt === b.issuedAt;
}

export function createQrLabelService(ready: boolean, rpc: Rpc) {
  async function call(name: RpcName, args: Parameters<Rpc>[1]) {
    if (!ready) throw new Error('QR_LABEL_ADMIN_NOT_READY');
    const { data, error } = await rpc(name, args);
    if (error) throw new Error(error.message);
    return data;
  }
  async function tailor(tailorId: number, avatar: QrAvatar | null, issue: boolean) {
    if (!Number.isInteger(tailorId) || tailorId <= 0 || tailorId > 2_147_483_647 || (avatar !== null && !avatarSchema.safeParse(avatar).success)) {
      throw new Error('QR_INVALID_INPUT');
    }
    const result = validated(tailorLabel, await call('qr_tailor_label', { p_tailor_id: tailorId, p_avatar_key: avatar, p_issue: issue }));
    if (result.tailorId !== tailorId || (result.tailorCode === null) !== (result.avatarKey === null)
      || (result.token === null) !== (result.issuedAt === null) || (result.token && !result.tailorCode)
      || (result.tailorCode !== null && result.tailorCode !== `PNJ-${String(tailorId).padStart(2, '0')}`)
      || (avatar !== null && result.avatarKey !== avatar) || (issue && !result.token)) invalid();
    return result;
  }
  const readTailor = (tailorId: number) => tailor(tailorId, null, false);
  async function verifiedTailor(tailorId: number, avatar: QrAvatar | null, issue: boolean) {
    const result = await tailor(tailorId, avatar, issue);
    const verified = await readTailor(tailorId);
    if (result.tailorCode !== verified.tailorCode || result.avatarKey !== verified.avatarKey
      || result.token !== verified.token || result.issuedAt !== verified.issuedAt) invalid();
    return verified;
  }
  async function readBatch(orderId: string, issued?: Summary): Promise<QrBatch | null> {
    if (!id.safeParse(orderId).success) throw new Error('QR_INVALID_INPUT');
    const limit = 250;
    let summary = issued;
    let after = 0;
    const labels: QrProductLabel[] = [];
    const tokens = new Set<string>();
    do {
      const data = await call('qr_product_labels_get', { p_order_id: orderId, p_after_serial_no: after, p_limit: limit });
      if (data === null) return summary ? invalid() : null;
      const page = validated(batchPage, data);
      const nextSummary = { orderId: page.orderId, batchCode: page.batchCode, product: page.product, quantity: page.quantity, issuedAt: page.issuedAt };
      if (page.orderId !== orderId || (summary && !sameBatch(summary, nextSummary))) invalid();
      summary ??= nextSummary;
      const end = Math.min(after + limit, summary.quantity);
      if (page.labels.length !== end - after || page.nextAfterSerialNo !== (end < summary.quantity ? end : null)) invalid();
      for (const label of page.labels) {
        const expected = labels.length + 1;
        if (label.serialNo !== expected || label.serial !== `${summary.batchCode}-${String(expected).padStart(3, '0')}` || tokens.has(label.token)) invalid();
        tokens.add(label.token);
        labels.push(label);
      }
      after = end;
    } while (after < summary.quantity);
    return { ...summary, labels };
  }
  return {
    readTailor,
    saveTailorAvatar: (tailorId: number, avatar: QrAvatar) => verifiedTailor(tailorId, avatar, false),
    issueTailor: (tailorId: number) => verifiedTailor(tailorId, null, true),
    readBatch: (orderId: string) => readBatch(orderId),
    async issueBatch(orderId: string) {
      if (!id.safeParse(orderId).success) throw new Error('QR_INVALID_INPUT');
      const issued = validated(batchSummary, await call('qr_product_labels_issue', { p_order_id: orderId }));
      if (issued.orderId !== orderId) invalid();
      return await readBatch(orderId, issued) ?? invalid();
    },
  };
}
