import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import { validateAttachment } from '@/lib/expenseApproval';

const id = z.uuid();
const accountId = z.string().min(1);
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const time = z.iso.datetime({ offset: true });
const text = z.string().nullable().transform(value => value ?? '');
const revision = z.int().nonnegative();
const status = z.enum(['SUBMITTED', 'APPROVED', 'PAID', 'RECEIVED', 'VALIDATED', 'REJECTED']);
const account = z.object({ id: accountId, name: z.string(), flow: z.string() });
const balance = z.object({
  id, accountId, period, endingBalance: z.int().nonnegative(), note: text, hasProof: z.boolean(),
  revision, recordedBy: z.string(), recordedAt: time,
});
const topup = z.object({
  id, requestNo: z.string(), accountId, period, amount: z.int().positive(), note: text, status, revision, balanceId: id,
  submittedById: id, submittedBy: z.string(), submittedAt: time,
  reviewedBy: z.string().nullable(), reviewedAt: time.nullable(), paidBy: z.string().nullable(), paidAt: time.nullable(), hasPaymentProof: z.boolean(),
  receivedBy: z.string().nullable(), receivedAt: time.nullable(), hasReceiptProof: z.boolean(), validatedBy: z.string().nullable(), validatedAt: time.nullable(),
  rejectedBy: z.string().nullable(), rejectedAt: time.nullable(), rejectionReason: z.string().nullable(), commentCount: z.int().nonnegative(),
});
const overview = z.object({
  accounts: account.array(), balances: balance.array(), topups: topup.array(),
  spend: z.array(z.object({ accountId, period, total: z.number(), count: z.int().nonnegative() })),
});
const movement = z.object({
  id: z.union([z.int(), z.string().min(1)]).transform(String), date: z.iso.date(), item: text, goods: text, vendor: text, note: text, amount: z.number(),
});
const comment = z.object({ id, body: z.string(), author: z.string(), createdAt: time });

export type CashOverview = z.infer<typeof overview>;
export type CashAccount = z.infer<typeof account>;
export type CashBalance = z.infer<typeof balance>;
export type CashTopup = z.infer<typeof topup>;
export type TopupStatus = CashTopup['status'];
export type CashMovement = z.infer<typeof movement>;
export type TopupComment = z.infer<typeof comment>;
export type CashFileKind = 'balance' | 'payment' | 'receipt';

const messages: Record<string, string> = {
  NOT_FOUND: 'Data tidak ditemukan. Muat ulang halaman.', STALE_STATE: 'Data sudah berubah. Muat ulang lalu coba lagi.',
  FORBIDDEN: 'Anda tidak dapat melakukan langkah ini.', DASHBOARD_ACCESS_DENIED: 'Tidak ada akses untuk tindakan ini.',
  PROOF_REQUIRED: 'Lampirkan bukti.', REASON_REQUIRED: 'Isi alasan penolakan.', INVALID_FILE: 'Lampiran tidak valid.',
  RECONCILED_LOCKED: 'Top up ini sudah direkonsiliasi. Lepas pasangannya dulu.', KPI_MONTH_FINAL: 'Bulan ini sudah dikunci Owner.',
};
const labels: Record<string, string> = {
  endingBalance: 'Saldo akhir', accountId: 'Dompet', period: 'Bulan', amount: 'Nominal', note: 'Catatan', balanceId: 'Saldo acuan', body: 'Komentar', proof: 'Bukti',
};
function failure(code: string, message: string) {
  return { data: null, error: Object.assign(new Error(message), { code }) } as const;
}
async function rpc<T>(name: string, schema: z.ZodType<T>, args?: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    const [code, field] = error.message.split(/:\s*/, 2);
    if (code === 'INVALID_INPUT') return failure(code, `Periksa ${labels[field] ?? (field || 'data yang diisi')}.`);
    return Object.hasOwn(messages, code) ? failure(code, messages[code]) : { data: null, error } as const;
  }
  const parsed = schema.safeParse(data);
  return parsed.success ? { data: parsed.data, error: null } as const : failure('INVALID_RESPONSE', 'Jawaban server tidak terbaca. Muat ulang halaman.');
}

function validFile(url: string) {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!match || match[2].length % 4) return false;
  const base64 = match[2];
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  try {
    validateAttachment({ type: match[1], size: base64.length / 4 * 3 - padding });
    return true;
  } catch { return false; }
}
const file = z.string().refine(validFile, 'Gunakan JPG, PNG, WebP atau PDF, maksimal 3 MB.');
const proof = z.object({ name: z.string().trim().min(1), dataUrl: file }).nullable();
const closeInput = z.object({ accountId, period, endingBalance: z.int().nonnegative(), note: z.string().trim(), proof, expectedRevision: revision.nullable() });
const submitInput = z.object({ actionKey: id, accountId, period, amount: z.int().positive(), note: z.string().trim(), balanceId: id });
const stepInput = z.object({ id, expectedStatus: status, expectedRevision: revision, action: z.enum(['advance', 'reject']), reason: z.string().trim().nullable(), proof });
export type CashProof = NonNullable<z.infer<typeof proof>>;
export type CashMonthCloseInput = z.input<typeof closeInput>;
export type CashTopupSubmitInput = z.input<typeof submitInput>;
export type CashTopupStepInput = z.input<typeof stepInput>;

function invalid(error: z.ZodError) {
  const issue = error.issues[0], key = String(issue.path[0]);
  return key === 'proof' ? failure('INVALID_FILE', 'Gunakan JPG, PNG, WebP atau PDF, maksimal 3 MB.') : failure('INVALID_INPUT', `Periksa ${labels[key] ?? 'data yang diisi'}.`);
}
export function cashOverview() { return rpc('cash_overview', overview); }
export function cashMovements(account: string, period: string) {
  return rpc('cash_movements', movement.array(), { p_account: account, p_period: period });
}
export async function cashMonthClose(input: CashMonthCloseInput) {
  const result = closeInput.safeParse(input);
  if (!result.success) return invalid(result.error);
  if (result.data.expectedRevision === null && !result.data.proof) return failure('PROOF_REQUIRED', messages.PROOF_REQUIRED);
  return rpc('cash_month_close', balance, { p_input: result.data });
}
export async function cashTopupSubmit(input: CashTopupSubmitInput) {
  const result = submitInput.safeParse(input);
  if (!result.success) return invalid(result.error);
  return rpc('cash_topup_submit', topup, { p_input: result.data });
}
export async function cashTopupStep(input: CashTopupStepInput) {
  const reject = input.action === 'reject';
  const needsProof = !reject && (input.expectedStatus === 'APPROVED' || input.expectedStatus === 'PAID');
  const result = stepInput.safeParse({ ...input, reason: reject ? input.reason : null, proof: needsProof ? input.proof : null });
  if (!result.success) return invalid(result.error);
  if (reject && !result.data.reason) return failure('REASON_REQUIRED', messages.REASON_REQUIRED);
  if (needsProof && !result.data.proof) return failure('PROOF_REQUIRED', messages.PROOF_REQUIRED);
  return rpc('cash_topup_step', topup, { p_input: result.data });
}
export function cashFile(kind: CashFileKind, id: string) { return rpc('cash_file', file.nullable(), { p_kind: kind, p_id: id }); }
export function cashTopupComments(topup: string) { return rpc('cash_topup_comments', comment.array(), { p_topup: topup }); }
export async function cashTopupCommentAdd(topup: string, body: string) {
  const value = body.trim();
  if (!value || [...value].length > 2000) return failure('INVALID_INPUT', 'Isi komentar 1–2000 karakter.');
  return rpc('cash_topup_comment_add', comment, { p_topup: topup, p_body: value });
}

export {
  cashOverview as readCash, cashMovements as readMovements, cashMonthClose as closeMonth, cashTopupSubmit as submitTopup,
  cashTopupStep as stepTopup, cashFile as readCashFile, cashTopupComments as listTopupComments, cashTopupCommentAdd as addTopupComment,
};
