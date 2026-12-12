import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import type { SamplingResult } from '@/services/sampling';

const uuid = z.uuid();
const clientId = z.string().regex(/^(0|[1-9][0-9]*|-[1-9][0-9]*)$/).refine(value => {
  const n = BigInt(value); return n >= -9223372036854775808n && n <= 9223372036854775807n;
});
const amount = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const code = z.string().trim().min(1);
const item = z.strictObject({ attemptId: uuid, requestId: uuid, sampleCode: code, amountRupiah: amount });
const invoiceSchema = z.strictObject({
  id: uuid, invoiceCode: code, clientId, totalRupiah: amount, issuedBy: uuid,
  issuedAt: z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value))),
  items: z.array(item).min(1).max(500),
}).refine(value => new Set(value.items.map(i => i.attemptId)).size === value.items.length
  && value.items.reduce((sum, i) => sum + BigInt(i.amountRupiah), 0n) === BigInt(value.totalRupiah));
const candidate = z.strictObject({ attemptId: uuid, requestId: uuid, sampleCode: code, clientId,
  amountRupiah: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), billed: z.boolean(),
}).refine(value => value.billed ? value.amountRupiah > 0 : value.amountRupiah === 0);
const billingSchema = z.strictObject({ candidates: z.array(candidate), invoices: z.array(invoiceSchema) });
const issueSchema = z.strictObject({ actionKey: uuid, clientId, items: z.array(z.strictObject({ attemptId: uuid, amountRupiah: amount })).min(1).max(500) })
  .refine(value => new Set(value.items.map(i => i.attemptId)).size === value.items.length
    && value.items.reduce((sum, i) => sum + BigInt(i.amountRupiah), 0n) <= BigInt(Number.MAX_SAFE_INTEGER));
export type SamplingInvoice = z.infer<typeof invoiceSchema>;
export type SamplingBilling = z.infer<typeof billingSchema>;
export type IssueSamplingInvoiceInput = z.infer<typeof issueSchema>;
export class SamplingBillingContractError extends Error { readonly code = 'INVALID_RPC_RESPONSE'; }
export class SamplingBillingInputError extends Error { readonly code = 'INVALID_INPUT'; }
export class SamplingInvoiceReadbackError extends Error {
  readonly code = 'READBACK_UNAVAILABLE';
  readonly receipt: SamplingInvoice;
  readonly cause: unknown;
  constructor(receipt: SamplingInvoice, cause: unknown) {
    super('Invoice receipt received, but exact invoice readback is unavailable');
    this.receipt = receipt; this.cause = cause;
  }
}
function parse<T>(schema: z.ZodType<T>, value: unknown, input = false): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw input ? new SamplingBillingInputError(parsed.error.message) : new SamplingBillingContractError(parsed.error.message);
  return parsed.data;
}
function failure(error: unknown): { data: null; error: Error } { return { data: null, error: error instanceof Error ? error : new Error(String(error)) }; }
async function rpc<T>(name: string, payload: object, schema: z.ZodType<T>): Promise<SamplingResult<T>> {
  try {
    const { data, error } = await supabase.rpc(name, { p_input: payload });
    return error ? { data: null, error } : { data: parse(schema, data), error: null };
  } catch (error) { return failure(error); }
}
function sameInvoice(a: SamplingInvoice, b: SamplingInvoice): boolean {
  return a.id === b.id && a.invoiceCode === b.invoiceCode && a.clientId === b.clientId && a.totalRupiah === b.totalRupiah
    && a.issuedBy === b.issuedBy && a.issuedAt === b.issuedAt && a.items.length === b.items.length
    && a.items.every(i => b.items.some(j => j.attemptId === i.attemptId && j.requestId === i.requestId && j.sampleCode === i.sampleCode && j.amountRupiah === i.amountRupiah));
}
/** Request-scoped authoritative candidates; invoices can include other requests of the same client. */
export async function get(requestId: string): Promise<SamplingResult<SamplingBilling>> {
  try {
    const payload = parse(z.strictObject({ requestId: uuid }), { requestId }, true);
    const result = await rpc('sampling_billing_get', payload, billingSchema);
    if (result.error) return result;
    const { candidates, invoices } = result.data;
    if (new Set(candidates.map(c => c.attemptId)).size !== candidates.length || new Set(invoices.map(i => i.id)).size !== invoices.length
      || new Set(candidates.map(c => c.clientId)).size > 1
      || candidates.some(c => c.requestId !== requestId)
      || invoices.some(i => !i.items.some(x => x.requestId === requestId) || (candidates[0] && i.clientId !== candidates[0].clientId))
      || candidates.some(c => {
        const matches = invoices.flatMap(i => i.items).filter(i => i.attemptId === c.attemptId);
        return c.billed ? matches.length !== 1 || matches[0].requestId !== c.requestId || matches[0].sampleCode !== c.sampleCode || matches[0].amountRupiah !== c.amountRupiah : matches.length !== 0;
      }) || invoices.some(i => i.items.some(x => x.requestId === requestId && !candidates.some(c => c.attemptId === x.attemptId && c.billed)))) {
      throw new SamplingBillingContractError('Billing request/client/receipt mismatch');
    }
    return result;
  } catch (error) { return failure(error); }
}
export async function invoiceGet(invoiceId: string): Promise<SamplingResult<SamplingInvoice>> {
  try {
    const payload = parse(z.strictObject({ invoiceId: uuid }), { invoiceId }, true);
    const result = await rpc('sampling_invoice_get', payload, invoiceSchema);
    if (!result.error && result.data.id !== invoiceId) throw new SamplingBillingContractError('Invoice identity mismatch');
    return result;
  } catch (error) { return failure(error); }
}
/** Caller retains this exact input and key until resolved. Replay uses the same key, never a new invoice. */
export async function issue(input: IssueSamplingInvoiceInput): Promise<SamplingResult<SamplingInvoice>> {
  try {
    const payload = parse(issueSchema, input, true);
    const result = await rpc('sampling_invoice_issue', payload, invoiceSchema);
    if (result.error) return result;
    const receipt = result.data;
    if (receipt.clientId !== payload.clientId || receipt.items.length !== payload.items.length
      || !payload.items.every(i => receipt.items.some(j => j.attemptId === i.attemptId && j.amountRupiah === i.amountRupiah))) {
      throw new SamplingBillingContractError('Invoice issue receipt mismatch');
    }
    const exact = await invoiceGet(receipt.id);
    if (exact.error || !sameInvoice(receipt, exact.data)) return { data: null, error: new SamplingInvoiceReadbackError(receipt, exact.error ?? new SamplingBillingContractError('Invoice changed during readback')) };
    return exact;
  } catch (error) { return failure(error); }
}
