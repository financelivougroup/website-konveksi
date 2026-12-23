import { z } from 'zod';
import { supabase } from '@/lib/supabase';

const materialId = z.string().min(1).refine(value => value === value.trim(), 'Material ID tidak boleh diawali/diakhiri spasi');
const text = z.string().trim().min(1);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const unitPrice = z.number().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable();
const rowSchema = z.strictObject({
  id: z.uuid(), materialId, name: text, category: text, unit: text, active: z.boolean(), revision,
  unitPrice, priceSource: z.enum(['MANUAL', 'APPROVAL']).nullable(),
}).superRefine((row, context) => {
  if ((row.unitPrice === null) !== (row.priceSource === null)) context.addIssue({ code: 'custom', message: 'Harga dan sumber harga material tidak konsisten' });
});
const registerRowSchema = z.strictObject({
  id: z.uuid(),
  name: text,
  category: z.string(),
  unit: z.string().transform(value => value.trim() || '-').default('-'),
  qty: z.number().nonnegative(),
  totalValue: z.number().nonnegative(),
  avgPrice: z.number().nonnegative(),
  usedQty: z.number().nonnegative(),
  usedValue: z.number().nonnegative(),
  remainingQty: z.number(),
  remainingValue: z.number(),
});
const listInput = z.strictObject({ includeInactive: z.boolean() });
const saveInput = z.strictObject({
  id: z.uuid().nullable(), expectedRevision: revision.nullable(), materialId,
  name: text, category: text, unit: text, active: z.boolean(), unitPrice,
}).refine(value => (value.id === null) === (value.expectedRevision === null), 'Edit memerlukan expectedRevision; material baru memakai id/revision null');
export type MaterialCatalogRow = z.infer<typeof rowSchema>;
export type MaterialRegisterRow = z.infer<typeof registerRowSchema>;
export type MaterialCatalogSaveInput = z.infer<typeof saveInput>;
export type MaterialCatalogResult<T> = { data: T; error: null } | { data: null; error: Error | { message: string; code?: string } };
export class MaterialCatalogInputError extends Error { readonly code = 'INVALID_INPUT'; }
export class MaterialCatalogContractError extends Error { readonly code = 'INVALID_RPC_RESPONSE'; }
function parse<T>(schema: z.ZodType<T>, value: unknown, input = false): T {
  const result = schema.safeParse(value);
  if (!result.success) throw input ? new MaterialCatalogInputError(result.error.message) : new MaterialCatalogContractError(result.error.message);
  return result.data;
}
function failure(error: unknown): { data: null; error: Error } {
  return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
}
export async function list(input: { includeInactive: boolean }): Promise<MaterialCatalogResult<MaterialCatalogRow[]>> {
  try {
    const payload = parse(listInput, input, true);
    const { data, error } = await supabase.rpc('material_catalog_list', { p_input: payload });
    if (error) return { data: null, error };
    const rows = parse(z.array(rowSchema), data);
    if (new Set(rows.map(row => row.id)).size !== rows.length || new Set(rows.map(row => row.materialId)).size !== rows.length
      || (!payload.includeInactive && rows.some(row => !row.active))) throw new MaterialCatalogContractError('Daftar material tidak konsisten');
    return { data: rows, error: null };
  } catch (error) { return failure(error); }
}
/** Derived purchase ledger: one row per material name, aggregated from POSTED Material approvals. */
export async function listRegister(): Promise<MaterialCatalogResult<MaterialRegisterRow[]>> {
  try {
    const { data, error } = await supabase.rpc('material_register_list');
    if (error) return { data: null, error };
    const rows = parse(z.array(registerRowSchema), data);
    if (new Set(rows.map(row => row.id)).size !== rows.length) throw new MaterialCatalogContractError('Daftar register material tidak konsisten');
    return { data: rows, error: null };
  } catch (error) { return failure(error); }
}
/** Never automatically replay a write: a lost create response may already have persisted. */
export async function save(input: MaterialCatalogSaveInput): Promise<MaterialCatalogResult<MaterialCatalogRow>> {
  try {
    const payload = parse(saveInput, input, true);
    const { data, error } = await supabase.rpc('material_catalog_save', { p_input: payload });
    if (error) return { data: null, error };
    const row = parse(rowSchema, data);
    if ((payload.id !== null && (row.id !== payload.id || row.revision <= payload.expectedRevision!))
      || row.materialId !== payload.materialId || row.name !== payload.name || row.category !== payload.category
      || row.unit !== payload.unit || row.active !== payload.active
      || row.unitPrice !== payload.unitPrice
      || (payload.unitPrice === null ? row.priceSource !== null : row.priceSource !== 'MANUAL')) throw new MaterialCatalogContractError('Hasil simpan material tidak cocok dengan permintaan');
    return { data: row, error: null };
  } catch (error) { return failure(error); }
}
