import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import type { MaterialSourcingSaveRow } from '@/services/productionOrders';

const text = z.string().trim().min(1);
const quantity = z.number().positive().max(Number.MAX_SAFE_INTEGER);
const row = z.strictObject({
  materialId: text, category: z.string(), unit: text, providedBy: z.enum(['CLIENT', 'KONVEKSI']),
  qtyPerPiece: quantity, variationColor: text.optional(),
  sizeRates: z.array(z.strictObject({ size: text, qtyPerPiece: quantity })).nonempty().optional(),
  shippedQty: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  shippedUnit: text.max(50).optional(),
}).refine(line => (line.shippedQty == null) === (line.shippedUnit == null)
  && (line.shippedQty == null || line.providedBy === 'CLIENT')
  && (!line.sizeRates || new Set(line.sizeRates.map(rate => rate.size.toUpperCase())).size === line.sizeRates.length));
const response = z.strictObject({
  orderId: text, revision: z.number().int().nonnegative(), editable: z.boolean(), rows: z.array(row),
});
export type PrepareBom = z.infer<typeof response>;

function parseBom(data: unknown, orderId: string): PrepareBom {
  const result = response.safeParse(data);
  if (!result.success || result.data.orderId !== orderId || ((result.data.editable || result.data.revision) && !result.data.rows.length)) {
    throw new Error('BOM Prepare tidak dapat diverifikasi.');
  }
  return result.data;
}

export async function fetchPrepareBom(orderId: string): Promise<PrepareBom> {
  const { data, error } = await supabase.rpc('production_prepare_bom_get', { p_order_id: orderId });
  if (error) throw new Error('Gagal memuat BOM Prepare.');
  return parseBom(data, orderId);
}

export async function savePrepareBom(orderId: string, revision: number, materials: MaterialSourcingSaveRow[]): Promise<PrepareBom> {
  // No price field crosses the Prepare RPC boundary, even for Konveksi supplies.
  const rows = materials.map(({ materialId, category, unit, providedBy, qtyPerPiece, variationColor, sizeRates, shippedQty, shippedUnit }) => ({
    materialId, category, unit, providedBy, qtyPerPiece, variationColor, sizeRates, shippedQty, shippedUnit,
  }));
  const input = response.omit({ editable: true }).extend({ rows: z.array(row).nonempty() }).safeParse({ orderId, revision, rows });
  if (!input.success) throw new Error('Periksa kembali material dan jumlah BOM Prepare.');
  const { data, error } = await supabase.rpc('production_prepare_bom_save', { p_input: input.data });
  if (error?.message === 'STALE_PREPARE_BOM') throw new Error('BOM sudah berubah. Buka ulang order.');
  if (error?.message === 'PREPARE_LOCKED') throw new Error('Tahap Prepare sudah terkunci.');
  if (error) throw new Error('Gagal menyimpan BOM Prepare.');
  const saved = parseBom(data, orderId);
  if (saved.revision !== revision + 1) throw new Error('Revisi BOM tidak sesuai. Buka ulang order.');
  if (rows.some(line => line.variationColor !== saved.rows.find(r => r.materialId === line.materialId)?.variationColor)) {
    throw new Error('Warna BOM tersimpan tidak sesuai. Buka ulang order.');
  }
  return saved;
}
