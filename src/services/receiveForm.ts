import { supabase } from '@/lib/supabase';
import { randomUuid } from '@/lib/utils';
import { localProductionMediaEnabled, uploadLocalProductionMedia } from '@/services/localProductionMedia';

export interface ReceiveFormMaterial {
  material: string;
  unit: string;
  bomUnit: string;
  required: number | null;
  shipped: number | null;
  target: number | null;
  remaining: number | null;
  received: number;
}

export interface ReceiveFormLine {
  material: string;
  qty: number;
  unit: string;
  photoPath: string;
}

export interface ReceiveFormData {
  order: { id: string; product: string; productionCode: string; brand: string; stage: string | null; productId?: string; totalQuantity?: number };
  materials: ReceiveFormMaterial[];
  revision: number;
  complete: boolean;
  final: boolean;
  lastReceivedDate?: string | null;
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
  orderId: string;
  productionCode: string;
  product: string;
  brand: string;
  material: string;
  qty: number;
  unit: string;
  photoPath: string | null;
  picId: string | null;
  date: string | null;
  updatedAt: string | null;
}

export async function fetchReceiveQueue() {
  const { data, error } = await supabase.rpc('receive_warehouse_queue');
  if (error || !Array.isArray(data)) throw new Error('Antrean penerimaan tidak dapat dimuat.');
  return data as ReceiveFormData[];
}

export async function fetchReceiptHistory() {
  const { data, error } = await supabase.rpc('receive_warehouse_history');
  if (error || !Array.isArray(data)) throw new Error('Riwayat penerimaan tidak dapat dimuat.');
  return data as ReceiptHistoryLine[];
}

export async function fetchReceiveForm(token: string) {
  const { data, error } = await supabase.rpc('receive_form_public_get', { p_token: token });
  if (error || !data) throw new Error('Tautan form tidak valid atau sudah dicabut.');
  return data as ReceiveFormData;
}

export async function saveReceiveForm(token: string | undefined, input: ReceiveFormSaveInput) {
  const { data, error } = await supabase.rpc('receive_form_public_save', { p_token: token ?? null, p_input: input });
  if (error?.message === 'MATERIAL_NOT_RECEIVED') throw new Error('Material client belum lengkap.');
  if (error?.message === 'STALE_RECEIPT' || error?.message === 'STAGE_CHANGED') throw new Error('Penerimaan berubah. Muat ulang sebelum mencatat lagi.');
  if (error || data?.orderId !== input.orderId || data?.revision !== input.revision + 1 || data?.final !== input.final) {
    throw new Error('Penerimaan belum terkonfirmasi. Periksa akses, foto dan jumlah lalu coba lagi.');
  }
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
  const { error } = await supabase.storage.from('receive-proofs').upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error('Foto gagal diunggah.');
  return path;
}

export function receiveProofUrl(path: string): string {
  return supabase.storage.from('receive-proofs').getPublicUrl(path).data.publicUrl;
}
