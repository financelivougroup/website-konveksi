import { z } from 'zod';
import { supabase } from '@/lib/supabase';

const id = z.uuid();
const time = z.iso.datetime({ offset: true });
const date = z.iso.date();
const count = z.int().nonnegative();
const text = z.string().nullable().transform(value => value ?? '');
const bank = z.enum(['BCA', 'BRI']);
const direction = z.enum(['DEBIT', 'CREDIT']);
const kind = z.enum(['EXPENSE', 'TOPUP', 'INVOICE_PAYMENT']);
const transaction = z.object({ refId: z.string().min(1), date, title: text, subtitle: text, amount: z.number() });
const match = transaction.extend({ id, kind, matchedBy: z.string(), matchedAt: time });
const candidate = transaction.extend({ kind, direction });
const pending = transaction.extend({ requestNo: text, stage: z.enum(['REVIEW', 'PAYMENT', 'RECEIVE', 'FINANCE']) });
const candidates = z.object({ items: candidate.array(), pending: pending.array() });
const fields = {
  pending: z.boolean(), description: z.string(), branch: z.string().nullable(), amount: z.number().positive(),
  direction, balance: z.number().nullable(),
};
const mutation = z.object({
  ...fields, id, bank, accountNo: z.string(), date, sourceFile: z.string(), importedBy: z.string(), importedAt: time,
  status: z.enum(['UNMATCHED', 'RECONCILED', 'IGNORED']), ignoredBy: z.string().nullable(), ignoredAt: time.nullable(), matches: match.array(),
});
const list = z.object({ items: mutation.array(), truncated: z.boolean() });
const row = z.object({ ...fields, date: date.nullable(), raw: z.record(z.string(), z.string()) })
  .refine(value => value.pending === (value.date === null));
const input = z.object({ bank, accountNo: z.string().trim().regex(/^\d*$/), fileName: z.string().trim().min(1), rows: row.array().min(1).max(5000) });
const summary = z.object({ total: count, inserted: count, duplicate: count, settled: count });

export type Mutation = z.infer<typeof mutation>;
export type MutationMatch = z.infer<typeof match>;
export type MutationStatus = Mutation['status'];
export type MatchKind = MutationMatch['kind'];
export type ReconcileCandidates = z.infer<typeof candidates>;
export type ReconcileCandidate = z.infer<typeof candidate>;
export type PendingCandidate = z.infer<typeof pending>;
export type MutationImportInput = z.input<typeof input>;
export type MutationImportResult = z.infer<typeof summary>;
export type MutationList = z.infer<typeof list>;
export type { MutationBank, MutationDirection, MutationRow } from '@/lib/bankMutationParser';

const messages: Record<string, string> = {
  NOT_FOUND: 'Data tidak ditemukan. Muat ulang halaman.', DASHBOARD_ACCESS_DENIED: 'Tidak ada akses untuk tindakan ini.',
  ALREADY_MATCHED: 'Transaksi ini sudah dicocokkan dengan mutasi lain.', DIRECTION_MISMATCH: 'Arah uang mutasi dan transaksi berbeda.',
  NOT_RECONCILABLE: 'Transaksi ini tidak bisa dicocokkan dengan mutasi bank.', MUTATION_IGNORED: 'Mutasi ini ditandai Abaikan. Batalkan tandanya dulu.',
  MUTATION_MATCHED: 'Mutasi ini sudah dicocokkan. Lepas pasangannya dulu.',
};
const labels: Record<string, string> = { accountNo: 'No. Rekening', rows: 'baris mutasi', fileName: 'nama berkas', bank: 'bank', from: 'tanggal awal', to: 'tanggal akhir' };
function failure(code: string, message: string) {
  return { data: null, error: Object.assign(new Error(message), { code }) } as const;
}
function invalid(field: string) {
  return failure('INVALID_INPUT', `Periksa ${labels[field] ?? 'data yang dikirim'}.`);
}
async function rpc<T>(name: string, schema: z.ZodType<T>, args?: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    const [code, field] = error.message.split(/:\s*/, 2);
    if (code === 'INVALID_INPUT') return invalid(field);
    return Object.hasOwn(messages, code) ? failure(code, messages[code]) : { data: null, error } as const;
  }
  const parsed = schema.safeParse(data);
  return parsed.success ? { data: parsed.data, error: null } as const : failure('INVALID_RESPONSE', 'Jawaban server tidak terbaca. Muat ulang halaman.');
}

export async function bankMutationImport(value: MutationImportInput) {
  const parsed = input.safeParse(value);
  if (!parsed.success) return invalid(String(parsed.error.issues[0].path[0]));
  return rpc('bank_mutation_import', summary, { p_input: parsed.data });
}
export function bankMutationList({ from = null, to = null }: { from?: string | null; to?: string | null } = {}) {
  return rpc('bank_mutation_list', list, { p_input: { from, to } });
}
export function bankReconcileCandidates() { return rpc('bank_reconcile_candidates', candidates); }
export function bankMutationMatch(mutationId: string, kind: MatchKind, refId: string) {
  return rpc('bank_mutation_match', mutation, { p_mutation: mutationId, p_kind: kind, p_ref: refId });
}
export function bankMutationUnmatch(matchId: string) {
  return rpc('bank_mutation_unmatch', mutation, { p_match: matchId });
}
export function bankMutationIgnore(ids: string[], ignored: boolean) {
  return rpc('bank_mutation_ignore', count, { p_ids: ids, p_ignored: ignored });
}
export {
  bankMutationImport as importMutations, bankMutationList as listMutations, bankReconcileCandidates as readCandidates,
  bankMutationMatch as matchMutation, bankMutationUnmatch as unmatchMutation, bankMutationIgnore as ignoreMutations,
};
