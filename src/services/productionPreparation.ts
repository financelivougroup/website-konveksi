import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import type { ManualMarkerInput } from '@/lib/marker';

const text = z.string().refine(value => !!value.trim());
const uuid = z.string().uuid();
const integer = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const date = z.iso.date();
const item = z.strictObject({ ready: z.boolean(), picId: text.nullable(), date: date.nullable(), evidenceRef: text.nullable() })
  .refine(value => !value.ready || !!(value.picId && value.date && value.evidenceRef), 'Ready requires PIC, date and evidence');
export const readinessSchema = z.strictObject({ fabric: item, material: item, marker: item });
const composition = z.array(z.strictObject({ variationId: uuid, piecesPerLayer: integer.positive() })).nonempty()
  .refine(rows => new Set(rows.map(row => row.variationId)).size === rows.length);
const markerFields = {
  lengthMetres: z.number().positive().max(1000000), widthMetres: z.number().positive().max(1000000),
  layers: integer.positive(), allowanceMetres: z.number().nonnegative().max(1000000),
  wastePercent: z.number().nonnegative().lt(100), composition,
};
export const markerInputSchema = z.strictObject(markerFields);
const finalizedMarker = z.strictObject({ ...markerFields, grossLengthMetres: z.number().positive(),
  grossAreaSquareMetres: z.number().positive(), producedPieces: integer.positive(), metresPerPiece: z.number().positive(),
  finalizedBy: uuid, finalizedAt: z.iso.datetime({ offset: true }),
});
const snapshot = z.strictObject({
  source: z.strictObject({ clientId: text, requestId: uuid, attemptId: uuid, bomRevision: integer.positive() }),
  sampleCode: text, requestRevision: integer,
  materialSource: z.enum(['CLIENT', 'KONVEKSI']).nullable().default(null),
  lines: z.array(z.strictObject({ id: text, category: text.optional(), materialId: text, quantity: z.number().positive().nullable().optional(), unit: text })).nonempty(),
  confirmation: z.strictObject({ recordedBy: uuid, recordedAt: z.iso.datetime({ offset: true }), clientReportedDate: date, note: z.string(), evidenceRef: z.string().nullable() }),
});
export const preparationSchema = z.strictObject({
  orderId: text, revision: integer, snapshot: snapshot.nullable(), readiness: readinessSchema.nullable(), marker: finalizedMarker.nullable(),
  plans: z.array(z.strictObject({ variationId: uuid, color: z.string().nullable(), size: z.string().nullable(), plannedQuantity: integer.nullable() }))
    .refine(rows => new Set(rows.map(row => row.variationId)).size === rows.length),
});
export type ProductionPreparation = z.infer<typeof preparationSchema>;
export type PreparationMarker = z.infer<typeof markerInputSchema>;
const saveSchema = z.strictObject({ orderId: text, expectedRevision: integer, readiness: readinessSchema, marker: markerInputSchema.nullable() });
export type SavePreparationInput = z.infer<typeof saveSchema>;

/** Editor vocabulary is deliberately mapped; never send allowanceMetresPerLayer to SQL. */
export function markerToPayload(value: ManualMarkerInput): PreparationMarker {
  return markerInputSchema.parse({ lengthMetres: value.lengthMetres, widthMetres: value.widthMetres,
    layers: value.layers, allowanceMetres: value.allowanceMetresPerLayer, wastePercent: value.wastePercent,
    composition: value.composition.map(row => ({ variationId: row.variationId, piecesPerLayer: row.piecesPerLayer })) });
}
export function markerToEditor(value: PreparationMarker): ManualMarkerInput {
  return { lengthMetres: value.lengthMetres, widthMetres: value.widthMetres, layers: value.layers,
    allowanceMetresPerLayer: value.allowanceMetres, wastePercent: value.wastePercent,
    composition: value.composition.map(row => ({ ...row })) };
}
async function call(name: string, input: object): Promise<ProductionPreparation> {
  const { data, error } = await supabase.rpc(name, { p_input: input });
  if (error) throw error;
  return preparationSchema.parse(data);
}
export async function get(orderId: string): Promise<ProductionPreparation> {
  text.parse(orderId);
  const data = await call('production_preparation_get', { orderId });
  if (data.orderId !== orderId) throw new Error('Preparation response target mismatch');
  return data;
}
export async function save(input: SavePreparationInput): Promise<ProductionPreparation> {
  const payload = saveSchema.parse(input);
  const receipt = await call('production_preparation_save', payload);
  if (receipt.orderId !== input.orderId || receipt.revision !== input.expectedRevision + 1) throw new Error('Preparation save target/revision mismatch; reload before retry');
  const latest = await get(input.orderId);
  if (latest.revision !== receipt.revision || JSON.stringify(latest) !== JSON.stringify(receipt)) {
    throw new Error('Preparation changed during readback; reload before retry');
  }
  return latest;
}
