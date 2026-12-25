import { z } from 'zod';
import { supabase } from '@/lib/supabase';

const pageSchema = z.strictObject({ limit: z.int().min(1).max(200), offset: z.int().nonnegative() });
const balanceSchema = z.strictObject({
  orderId: z.string().nullable(), lotId: z.uuid(), material: z.string(), owner: z.string(), lot: z.string(), unit: z.string(),
  onHand: z.number(), reserved: z.number(), available: z.number(), wip: z.number(),
  waste: z.number(), consumed: z.number(),
});
const movementSchema = z.strictObject({
  actionKey: z.uuid(), lotId: z.uuid(), kind: z.string(), quantity: z.number(),
  orderId: z.string().nullable(), at: z.iso.datetime({ offset: true }), note: z.string().nullable(),
});
const countInput = z.strictObject({ id: z.uuid(), lotId: z.uuid(), expected: z.number().nonnegative(),
  actual: z.number().nonnegative(), reason: z.string().trim().min(1).max(1000) });
const decisionInput = z.strictObject({ id: z.uuid(), approve: z.boolean() });
const inventorySchema = z.strictObject({
  counts: z.array(countInput.extend({status: z.enum(['PENDING','APPROVED','REJECTED']), mine: z.boolean()})),
  requirements: z.array(z.strictObject({orderId: z.string(), material: z.string(), unit: z.string(),
    required: z.number().nullable(), bomUnit: z.string().nullable().optional(),
    stage: z.string().nullable().optional(), actual: z.number(), waste: z.number()})),
  balances: z.array(balanceSchema), movements: z.array(movementSchema), total: z.int().nonnegative(),
});
export type MaterialInventory = z.infer<typeof inventorySchema>;
export type MaterialBalance = z.infer<typeof balanceSchema>;
export type MaterialMovement = z.infer<typeof movementSchema>;
export type MaterialInventoryResult<T> = { data: T; error: null } | { data: null; error: Error | { message: string; code?: string } };
export class MaterialInventoryInputError extends Error { readonly code = 'INVALID_INPUT'; }
export class MaterialInventoryContractError extends Error { readonly code = 'INVALID_RPC_RESPONSE'; }
function parse<T>(schema: z.ZodType<T>, value: unknown, input = false): T {
  const result = schema.safeParse(value);
  if (!result.success) throw input ? new MaterialInventoryInputError(result.error.message) : new MaterialInventoryContractError(result.error.message);
  return result.data;
}
function failure(error: unknown): { data: null; error: Error } {
  return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
}

export async function read(input: z.infer<typeof pageSchema>): Promise<MaterialInventoryResult<MaterialInventory>> {
  try {
    const { limit, offset } = parse(pageSchema, input, true);
    const { data, error } = await supabase.rpc('material_inventory_read', { p_limit: limit, p_offset: offset });
    if (error) return { data: null, error };
    const inventory = parse(inventorySchema, data);
    if (inventory.movements.length > Math.min(limit, Math.max(0, inventory.total - offset))) {
      throw new MaterialInventoryContractError('Jumlah mutasi material tidak konsisten');
    }
    return { data: inventory, error: null };
  } catch (error) { return failure(error); }
}
const receiptSchema = z.strictObject({
  actionKey: z.uuid(), lotId: z.uuid(),
  kind: z.enum(['RESERVE', 'RELEASE', 'ISSUE', 'RETURN', 'WASTE', 'CONSUME', 'RETURN_CLIENT', 'ADJUST_IN', 'ADJUST_OUT']),
});
const moveSchema = receiptSchema.extend({
  quantity: z.number().positive(), orderId: z.string().nullable(), note: z.string().nullable(),
});
export type MaterialInventoryMoveInput = z.infer<typeof moveSchema>;
export type MaterialInventoryReceipt = z.infer<typeof receiptSchema>;

/** Keep the caller's action key; a lost response does not imply the movement failed. */
export async function move(input: MaterialInventoryMoveInput): Promise<MaterialInventoryResult<MaterialInventoryReceipt>> {
  try {
    const payload = parse(moveSchema, input, true);
    const { data, error } = await supabase.rpc('material_inventory_move', { p_input: payload });
    if (error) return { data: null, error };
    const receipt = parse(receiptSchema, data);
    if (receipt.actionKey !== payload.actionKey || receipt.lotId !== payload.lotId || receipt.kind !== payload.kind) {
      throw new MaterialInventoryContractError('Bukti mutasi material tidak cocok dengan permintaan');
    }
    return { data: receipt, error: null };
  } catch (error) { return failure(error); }
}
async function submitCount<T>(name: string, schema: z.ZodType<T>, input: T): Promise<MaterialInventoryResult<boolean>> {
  try {
    const { data, error } = await supabase.rpc(name, { p_input: parse(schema, input, true) });
    if (error) return { data: null, error };
    if (data !== true) throw new MaterialInventoryContractError('Stock opname belum terkonfirmasi.');
    return { data, error: null };
  } catch (error) { return failure(error); }
}
export const countStock = (input: z.infer<typeof countInput>) => submitCount('material_count_stock', countInput, input);
export const decideCount = (input: z.infer<typeof decisionInput>) => submitCount('material_decide_count', decisionInput, input);
