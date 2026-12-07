import { supabase } from '@/lib/supabase';

export interface ReceiveFormMaterial {
  material: string;
  unit: string;
  qtyPerPiece: number;
}

export interface ReceiveFormLine {
  material: string;
  qty: number;
  unit: string;
  photoPath?: string | null;
}

export interface ReceiveFormData {
  order: { id: string; product: string; brand: string; stage: string | null };
  materials: ReceiveFormMaterial[];
  receipt: {
    lines: ReceiveFormLine[];
    picId: string | null;
    date: string | null;
    photoPath: string | null;
    updatedAt: string | null;
  };
}

/** Ambil (atau buat) token tautan form penerimaan untuk satu order. Butuh role tulis produksi. */
export async function getReceiveFormLink(orderId: string): Promise<{ data: { token: string } | null; error: Error | null }> {
  const { data, error } = await supabase.rpc('receive_form_link', { p_order_id: orderId });
  if (error) return { data: null, error };
  const parsed = data as { token?: string } | null;
  if (!parsed?.token) return { data: null, error: new Error('Token form penerimaan tidak diterima dari server') };
  return { data: { token: parsed.token }, error: null };
}

/** Isi form publik: dipakai halaman /terima/:token tanpa login. */
export async function fetchReceiveForm(token: string): Promise<{ data: ReceiveFormData | null; error: Error | null }> {
  const { data, error } = await supabase.rpc('receive_form_public_get', { p_token: token });
  if (error) return { data: null, error };
  return { data: data as ReceiveFormData, error: null };
}

export interface ReceiveFormSaveInput {
  lines: Array<{ material: string; qty: number; unit: string; photoPath?: string | null }>;
  picId: string | null;
  date: string | null;
}

export async function saveReceiveForm(token: string, input: ReceiveFormSaveInput): Promise<{ data: { orderId: string; count: number } | null; error: Error | null }> {
  const { data, error } = await supabase.rpc('receive_form_public_save', {
    p_token: token,
    p_input: { lines: input.lines, picId: input.picId, date: input.date },
  });
  if (error) return { data: null, error };
  return { data: data as { orderId: string; count: number }, error: null };
}

/** Tautan absolut yang bisa dibuka dari HP mana pun (tanpa login). */
export function receiveFormUrl(token: string): string {
  return `${window.location.origin}/terima/${token}`;
}

/** Unggah foto bukti penerimaan dari HP gudang (tanpa login) ke bucket publik `receive-proofs`. */
export async function uploadReceiveProof(orderId: string, file: File): Promise<{ path: string; url: string; error: Error | null }> {
  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, '_');
  const path = `${orderId}/${Date.now()}-${safeName}`;
  const { error } = await supabase.storage.from('receive-proofs').upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (error) return { path, url: '', error };
  return { path, url: receiveProofUrl(path), error: null };
}

/** URL publik foto bukti penerimaan yang disimpan di bucket `receive-proofs`. */
export function receiveProofUrl(path: string | null | undefined): string {
  if (!path) return '';
  return supabase.storage.from('receive-proofs').getPublicUrl(path).data.publicUrl;
}

export interface ReceiptHistoryLine {
  orderId: string;
  product: string;
  brand: string;
  stage: string | null;
  material: string;
  qty: number;
  unit: string;
  photoPath: string | null;
  picId: string | null;
  date: string | null;
  updatedAt: string | null;
}

/**
 * Riwayat penerimaan yang sudah tersimpan — termasuk order yang sudah pindah
 * stage, supaya catatan dari link form tetap terlihat di halaman Receive Barang.
 */
export async function fetchReceiptHistory(limit = 100): Promise<{ data: ReceiptHistoryLine[]; error: Error | null }> {
  const { data, error } = await supabase
    .from('production_orders')
    .select('id,product,brand,lifecycle_stage,material_receipt,material_receipt_pic_id,material_receipt_date,material_receipt_updated_at')
    .not('material_receipt', 'is', null)
    .order('material_receipt_updated_at', { ascending: false })
    .limit(limit);
  if (error) return { data: [], error };
  const rows: ReceiptHistoryLine[] = [];
  for (const order of data ?? []) {
    const lines = Array.isArray(order.material_receipt) ? order.material_receipt : [];
    for (const line of lines as Array<{ material?: string; qty?: number; unit?: string; photoPath?: string | null }>) {
      if (!line?.material) continue;
      rows.push({
        orderId: String(order.id),
        product: String(order.product ?? ''),
        brand: String(order.brand ?? ''),
        stage: (order.lifecycle_stage as string | null) ?? null,
        material: line.material,
        qty: Number(line.qty ?? 0),
        unit: line.unit ?? '',
        photoPath: line.photoPath ?? null,
        picId: (order.material_receipt_pic_id as string | null) ?? null,
        date: (order.material_receipt_date as string | null) ?? null,
        updatedAt: (order.material_receipt_updated_at as string | null) ?? null,
      });
    }
  }
  return { data: rows, error: null };
}
