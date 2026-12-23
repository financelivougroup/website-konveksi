import { supabase } from '@/lib/supabase';
import { validateAttachment, type ApprovalStage } from '@/lib/expenseApproval';

export interface ApprovalPayload {
  invoice_number?: string | null;
  entry_date: string; category_id: number | null; item_id: number | null;
  type_name: string; main_category_name: string; sub_category_name: string; item_name: string; category_path: string;
  vendor_id: number | null; staff_id: number | null; vendor_name: string; nama_barang: string; note: string; pic: string;
  quantity: number; unit_price: number; shipping_admin: number; discount_cashback: number; flow_transaction: string;
  material_type?: 'MATERIAL' | 'NON_MATERIAL' | null;
  unit?: string | null; conversion_factor?: number | null;
  conversion_unit?: string | null; converted_qty?: number | null;
}
interface RequestData {
  id: string; payload: ApprovalPayload; transactionType: 'Expense' | 'Procurement'; paymentType: string;
}
export interface ExpenseApproval extends RequestData {
  requestNo: string | null;
  revision: number;
  history?: Array<{ at: string; from: string; to: string; actor: string; reason?: string; changed?: string[] }>;
  receiptOnly?: boolean;
  stage: ApprovalStage; createdAt: string; createdBy: string; creatorId: string;
  expenseId: number | null; invoiceName: string | null; paymentName: string | null; reason: string | null;
  receiveName: string | null; receiveDate: string | null;
}

const messages: Record<string, string> = {
  STALE_STAGE: 'Tahap telah berubah. Tutup dan muat ulang daftar.', INVOICE_REQUIRED: 'Lampirkan invoice.',
  PAYMENT_REQUIRED: 'Lampirkan bukti pembayaran.', RECEIVE_PROOF_REQUIRED: 'Lampirkan Bukti Barang.',
  RECEIVE_DATE_REQUIRED: 'Isi Tanggal Diterima.', RECEIVE_PHOTO_REQUIRED: 'Lampirkan foto Bukti Barang.', FORBIDDEN: 'Anda tidak dapat melakukan aksi ini.',
  INVALID_INPUT: 'Periksa data transaksi dan lampiran.', INVALID_FILE: 'Lampiran tidak valid.',
  REQUEST_CONFLICT: 'Pengajuan sudah dikirim. Tutup lalu muat ulang daftar sebelum membuat pengajuan lain.',
};
async function rpc(name: string, args?: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    const code = Object.keys(messages).find(key => error.message.includes(key));
    throw new Error(code ? messages[code] : error.message);
  }
  return data;
}

async function attachment(file: File | null) {
  if (!file) return null;
  validateAttachment(file);
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reader.onabort = () => reject(new Error('Lampiran gagal dibaca.'));
    reader.readAsDataURL(file);
  });
  return { name: file.name, dataUrl };
}

export async function listApprovals(): Promise<ExpenseApproval[]> {
  const data = await rpc('expense_approval_list');
  if (!Array.isArray(data)) throw new Error('Daftar pengajuan tidak valid.');
  return data.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export async function submitApproval(input: RequestData, file: File | null) {
  const ok = await rpc('expense_approval_submit', {
    p_id: input.id, p_payload: input.payload, p_transaction_type: input.transactionType,
    p_payment_type: input.paymentType, p_invoice: await attachment(file),
  });
  if (ok !== true) throw new Error('Pengajuan belum terkonfirmasi.');
}

export async function stepApproval(row: ExpenseApproval, reason: string | null, file: File | null, receivedDate?: string | null) {
  if (reason !== null && !reason.trim()) throw new Error('Isi alasan penolakan.');
  const ok = await rpc('expense_approval_step_v2', {
    p_revision: row.revision,
    p_id: row.id, p_stage: row.stage, p_reject_reason: reason?.trim() ?? null,
    p_attachment: reason ? null : await attachment(file),
    p_received_date: reason ? null : receivedDate ?? null,
  });
  if (ok !== true) throw new Error('Perubahan belum terkonfirmasi.');
}

export async function downloadEvidence(row: ExpenseApproval, kind: 'invoice' | 'payment' | 'receive') {
  const url = await rpc('expense_approval_file', { p_id: row.id, p_kind: kind });
  if (typeof url !== 'string' || !/^data:(image\/(jpeg|webp|png)|application\/pdf);base64,/.test(url)) {
    throw new Error('Lampiran tidak tersedia.');
  }
  const link = document.createElement('a');
  link.href = url;
  link.download = (kind === 'invoice' ? row.invoiceName : kind === 'payment' ? row.paymentName : row.receiveName) || kind;
  link.click();
}
export async function sendBackApproval(row: ExpenseApproval, reason: string) {
  if (!reason.trim()) throw new Error('Isi alasan revisi.');
  const ok = await rpc('expense_approval_return', {
    p_id: row.id, p_revision: row.revision, p_reason: reason.trim(),
  });
  if (ok !== true) throw new Error('Pengembalian belum terkonfirmasi.');
}

export async function reviseApproval(row: ExpenseApproval, input: Omit<RequestData, 'id'>,
  invoice: File | null, payment: File | null, post: boolean) {
  const ok = await rpc('expense_approval_revise', {
    p_id: row.id, p_stage: row.stage, p_revision: row.revision,
    p_payload: input.payload, p_transaction_type: input.transactionType, p_payment_type: input.paymentType,
    p_invoice: await attachment(invoice), p_payment: await attachment(payment), p_post: post,
  });
  if (ok !== true) throw new Error('Perubahan belum terkonfirmasi.');
}