import { supabase } from '@/lib/supabase';
import { compareWarehouseNumbers } from '@/lib/warehouseNumber';
import { randomUuid } from '@/lib/utils';
import { isLocalProductionMedia, loadLocalProductionMedia, localProductionMediaEnabled, uploadLocalProductionMedia } from '@/services/localProductionMedia';

export interface ReceiveFormMaterial {
  material: string;
  unit: string;
  bomUnit: string;
  required: number | null;
  shipped: number | null;
  target: number | null;
  remaining: number | null;
  received: number;
  photoPath?: string | null;
}

export interface ReceiveFormLine {
  material: string;
  qty: number;
  unit: string;
  photoPath: string;
}

export interface ReceiveFormEmployee {
  id: number;
  name: string;
}

export interface ReceiveFormData {
  order: { id: string; product: string; productionCode: string; brand: string; stage: string | null; productId?: string; totalQuantity?: number };
  materials: ReceiveFormMaterial[];
  /** Karyawan aktif dari Register Karyawan; hanya valid setelah akses/token lolos. */
  employees?: ReceiveFormEmployee[];
  /** PIC dan tanggal penerimaan tersimpan (organisasi lama/ringkasan). */
  picId?: string | null;
  /** Nama karyawan dari `picId`; data lama yang menyimpan nama langsung kembali apa adanya. */
  picName?: string | null;
  date?: string | null;
  revision: number;
  complete: boolean;
  final: boolean;
  lastReceivedDate?: string | null;
}

export interface ReceiveFormSaveResult {
  orderId: string;
  revision: string;
  final: boolean;
  complete: boolean;
  stage: string;
}

export interface ReceiveFormSaveInput {
  orderId: string;
  revision: number;
  actionKey: string;
  final: boolean;
  lines: ReceiveFormLine[];
  picId: string;
  date: string;
}

export interface ReceiptHistoryLine {
  receiptNo?: string | null;
  orderId: string;
  productionCode: string;
  product: string;
  brand: string;
  material: string;
  qty: number;
  unit: string;
  photoPath: string | null;
  picId: string | null;
  picName?: string | null;
  date: string | null;
  updatedAt: string | null;
}

/** Tanggal antrean/riwayat selalu ditampilkan dd/mm/yyyy. */
export function formatReceiveDate(value: string | null | undefined): string {
  if (!value) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

export async function fetchReceiveQueue() {
  const { data, error } = await supabase.rpc('receive_warehouse_queue');
  if (error || !Array.isArray(data)) throw new Error('Antrean penerimaan tidak dapat dimuat.');
  return data as ReceiveFormData[];
}

export async function fetchReceiptHistory() {
  const { data, error } = await supabase.rpc('receive_warehouse_history');
  if (error || !Array.isArray(data)) throw new Error('Riwayat penerimaan tidak dapat dimuat.');
  return (data as ReceiptHistoryLine[]).sort((a, b) => compareWarehouseNumbers('IN', a.receiptNo, b.receiptNo));
}

export async function fetchReceiveForm(token: string) {
  const { data, error } = await supabase.rpc('receive_form_public_get', { p_token: token });
  if (error || !data) throw new Error('Tautan form tidak valid atau sudah dicabut.');
  return data as ReceiveFormData;
}

/** Internal warehouse form for one order; includes active employees only. */
export async function fetchReceiveStage(orderId: string) {
  const { data, error } = await supabase.rpc('receive_stage_get', { p_order_id: orderId });
  if (error || !data) throw new Error('Penerimaan order tidak dapat dimuat.');
  if ((data as ReceiveFormData).order?.id !== orderId) throw new Error('Penerimaan order tidak dapat dimuat.');
  return data as ReceiveFormData;
}

/** Read-only progress for the embedded Receive step in the order card. */
export async function fetchReceiveProgress(orderId: string) {
  const { data, error } = await supabase.rpc('receive_progress_get', { p_order_id: orderId });
  if (error || !data) throw new Error('Material client tidak dapat dimuat.');
  if ((data as ReceiveFormData).order?.id !== orderId) throw new Error('Material client tidak dapat dimuat.');
  return data as ReceiveFormData;
}

const RECEIVE_CHANGED = 'konveksi:receive-changed';

function announceReceipt(orderId: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(RECEIVE_CHANGED, { detail: orderId }));
  try {
    const channel = new BroadcastChannel(RECEIVE_CHANGED);
    try { channel.postMessage(orderId); } finally { channel.close(); }
  } catch { /* Optional cross-tab hint; never fail an already confirmed save. */ }
}

/** Notifications invalidate reads only. Other devices are covered by visible-page polling. */
export function watchReceipts(matches: (id: string) => boolean, refresh: () => void, interval: number) {
  const check = () => { if (!document.hidden) refresh(); };
  const changed = (event: Event) => { if (matches((event as CustomEvent<string>).detail)) check(); };
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(RECEIVE_CHANGED);
    channel.onmessage = ({ data }) => { if (typeof data === 'string' && matches(data)) check(); };
  } catch { /* Browser storage restrictions: keep focus and timer fallback. */ }
  window.addEventListener(RECEIVE_CHANGED, changed);
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);
  const timer = window.setInterval(check, interval);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener(RECEIVE_CHANGED, changed);
    window.removeEventListener('focus', check);
    document.removeEventListener('visibilitychange', check);
    channel?.close();
  };
}

export async function saveReceiveForm(token: string | undefined, input: ReceiveFormSaveInput): Promise<ReceiveFormSaveResult> {
  const { data, error } = await supabase.rpc('receive_form_public_save', { p_token: token ?? null, p_input: input });
  if (error?.message === 'MATERIAL_NOT_RECEIVED') throw new Error('Material client belum lengkap.');
  if (error?.message === 'INVALID_INPUT: picId') throw new Error('Pilih penerima dari daftar karyawan aktif.');
  if (error?.message === 'NOT_FOUND') throw new Error('Tautan form tidak valid atau sudah dicabut.');
  if (error?.message === 'STALE_RECEIPT' || error?.message === 'STAGE_CHANGED') throw new Error('Penerimaan berubah. Muat ulang sebelum mencatat lagi.');
  if (error || !data) throw new Error('Penerimaan belum terkonfirmasi. Periksa akses, foto dan jumlah lalu coba lagi.');
  const result = data as Partial<ReceiveFormSaveResult>;
  const revision = Number(result.revision);
  if (result.orderId !== input.orderId || !Number.isFinite(revision) || revision !== input.revision + 1
    || typeof result.final !== 'boolean' || typeof result.complete !== 'boolean'
    || typeof result.stage !== 'string') {
    throw new Error('Penerimaan belum terkonfirmasi. Periksa akses, foto dan jumlah lalu coba lagi.');
  }
  if (result.complete && result.stage !== 'PREPARE') {
    throw new Error('Penerimaan lengkap belum dipindahkan ke Prepare.');
  }
  announceReceipt(input.orderId);
  return { ...result, orderId: input.orderId, revision: String(revision), final: result.final, complete: result.complete, stage: result.stage };
}

export async function uploadReceiveProof(orderId: string, file: File, token?: string) {
  if (!file.size || file.size > 20 * 1024 * 1024) throw new Error('Pilih foto maksimal 20 MB.');
  if (localProductionMediaEnabled()) {
    const path = `${orderId}/local-${randomUuid()}.jpg`;
    await uploadLocalProductionMedia(path, file, token);
    return path;
  }
  const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as Record<string, string>)[file.type];
  if (!ext) throw new Error('Pilih JPG, PNG atau WebP.');
  const path = `${orderId}/${randomUuid()}.${ext}`;
  // 300,000 bytes encode to 400,000 base64 characters without intermediate padding.
  const partBytes = 300_000;
  const count = Math.ceil(file.size / partBytes);
  for (let index = 0; index < count; index++) {
    const part = file.slice(index * partBytes, (index + 1) * partBytes);
    const bytes = new Uint8Array(await part.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    const { data, error } = await supabase.rpc('receive_proof_part', {
      p_path: path, p_token: token ?? null, p_index: index, p_count: count,
      p_mime: file.type, p_part: btoa(binary),
    });
    if (error || data !== true) throw new Error('Foto gagal diunggah.');
  }
  return path;
}

export async function receiveProofUrl(path: string): Promise<string> {
  if (isLocalProductionMedia(path)) return loadLocalProductionMedia(path);
  const { data, error } = await supabase.rpc('receive_proof_read', { p_path: path });
  const header = typeof data === 'string' && /^data:(image\/(?:jpeg|png|webp));base64,/.exec(data);
  if (error || !header) throw new Error('Foto tidak dapat dimuat.');
  const binary = atob(data.slice(header[0].length));
  if (!binary.length) throw new Error('Foto tidak dapat dimuat.');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: header[1] }));
}
