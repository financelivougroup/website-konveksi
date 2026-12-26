import { z } from 'zod';

import { supabase } from '@/lib/supabase';
import {
  productPhotoUrl,
  removeProductPhotoByPath,
  uploadVariationPhoto,
} from '@/services/productPhotos';
import type {
  OrderEntryDetail,
  OrderPreparationMetadata,
  OrderEntryOverview,
  OrderEntrySaveInput,
  ProductionOrderVariation,
} from '@/types/pipeline';

/**
 * Menyisipkan URL publik yang diturunkan dari path.
 * RPC hanya mengembalikan path; URL publik dirangkai di klien supaya path
 * tetap satu-satunya sumber kebenaran di database.
 */
function withPhotoUrl<T extends { productPhotoPath?: string | null }>(row: T) {
  return { ...row, productPhotoUrl: productPhotoUrl(row.productPhotoPath) };
}

/**
 * Sama seperti withPhotoUrl, ditambah foto per variasi dan foto variasi pertama.
 *
 * Sengaja tidak memakai overload: bentuk kembaliannya dirakit dari
 * `Record<string, unknown>` hasil RPC, jadi tidak ada cara jujur untuk
 * menjanjikan `OrderEntryDetail` maupun `OrderEntryOverview` tanpa
 * mengarang-ngarang isinya. Pemanggil yang tahu bentuk pastinya menyempitkan
 * tipe sendiri.
 */
function withVariationPhotos(row: Record<string, unknown>) {
  const variations = (row.variations as ProductionOrderVariation[] | undefined)?.map(
    (variation) => ({ ...variation, photoUrl: productPhotoUrl(variation.photoPath) }),
  );

  return {
    ...withPhotoUrl(row),
    variationPhotoUrl: productPhotoUrl(row.variationPhotoPath as string | null | undefined),
    ...(variations ? { variations } : {}),
  };
}

export async function fetchAll(): Promise<{ data: OrderEntryOverview[] | null; error: Error | null }> {
  const { data, error } = await supabase.rpc('order_entry_list');
  if (error) return { data: null, error };
  const rows = ((data ?? []) as Record<string, unknown>[]).map(
    (row) => withVariationPhotos(row) as unknown as OrderEntryOverview,
  );
  return { data: rows, error: null };
}

/** The pricing projection does not depend on the availability of legacy preparation plans. */
export async function fetchOrderEntry(id: string): Promise<{ data: OrderEntryDetail | null; error: Error | null }> {
  const { data, error } = await supabase.rpc('order_entry_get', { p_order_id: id });
  if (error || !data) return { data: null, error };
  return { data: withVariationPhotos(data) as unknown as OrderEntryDetail, error: null };
}

export async function fetchById(id: string): Promise<{ data: OrderEntryDetail | null; error: Error | null }> {
  const { data: detail, error } = await fetchOrderEntry(id);
  if (!detail) return { data: null, error };
  const preparationResult = await supabase.rpc('production_preparation_get', { p_input: { orderId: id } });
  if (preparationResult.error) return { data: null, error: preparationResult.error };
  const preparation = preparationResult.data as OrderPreparationMetadata | null;
  if (!preparation || preparation.orderId !== id || !Array.isArray(preparation.plans)) {
    return { data: null, error: new Error('Invalid production preparation response') };
  }
  return { data: { ...detail, preparation, variations: detail.variations.map(variation => ({
    ...variation, plannedQuantity: preparation.plans.find(plan => plan.variationId === variation.id)?.plannedQuantity ?? null,
  })) }, error: null };
}

function savedOrderResponse(data: unknown): { data: OrderEntryDetail | null; error: Error | null } {
  if (!data || typeof data !== 'object' || !('id' in data) || typeof data.id !== 'string' || !data.id.trim()
    || !('variations' in data) || !Array.isArray(data.variations)) {
    return { data: null, error: new Error('Invalid production order save response; outcome unverified') };
  }
  return { data: withVariationPhotos(data as Record<string, unknown>) as unknown as OrderEntryDetail, error: null };
}

/** UUID v4 also works on HTTP origins where randomUUID is unavailable. */
function newActionKey(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Idempotency key for one order save; the shared helper above generates it. */
export function newSampleOrderActionKey(): string {
  return newActionKey();
}

/** Physical stages the server lifecycle RPCs may report; anything else is not evidence. */
const LIFECYCLE_STAGES = ['REQUEST', 'COSTING', 'RECEIVE', 'PREPARE', 'CUTTING', 'PROGRESS', 'DELIVERY', 'COMPLETED'] as const;

function isLifecycleStage(value: unknown): value is (typeof LIFECYCLE_STAGES)[number] {
  return typeof value === 'string' && (LIFECYCLE_STAGES as readonly string[]).includes(value);
}

/**
 * Explicit lifecycle stages per order id.
 *
 * Delivery is a read projection, never a raw transition target. Missing keys
 * fall back to local production evidence. A malformed payload is an error
 * rather than an empty map, because an empty map would silently move every
 * card back to its derived lane.
 */
export async function fetchLifecycleStages(): Promise<{ data: Record<string, string> | null; error: Error | null }> {
  const { data, error } = await supabase.rpc('production_lifecycle_states');
  if (error) return { data: null, error };
  if (data === null || typeof data !== 'object' || Array.isArray(data)
    || Object.prototype.toString.call(data) !== '[object Object]') {
    return { data: null, error: new Error('Invalid production lifecycle states response') };
  }
  const stages: Record<string, string> = {};
  for (const [orderId, stage] of Object.entries(data as Record<string, unknown>)) {
    if (!orderId.trim() || !isLifecycleStage(stage)) {
      return { data: null, error: new Error('Invalid production lifecycle states response') };
    }
    stages[orderId] = stage;
  }
  return { data: stages, error: null };
}

/** Targets this board offers; the server still owns the ordered-transition gate. */
const ADVANCE_TARGETS = ['COSTING', 'RECEIVE', 'PREPARE', 'CUTTING'] as const;
export type AdvanceLifecycleTarget = (typeof ADVANCE_TARGETS)[number];

export interface AdvanceLifecycleInput {
  orderId: string;
  target: AdvanceLifecycleTarget;
  /** Optimistic concurrency: the stage the caller saw when it decided to advance. */
  expectedStage?: string;
}

/**
 * Advance one order through the deployed server lifecycle.
 *
 * The server owns the gate (`production_require_write`, complete Qty Planning,
 * preparation readiness). This wrapper only forwards raw input, so a refusal
 * reaches the caller as the server message instead of being mistaken for
 * success. The action key is generated with the same getRandomValues UUID
 * helper used by order saves, so a retry is idempotent per attempt.
 */
export async function advanceLifecycle(
  input: AdvanceLifecycleInput,
): Promise<{ data: { stage: string } | null; error: Error | null }> {
  const orderId = input.orderId?.trim();
  if (!orderId) return { data: null, error: new Error('Order id wajib diisi untuk memindahkan tahap') };
  if (!(ADVANCE_TARGETS as readonly string[]).includes(input.target)) {
    return { data: null, error: new Error('Tahap tujuan lifecycle tidak dikenal') };
  }
  if (input.expectedStage !== undefined && (input.expectedStage === 'DELIVERY' || !isLifecycleStage(input.expectedStage))) {
    return { data: null, error: new Error('Tahap asal lifecycle tidak dikenal') };
  }
  const { data, error } = await supabase.rpc('production_lifecycle_advance', {
    p_input: {
      actionKey: newActionKey(),
      orderId,
      target: input.target,
      ...(input.expectedStage ? { expectedStage: input.expectedStage } : {}),
    },
  });
  if (error) return { data: null, error };
  const stage = (data as { stage?: unknown } | null)?.stage;
  if (stage === 'DELIVERY' || !isLifecycleStage(stage)) {
    return { data: null, error: new Error('Invalid production lifecycle advance response; outcome unverified') };
  }
  return { data: { stage }, error: null };
}

/** One material the client actually sent, as recorded in the Request step. */
export interface MaterialReceiptLine {
  material: string;
  qty: number;
  unit: string;
  /** Foto bukti per baris material (opsional); path R2 relatif. */
  photoPath?: string | null;
}

/** Server receipt for `production_material_receipt_get` / `..._save`. */
export interface ProductionMaterialReceipt {
  orderId: string;
  lines: MaterialReceiptLine[];
  photoPath: string | null;
  /** PIC yang menerima material (id register penjahit / karyawan). */
  picId: string | null;
  /** Tanggal material diterima, format YYYY-MM-DD. */
  date: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface MaterialReceiptSaveInput {
  orderId: string;
  lines: MaterialReceiptLine[];
  photoPath: string | null;
  picId?: string | null;
  date?: string | null;
}

function receiptLine(value: unknown): MaterialReceiptLine {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid production material receipt response: line');
  }
  const row = value as Record<string, unknown>;
  if (typeof row.material !== 'string' || !row.material.trim()) {
    throw new Error('Invalid production material receipt response: material');
  }
  if (typeof row.qty !== 'number' || !Number.isFinite(row.qty) || row.qty <= 0 || row.qty > Number.MAX_SAFE_INTEGER) {
    throw new Error('Invalid production material receipt response: qty');
  }
  if (typeof row.unit !== 'string' || !row.unit.trim()) {
    throw new Error('Invalid production material receipt response: unit');
  }
  const line: MaterialReceiptLine = { material: row.material.trim(), qty: row.qty, unit: row.unit.trim() };
  if (typeof row.photoPath === 'string' && row.photoPath.trim()) line.photoPath = row.photoPath.trim();
  return line;
}

/** Reject safe-path violations rather than handing them to the storage layer. */
function receiptPhotoPath(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Invalid production material receipt response: photoPath');
  }
  const path = value.trim();
  if (path.startsWith('/') || path.includes('\\') || path.split('/').some(segment => segment === '..' || !segment)) {
    throw new Error('Invalid production material receipt response: photoPath');
  }
  return path;
}

/**
 * Validate one receipt payload from the deployed RPC.
 *
 * A payload for another order is an error, not "empty receipt": it would let a
 * late response overwrite the wrong order's rows in the dialog.
 */
export function parseMaterialReceipt(data: unknown, expectedOrderId: string): ProductionMaterialReceipt {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid production material receipt response');
  }
  const row = data as Record<string, unknown>;
  if (typeof row.orderId !== 'string' || row.orderId !== expectedOrderId) {
    throw new Error('Invalid production material receipt response: orderId');
  }
  if (!Array.isArray(row.lines)) {
    throw new Error('Invalid production material receipt response: lines');
  }
  const lines = row.lines.map(receiptLine);
  if (!('photoPath' in row)) {
    throw new Error('Invalid production material receipt response: photoPath');
  }
  if (!('picId' in row) || (row.picId !== null && typeof row.picId !== 'string')) {
    throw new Error('Invalid production material receipt response: picId');
  }
  if (!('date' in row) || (row.date !== null && typeof row.date !== 'string')) {
    throw new Error('Invalid production material receipt response: date');
  }
  if (!('updatedBy' in row) || (row.updatedBy !== null && typeof row.updatedBy !== 'string')) {
    throw new Error('Invalid production material receipt response: updatedBy');
  }
  if (!('updatedAt' in row) || (row.updatedAt !== null && typeof row.updatedAt !== 'string')) {
    throw new Error('Invalid production material receipt response: updatedAt');
  }
  return {
    orderId: row.orderId,
    lines,
    photoPath: receiptPhotoPath(row.photoPath),
    picId: (row.picId as string | null) ?? null,
    date: (row.date as string | null) ?? null,
    updatedBy: (row.updatedBy as string | null) ?? null,
    updatedAt: (row.updatedAt as string | null) ?? null,
  };
}

function localReceiptLines(lines: readonly MaterialReceiptLine[]): MaterialReceiptLine[] {
  return lines.map((line, index) => {
    const material = typeof line.material === 'string' ? line.material.trim() : '';
    if (!material) throw new Error(`Material baris ${index + 1} wajib diisi`);
    if (typeof line.qty !== 'number' || !Number.isFinite(line.qty) || line.qty <= 0 || line.qty > Number.MAX_SAFE_INTEGER) {
      throw new Error(`Qty baris ${index + 1} harus angka lebih dari 0`);
    }
    const unit = typeof line.unit === 'string' ? line.unit.trim() : '';
    if (!unit) throw new Error(`Satuan baris ${index + 1} wajib diisi`);
    // Foto bukti per baris ikut dikirim bila ada; server yang memvalidasi
    // path-nya, jadi path sendiri tidak dikarang di sini.
    let photoPath: string | null = null;
    try {
      photoPath = receiptPhotoPath(line.photoPath);
    } catch {
      throw new Error(`Path foto baris ${index + 1} tidak valid`);
    }
    return photoPath ? { material, qty: line.qty, unit, photoPath } : { material, qty: line.qty, unit };
  });
}

/**
 * Read the material receipt recorded while the order was still in Request.
 *
 * `null` from the RPC means "no receipt yet" and is normalised to empty rows;
 * any other shape must match the documented contract exactly.
 */
export async function fetchMaterialReceipt(
  orderId: string,
): Promise<{ data: ProductionMaterialReceipt | null; error: Error | null }> {
  const id = orderId?.trim();
  if (!id) return { data: null, error: new Error('Order id wajib diisi untuk memuat penerimaan material') };
  const { data, error } = await supabase.rpc('production_material_receipt_get', { p_order_id: id });
  if (error) return { data: null, error };
  if (data === null) {
    return { data: { orderId: id, lines: [], photoPath: null, picId: null, date: null, updatedBy: null, updatedAt: null }, error: null };
  }
  try {
    return { data: parseMaterialReceipt(data, id), error: null };
  } catch (failure) {
    return { data: null, error: failure instanceof Error ? failure : new Error(String(failure)) };
  }
}

/**
 * Persist the Request-stage material receipt.
 *
 * Payload keys are exactly `{orderId, lines, photoPath}` as required by
 * `production_material_receipt_save`; the server owns the role and lifecycle
 * gate, and its refusal is returned unchanged so the dialog can show it.
 * Empty rows and a null photo are valid (a client may send nothing yet).
 */
export async function saveMaterialReceipt(
  input: MaterialReceiptSaveInput,
): Promise<{ data: ProductionMaterialReceipt | null; error: Error | null }> {
  const orderId = input?.orderId?.trim();
  if (!orderId) return { data: null, error: new Error('Order id wajib diisi untuk menyimpan penerimaan material') };
  if (!Array.isArray(input.lines)) return { data: null, error: new Error('Daftar material client tidak valid') };
  let lines: MaterialReceiptLine[];
  let photoPath: string | null;
  try {
    lines = localReceiptLines(input.lines);
    photoPath = receiptPhotoPath(input.photoPath);
  } catch (failure) {
    return { data: null, error: failure instanceof Error ? failure : new Error(String(failure)) };
  }

  const picId = typeof input.picId === 'string' && input.picId.trim() ? input.picId.trim() : null;
  const date = typeof input.date === 'string' && input.date.trim() ? input.date.trim() : null;
  if (date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { data: null, error: new Error('Tanggal diterima tidak valid') };
  }

  const { data, error } = await supabase.rpc('production_material_receipt_save', {
    p_input: { orderId, lines, photoPath, picId, date },
  });
  if (error) return { data: null, error };
  if (data === null || data === undefined) {
    return { data: { orderId, lines, photoPath, picId, date, updatedBy: null, updatedAt: null }, error: null };
  }
  const row = data as Record<string, unknown>;
  // Accept a minimal `{orderId}` acknowledgement; anything richer must validate.
  if (typeof row === 'object' && !Array.isArray(row) && row.orderId === orderId && !('lines' in row)) {
    return { data: { orderId, lines, photoPath, picId, date, updatedBy: null, updatedAt: null }, error: null };
  }
  try {
    return { data: parseMaterialReceipt(data, orderId), error: null };
  } catch (failure) {
    return {
      data: null,
      error: new Error(`${(failure as Error).message}; outcome unverified`),
    };
  }
}

/** One material line and who provides it, for the Request step. */
export type MaterialProvidedBy = 'CLIENT' | 'KONVEKSI';

export interface MaterialSourcingRow {
  materialId: string;
  category: string;
  unit: string;
  /**
   * Null for unsaved Request rows derived from the sample BOM: the Request
   * form must collect a positive rate instead of implying one.
   */
  qtyPerPiece: number | null;
  variationColor?: string;
  /** Exclusive rates, never added to the reference qtyPerPiece. */
  sizeRates?: { size: string; qtyPerPiece: number }[];
  /** Independent of BOM consumption and warehouse receipt; omitted as a pair. */
  shippedQty?: number;
  shippedUnit?: string;
  /** Null for unsaved Request rows: the supplier must be chosen explicitly. */
  providedBy: MaterialProvidedBy | null;
  /** Only meaningful for KONVEKSI; null means "not priced yet". */
  unitPrice: number | null;
}

/** Save payload rows are complete: positive rate and an explicit supplier. */
export interface MaterialSourcingSaveRow extends Omit<MaterialSourcingRow, 'qtyPerPiece' | 'providedBy'> {
  qtyPerPiece: number;
  providedBy: MaterialProvidedBy;
}

export interface ProductionMaterialSourcing {
  orderId: string;
  rows: MaterialSourcingRow[];
  /** False when the server derived rows from the BOM snapshot but nobody saved them. */
  saved: boolean;
}

export interface MaterialSourcingSaveInput {
  orderId: string;
  rows: MaterialSourcingSaveRow[];
}

const sourcingRowFields = {
  variationColor: z.string().trim().min(1, 'Pilih warna variasi').optional(),
  materialId: z.string().trim().min(1, 'Material wajib diisi'),
  category: z.string().trim(),
  unit: z.string().trim().min(1, 'Satuan material wajib diisi'),
  sizeRates: z.array(z.strictObject({
    size: z.string().trim().min(1),
    qtyPerPiece: z.number().positive().max(Number.MAX_SAFE_INTEGER),
  })).min(1).refine(rates => new Set(rates.map(r => r.size.toUpperCase())).size === rates.length, 'Size duplikat').optional(),
  shippedQty: z.number().nonnegative('Qty Kirim tidak boleh negatif').max(Number.MAX_SAFE_INTEGER).optional(),
  shippedUnit: z.string().trim().min(1, 'Satuan kirim wajib diisi').max(50).optional(),
  unitPrice: z.number().nonnegative('Harga satuan tidak boleh negatif').max(Number.MAX_SAFE_INTEGER).nullable(),
};

/** Read projection: REQUEST rows may carry null rate/supplier until saved. */
const sourcingReadRow = z.strictObject({
  ...sourcingRowFields,
  qtyPerPiece: z.number().positive('Qty per potong harus lebih dari 0').max(Number.MAX_SAFE_INTEGER).nullable(),
  providedBy: z.enum(['CLIENT', 'KONVEKSI']).nullable(),
});

/** Write payload keeps the existing strict shape and requires complete rows. */
const sourcingSaveRow = z.strictObject({
  ...sourcingRowFields,
  qtyPerPiece: z.number().positive('Qty per potong harus lebih dari 0').max(Number.MAX_SAFE_INTEGER),
  providedBy: z.enum(['CLIENT', 'KONVEKSI']),
});

function checkSourcingRows<T extends z.infer<typeof sourcingReadRow>>(
  rows: T[],
  context: { addIssue(issue: { code: 'custom'; path?: (string | number)[]; message: string }): void },
) {
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    if ((row.shippedQty === undefined) !== (row.shippedUnit === undefined)) {
      context.addIssue({ code: 'custom', path: [index], message: 'Isi Qty Kirim beserta satuannya' });
    }
    if (seen.has(row.materialId)) {
      context.addIssue({ code: 'custom', path: [index, 'materialId'], message: `Material duplikat: ${row.materialId}` });
    }
    seen.add(row.materialId);
  });
}

/** Material ids identify one row each; duplicates would make receipts ambiguous. */
const sourcingReadRows = z.array(sourcingReadRow).superRefine((rows, context) => {
  checkSourcingRows(rows, context);
});

const sourcingSaveRows = z.array(sourcingSaveRow).min(1, 'Minimal satu material Request').superRefine((rows, context) => {
  checkSourcingRows(rows, context);
});

const sourcingResponse = z.strictObject({ orderId: z.string().min(1), rows: sourcingReadRows, saved: z.boolean() })
  .superRefine((value, context) => {
    if (value.saved && value.rows.some(row => row.qtyPerPiece == null || row.providedBy == null)) {
      context.addIssue({ code: 'custom', message: 'Saved material sourcing row requires a rate and supplier' });
    }
  });
const sourcingInput = z.strictObject({ orderId: z.string().trim().min(1, 'Order id wajib diisi'), rows: sourcingSaveRows });

function firstIssue(failure: z.ZodError): string {
  return failure.issues[0]?.message ?? 'Sumber material tidak valid';
}

/**
 * Read the per-material sourcing for one order.
 *
 * When nobody has saved it yet the server derives rows from the BOM snapshot
 * (fabric → CLIENT, everything else → KONVEKSI) and returns `saved: false`,
 * so the dialog can show the defaults without inventing them itself.
 */
export async function fetchMaterialSourcing(
  orderId: string,
): Promise<{ data: ProductionMaterialSourcing | null; error: Error | null }> {
  const id = orderId?.trim();
  if (!id) return { data: null, error: new Error('Order id wajib diisi untuk memuat sumber material') };
  const { data, error } = await supabase.rpc('production_material_sourcing_get', { p_order_id: id });
  if (error) return { data: null, error };
  const parsed = sourcingResponse.safeParse(data);
  if (!parsed.success) return { data: null, error: new Error('Invalid production material sourcing response') };
  if (parsed.data.orderId !== id) {
    return { data: null, error: new Error('Invalid production material sourcing response: orderId') };
  }
  return { data: parsed.data, error: null };
}

/**
 * Persist `{orderId, rows}` for `production_material_sourcing_save`.
 *
 * Keys are exactly the two the RPC documents. The server owns the role and
 * Request-stage gate and its refusal is returned unchanged, so the dialog can
 * print it verbatim instead of guessing at a reason.
 */
export async function saveMaterialSourcing(
  input: MaterialSourcingSaveInput,
): Promise<{ data: ProductionMaterialSourcing | null; error: Error | null }> {
  const parsed = sourcingInput.safeParse(input);
  if (!parsed.success) return { data: null, error: new Error(firstIssue(parsed.error)) };
  const payload = { orderId: parsed.data.orderId, rows: parsed.data.rows };

  const { data, error } = await supabase.rpc('production_material_sourcing_save', { p_input: payload });
  if (error) return { data: null, error };

  const full = sourcingResponse.safeParse(data);
  if (full.success) {
    if (full.data.orderId !== payload.orderId) {
      return { data: null, error: new Error('Invalid production material sourcing response: orderId') };
    }
    if (payload.rows.some(row => row.variationColor !== full.data.rows.find(r => r.materialId === row.materialId)?.variationColor)) {
      return { data: null, error: new Error('Warna material tersimpan tidak sesuai. Buka ulang order.') };
    }
    return { data: full.data, error: null };
  }
  // A minimal `{orderId}` acknowledgement is accepted; anything else is not proof.
  if (data && typeof data === 'object' && !Array.isArray(data)
    && (data as Record<string, unknown>).orderId === payload.orderId
    && !('rows' in (data as Record<string, unknown>))) {
    return { data: { orderId: payload.orderId, rows: payload.rows, saved: true }, error: null };
  }
  return { data: null, error: new Error('Invalid production material sourcing response; outcome unverified') };
}

/** Status sisa kain per marker; PENDING legacy wajib dipilih sebelum submit. */
export type MarkerRemnantStatus = 'PENDING' | 'RETURNED' | 'KEPT';

/** Satu baris sisa kain per marker yang diikuti order (milik sendiri + bersama). */
export interface MarkerRemnantRow {
  markerId: string;
  color: string;
  workCode: string | null;
  ownerOrderId: string;
  isOwner: boolean;
  quantityM: number;
  status: MarkerRemnantStatus | null;
  photoPath: string | null;
  picId: string | null;
  date: string | null;
  notes: string | null;
}

export interface MarkerRemnants {
  orderId: string;
  rows: MarkerRemnantRow[];
}

export type MarkerRemnantSaveStatus = 'RETURNED' | 'KEPT';

export interface MarkerRemnantSaveRowInput {
  markerId: string;
  quantityM: number;
  status: MarkerRemnantSaveStatus;
  photoPath?: string | null;
  picId?: string | null;
  date?: string | null;
  notes?: string | null;
}

export interface MarkerRemnantsSaveInput {
  orderId: string;
  rows: readonly MarkerRemnantSaveRowInput[];
}

/** Path media harus relatif dan tidak boleh keluar dari prefix order. */
function remnantPhotoPathError(value: string | null): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !value.trim()) return 'Path foto sisa kain tidak valid';
  const path = value.trim();
  if (path.startsWith('/') || path.includes('\\') || path.split('/').some(segment => segment === '..' || !segment)) {
    return 'Path foto sisa kain tidak valid';
  }
  return null;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const remnantRowSchema = z.strictObject({
  markerId: z.string().trim().min(1, 'Marker sisa kain wajib diisi'),
  color: z.string().trim().min(1, 'Warna sisa kain wajib diisi'),
  workCode: z.string().trim().nullable().default(null).transform(value => (value ? value : null)),
  ownerOrderId: z.string().min(1),
  isOwner: z.boolean(),
  quantityM: z.number().finite('Sisa kain harus angka').nonnegative('Sisa kain tidak boleh negatif').max(Number.MAX_SAFE_INTEGER),
  status: z.enum(['PENDING', 'RETURNED', 'KEPT']).nullable().default(null),
  photoPath: z.string().trim().nullable().default(null).transform(value => (value ? value : null)),
  picId: z.union([z.string(), z.number()]).nullable().default(null).transform(value => (value == null ? null : String(value).trim() || null)),
  date: z.string().trim().nullable().default(null).transform(value => (value ? value : null)),
  notes: z.string().nullable().default(null).transform(value => (value && value.trim() ? value.trim() : null)),
});

/** Marker unik: satu marker hanya punya satu baris sisa kain. */
const remnantRowsResponseSchema = z.array(remnantRowSchema).superRefine((rows, context) => {
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    const photoIssue = remnantPhotoPathError(row.photoPath);
    if (photoIssue) context.addIssue({ code: 'custom', path: [index, 'photoPath'], message: photoIssue });
    if (seen.has(row.markerId)) {
      context.addIssue({ code: 'custom', path: [index, 'markerId'], message: `Marker sisa kain duplikat: ${row.markerId}` });
    }
    seen.add(row.markerId);
  });
});

const remnantInputRowSchema = z.strictObject({
  markerId: z.string().trim().min(1, 'Marker sisa kain wajib diisi')
    .regex(uuidPattern, 'Marker sisa kain tidak valid'),
  quantityM: z.number().finite('Sisa kain harus angka').nonnegative('Sisa kain tidak boleh negatif').max(Number.MAX_SAFE_INTEGER),
  status: z.enum(['RETURNED', 'KEPT'], { message: 'Status sisa kain wajib dipilih' }),
  photoPath: z.string().trim().nullable().optional().default(null).transform(value => (value ? value : null)),
  picId: z.union([z.string(), z.number()]).nullable().optional().default(null).transform(value => (value == null ? null : String(value).trim() || null)),
  date: z.string().trim().nullable().optional().default(null).transform(value => (value ? value : null)),
  notes: z.string().nullable().optional().default(null).transform(value => (value && value.trim() ? value.trim() : null)),
});

const remnantRowsInputSchema = z.array(remnantInputRowSchema).superRefine((rows, context) => {
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    const photoIssue = remnantPhotoPathError(row.photoPath);
    if (photoIssue) context.addIssue({ code: 'custom', path: [index, 'photoPath'], message: photoIssue });
    if (seen.has(row.markerId)) {
      context.addIssue({ code: 'custom', path: [index, 'markerId'], message: `Marker sisa kain duplikat: ${row.markerId}` });
    }
    seen.add(row.markerId);
  });
});

const remnantsResponse = z.strictObject({ orderId: z.string().min(1), rows: remnantRowsResponseSchema });
const remnantsInput = z.strictObject({
  orderId: z.string().trim().min(1, 'Order id wajib diisi'),
  rows: remnantRowsInputSchema,
});

/**
 * Read the fabric remnants for every marker this order follows (own + shared).
 * `null` means "belum ada sisa kain" and becomes empty rows; any other shape
 * must match the deployed contract, otherwise a wrong payload could be shown
 * as this order's leftovers.
 */
export async function fetchMarkerRemnants(
  orderId: string,
): Promise<{ data: MarkerRemnants | null; error: Error | null }> {
  const id = orderId?.trim();
  if (!id) return { data: null, error: new Error('Order id wajib diisi untuk memuat sisa kain') };
  const { data, error } = await supabase.rpc('production_marker_remnants_get', { p_order_id: id });
  if (error) return { data: null, error };
  if (data === null || data === undefined) return { data: { orderId: id, rows: [] }, error: null };
  const parsed = remnantsResponse.safeParse(data);
  if (!parsed.success) return { data: null, error: new Error('Invalid production marker remnants response') };
  if (parsed.data.orderId !== id) {
    return { data: null, error: new Error('Invalid production marker remnants response: orderId') };
  }
  return { data: parsed.data, error: null };
}

/**
 * Persist `{orderId, rows}` for `production_marker_remnants_save`.
 *
 * Rows are only the order's own markers (isOwner); the server rejects markers
 * owned by another order. Status PENDING is never sent — the caller must
 * choose RETURNED or KEPT. The server owns the stage gate and its refusal is
 * returned unchanged so the panel can show the server message verbatim.
 */
export async function saveMarkerRemnants(
  input: MarkerRemnantsSaveInput,
): Promise<{ data: MarkerRemnants | null; error: Error | null }> {
  const parsed = remnantsInput.safeParse(input);
  if (!parsed.success) return { data: null, error: new Error(firstIssue(parsed.error)) };
  const payload = { orderId: parsed.data.orderId, rows: parsed.data.rows };

  const { data, error } = await supabase.rpc('production_marker_remnants_save', { p_input: payload });
  if (error) return { data: null, error };

  const full = remnantsResponse.safeParse(data);
  if (full.success) {
    if (full.data.orderId !== payload.orderId) {
      return { data: null, error: new Error('Invalid production marker remnants response: orderId') };
    }
    return { data: full.data, error: null };
  }
  // A minimal `{orderId}` acknowledgement is accepted; anything else is not proof.
  if (data && typeof data === 'object' && !Array.isArray(data)
    && (data as Record<string, unknown>).orderId === payload.orderId
    && !('rows' in (data as Record<string, unknown>))) {
    return { data: { orderId: payload.orderId, rows: [] }, error: null };
  }
  return { data: null, error: new Error('Invalid production marker remnants response; outcome unverified') };
}

export interface MaterialClientReceipt {
  material: string;
  qty: number;
  unit: string;
  qtyM: number | null;
}

export interface MaterialClientMarkerSummary {
  markerId: string;
  color: string;
  workCode: string | null;
  consumedM: number;
  remnantM: number;
  status: MarkerRemnantStatus | null;
}

export interface MaterialClientSummary {
  orderId: string;
  hasReceipt: boolean;
  unknownUnits: boolean;
  receivedM: number | null;
  consumedM: number;
  remnantM: number;
  returnedM: number;
  keptM: number;
  pendingM: number;
  balanceM: number | null;
  receipts: MaterialClientReceipt[];
  markers: MaterialClientMarkerSummary[];
}

const materialClientReceiptSchema = z.strictObject({
  material: z.string().trim().min(1),
  qty: z.number().finite(),
  unit: z.string(),
  qtyM: z.number().finite().nullable(),
});

const materialClientMarkerSchema = z.strictObject({
  markerId: z.string().min(1),
  color: z.string().trim().min(1),
  workCode: z.string().trim().nullable().default(null).transform(value => (value ? value : null)),
  consumedM: z.number().finite(),
  remnantM: z.number().finite(),
  status: z.enum(['PENDING', 'RETURNED', 'KEPT']).nullable().default(null),
});

const materialClientSummarySchema = z.strictObject({
  orderId: z.string().min(1),
  hasReceipt: z.boolean(),
  unknownUnits: z.boolean(),
  receivedM: z.number().finite().nullable(),
  consumedM: z.number().finite(),
  remnantM: z.number().finite(),
  returnedM: z.number().finite(),
  keptM: z.number().finite(),
  pendingM: z.number().finite(),
  balanceM: z.number().finite().nullable(),
  receipts: z.array(materialClientReceiptSchema),
  markers: z.array(materialClientMarkerSchema),
});

/** Ringkasan Material Client per order: penerimaan − terpakai − sisa kain. */
export async function fetchMaterialClientSummary(
  orderId: string,
): Promise<{ data: MaterialClientSummary | null; error: Error | null }> {
  const id = orderId?.trim();
  if (!id) return { data: null, error: new Error('Order id wajib diisi untuk memuat ringkasan material client') };
  const { data, error } = await supabase.rpc('production_material_client_summary', { p_order_id: id });
  if (error) return { data: null, error };
  const parsed = materialClientSummarySchema.safeParse(data);
  if (!parsed.success) return { data: null, error: new Error('Invalid production material client summary response') };
  if (parsed.data.orderId !== id) {
    return { data: null, error: new Error('Invalid production material client summary response: orderId') };
  }
  return { data: parsed.data, error: null };
}

/** Satu baris tabel "GELAR KAIN" di sheet Prepare. */
export interface MarkerGelarMember {
  orderId: string;
  product: string | null;
  clientProductionCode: string | null;
  pcsPerGelar: number;
}

export interface MarkerGelarRow {
  color: string;
  workCode: string | null;
  /** Panjang satu gelar dalam meter (> 0). */
  panjangPerGelar: number;
  /** Jumlah gelar dalam lembar (> 0). */
  jumlahGelar: number;
  /** Sisa kain legacy; sisa kain aktif dicatat per marker lewat RPC remnant. */
  sisaKain: number | null;
  notes: string | null;
  markerId: string;
  ownerOrderId: string;
  /** true = marker milik order ini; false = ikut marker order lain (read-only). */
  isOwner: boolean;
  /** Pcs per gelar order ini pada marker tersebut. */
  pcsPerGelar: number;
  /** Pcs per gelar seluruh order yang ikut marker. */
  totalPcsPerGelar: number | null;
  /** panjangPerGelar ÷ totalPcsPerGelar (null bila total 0). */
  metresPerPiece: number | null;
  members: MarkerGelarMember[];
}

/** Tiga foto Prepare: marker, marker di atas kain, dan selesai potong. */
export interface MarkerGelarPhotos {
  marker: string | null;
  onFabric: string | null;
  cutResult: string | null;
}

export type MarkerGelarPhotoKey = keyof MarkerGelarPhotos;

export interface MarkerGelar {
  orderId: string;
  picId: string | null;
  /** Tanggal gelar, format YYYY-MM-DD. */
  date: string | null;
  rows: MarkerGelarRow[];
  photos: MarkerGelarPhotos;
}

export interface MarkerGelarSharedInput {
  orderId: string;
  pcsPerGelar: number;
}

export interface MarkerGelarRowInput {
  color: string;
  workCode?: string | null;
  panjangPerGelar: number;
  jumlahGelar: number;
  notes?: string | null;
  /** Marker milik order ini (null/omit untuk baris baru). */
  markerId?: string | null;
  /** Pcs/gelar order ini; wajib saat sharedWith berisi. */
  pcsPerGelar?: number | null;
  /** Order lain yang ikut marker ini; kosong = marker sendiri. */
  sharedWith?: readonly MarkerGelarSharedInput[];
}

export interface MarkerGelarSaveInput {
  orderId: string;
  picId?: string | null;
  date?: string | null;
  rows: readonly MarkerGelarRowInput[];
  photos?: Partial<MarkerGelarPhotos>;
}

const mediaPath = (label: string) => z.string().trim().min(1, `Path ${label} tidak valid`)
  .refine(path => !path.startsWith('/') && !path.includes('\\')
    && !path.split('/').some(segment => segment === '..' || !segment), `Path ${label} tidak valid`);

const gelarMemberSchema = z.strictObject({
  orderId: z.string().min(1),
  product: z.string().nullable().default(null),
  clientProductionCode: z.string().nullable().default(null),
  pcsPerGelar: z.number().finite().nonnegative(),
});

const gelarResponseRowSchema = z.strictObject({
  color: z.string().trim().min(1, 'Warna kain wajib diisi'),
  workCode: z.string().trim().nullable().default(null).transform(value => (value ? value : null)),
  panjangPerGelar: z.number().finite('Panjang 1 gelar harus angka')
    .positive('Panjang 1 gelar harus lebih dari 0').max(Number.MAX_SAFE_INTEGER),
  jumlahGelar: z.number().finite('Jumlah gelar harus angka')
    .positive('Jumlah gelar harus lebih dari 0').max(Number.MAX_SAFE_INTEGER),
  sisaKain: z.number().finite('Sisa kain harus angka')
    .nonnegative('Sisa kain tidak boleh negatif').max(Number.MAX_SAFE_INTEGER).nullable().default(null),
  notes: z.string().nullable().default(null).transform(value => (value && value.trim() ? value : null)),
  markerId: z.string().min(1),
  ownerOrderId: z.string().min(1),
  isOwner: z.boolean(),
  pcsPerGelar: z.number().finite().nonnegative(),
  totalPcsPerGelar: z.number().finite().nonnegative().nullable().default(null),
  metresPerPiece: z.number().finite().nonnegative().nullable().default(null),
  members: z.array(gelarMemberSchema),
});

/** Satu warna = satu baris; baris kembar akan saling menimpa saat dibaca. */
const gelarRowsSchema = z.array(gelarResponseRowSchema).superRefine((rows, context) => {
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    const key = row.color.toLowerCase();
    if (seen.has(key)) {
      context.addIssue({ code: 'custom', path: [index, 'color'], message: `Warna kain duplikat: ${row.color}` });
    }
    seen.add(key);
  });
});

const gelarPhotoSchema = z.strictObject({
  marker: mediaPath('foto marker').nullable().default(null),
  onFabric: mediaPath('foto marker di atas kain').nullable().default(null),
  cutResult: mediaPath('foto selesai potong').nullable().default(null),
});

/** Input foto boleh parsial; payload akhirnya selalu tiga kunci. */
const gelarPhotoInput = z.strictObject({
  marker: mediaPath('foto marker').nullable().optional(),
  onFabric: mediaPath('foto marker di atas kain').nullable().optional(),
  cutResult: mediaPath('foto selesai potong').nullable().optional(),
}).default({}).transform(photos => ({
  marker: photos.marker ?? null,
  onFabric: photos.onFabric ?? null,
  cutResult: photos.cutResult ?? null,
}));

const gelarSharedInputSchema = z.strictObject({
  orderId: z.string().trim().min(1, 'Order bersama wajib dipilih'),
  pcsPerGelar: z.number().finite('Pcs per gelar bersama harus angka')
    .positive('Pcs per gelar bersama harus lebih dari 0').max(Number.MAX_SAFE_INTEGER),
});

const gelarRowInputSchema = z.strictObject({
  color: z.string().trim().min(1, 'Warna kain wajib diisi'),
  workCode: z.string().trim().nullable().default(null).transform(value => (value ? value : null)),
  panjangPerGelar: z.number().finite('Panjang 1 gelar harus angka')
    .positive('Panjang 1 gelar harus lebih dari 0').max(Number.MAX_SAFE_INTEGER),
  jumlahGelar: z.number().finite('Jumlah gelar harus angka')
    .positive('Jumlah gelar harus lebih dari 0').max(Number.MAX_SAFE_INTEGER),
  notes: z.string().nullable().default(null).transform(value => (value && value.trim() ? value : null)),
  markerId: z.string().trim().nullable().default(null).transform(value => (value ? value : null))
    .refine(value => value === null || uuidPattern.test(value), 'Marker tidak valid'),
  pcsPerGelar: z.number().finite('Pcs per gelar harus angka')
    .positive('Pcs per gelar harus lebih dari 0').max(Number.MAX_SAFE_INTEGER).nullable().default(null),
  sharedWith: z.array(gelarSharedInputSchema).nullable().default([]).transform(value => value ?? []),
});

/** Input baris gelar: warna unik + aturan marker bersama. */
const gelarRowsInputSchema = z.array(gelarRowInputSchema).superRefine((rows, context) => {
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    const key = row.color.toLowerCase();
    if (seen.has(key)) {
      context.addIssue({ code: 'custom', path: [index, 'color'], message: `Warna kain duplikat: ${row.color}` });
    }
    seen.add(key);
    if (row.sharedWith.length > 0 && row.pcsPerGelar == null) {
      context.addIssue({ code: 'custom', path: [index, 'pcsPerGelar'], message: `Pcs per gelar ${row.color} wajib diisi bila marker bersama` });
    }
    const sharedIds = new Set<string>();
    row.sharedWith.forEach((share, shareIndex) => {
      if (sharedIds.has(share.orderId)) {
        context.addIssue({ code: 'custom', path: [index, 'sharedWith', shareIndex, 'orderId'], message: `Order bersama duplikat: ${share.orderId}` });
      }
      sharedIds.add(share.orderId);
    });
  });
});

const gelarResponse = z.strictObject({
  orderId: z.string().min(1),
  picId: z.union([z.string(), z.number()]).nullable().default(null).transform(value => (value == null ? null : String(value))),
  date: z.string().nullable().default(null),
  rows: gelarRowsSchema,
  photos: gelarPhotoSchema,
});

/**
 * Input disusun ulang dengan kunci yang persis diminta RPC
 * `production_marker_gelar_save`: `{orderId, picId, date, rows, photos}`.
 * Kunci tambahan dari klien tidak diteruskan.
 */
const gelarInput = z.strictObject({
  orderId: z.string().trim().min(1, 'Order id wajib diisi'),
  picId: z.string().trim().nullable().default(null),
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tanggal gelar tidak valid').nullable().default(null),
  rows: gelarRowsInputSchema,
  photos: gelarPhotoInput,
}).superRefine((value, context) => {
  value.rows.forEach((row, index) => {
    row.sharedWith.forEach((share, shareIndex) => {
      if (share.orderId === value.orderId) {
        context.addIssue({
          code: 'custom',
          path: ['rows', index, 'sharedWith', shareIndex, 'orderId'],
          message: 'Order sendiri tidak bisa dijadikan order bersama',
        });
      }
    });
  });
});

function emptyGelar(orderId: string): MarkerGelar {
  return { orderId, picId: null, date: null, rows: [], photos: { marker: null, onFabric: null, cutResult: null } };
}

/**
 * Read the gelar kain recorded in Prepare.
 *
 * `null` means "belum ada gelar" and becomes an empty record; any other shape
 * must match the deployed contract, otherwise a wrong payload could be shown
 * as this order's fabric spread.
 */
export async function fetchMarkerGelar(
  orderId: string,
): Promise<{ data: MarkerGelar | null; error: Error | null }> {
  const id = orderId?.trim();
  if (!id) return { data: null, error: new Error('Order id wajib diisi untuk memuat gelar kain') };
  const { data, error } = await supabase.rpc('production_marker_gelar_get', { p_order_id: id });
  if (error) return { data: null, error };
  if (data === null || data === undefined) return { data: emptyGelar(id), error: null };
  const parsed = gelarResponse.safeParse(data);
  if (!parsed.success) return { data: null, error: new Error('Invalid production marker gelar response') };
  if (parsed.data.orderId !== id) {
    return { data: null, error: new Error('Invalid production marker gelar response: orderId') };
  }
  return { data: parsed.data, error: null };
}

/**
 * Persist `{orderId, picId, date, rows, photos}` for `production_marker_gelar_save`.
 *
 * Keys are exactly the five the RPC documents. Rows must be the order's own
 * markers only; shared rows are read-only. For a shared marker the payload
 * carries pcsPerGelar + sharedWith; for a single-order marker both are omitted
 * so the server computes pcsPerGelar from the plan. The server owns the stage
 * gate (only up to PREPARE) and its refusal is returned unchanged so the panel
 * can print it verbatim.
 */
export async function saveMarkerGelar(
  input: MarkerGelarSaveInput,
): Promise<{ data: MarkerGelar | null; error: Error | null }> {
  const parsed = gelarInput.safeParse(input);
  if (!parsed.success) return { data: null, error: new Error(firstIssue(parsed.error)) };
  const payloadRows = parsed.data.rows.map(row => {
    const base = {
      color: row.color,
      workCode: row.workCode,
      panjangPerGelar: row.panjangPerGelar,
      jumlahGelar: row.jumlahGelar,
      notes: row.notes,
      markerId: row.markerId,
    };
    if (row.sharedWith.length === 0) return base;
    return { ...base, pcsPerGelar: row.pcsPerGelar ?? 0, sharedWith: row.sharedWith };
  });
  const payload = {
    orderId: parsed.data.orderId,
    picId: parsed.data.picId,
    date: parsed.data.date,
    rows: payloadRows,
    photos: parsed.data.photos,
  };

  const { data, error } = await supabase.rpc('production_marker_gelar_save', { p_input: payload });
  if (error) return { data: null, error };

  const full = gelarResponse.safeParse(data);
  if (full.success) {
    if (full.data.orderId !== payload.orderId) {
      return { data: null, error: new Error('Invalid production marker gelar response: orderId') };
    }
    return { data: full.data, error: null };
  }
  // A minimal `{orderId}` acknowledgement is accepted; anything else is not proof.
  if (data && typeof data === 'object' && !Array.isArray(data)
    && (data as Record<string, unknown>).orderId === payload.orderId
    && !('rows' in (data as Record<string, unknown>))) {
    return {
      data: {
        orderId: payload.orderId,
        picId: payload.picId,
        date: payload.date,
        rows: [],
        photos: payload.photos,
      },
      error: null,
    };
  }
  return { data: null, error: new Error('Invalid production marker gelar response; outcome unverified') };
}

export interface ShareableOrder {
  id: string;
  product: string | null;
  clientProductionCode: string | null;
  status: string | null;
  lifecycleStage: string | null;
}

const shareableOrderRowSchema = z.strictObject({
  id: z.string().trim().min(1),
  product: z.string().nullable().default(null),
  client_production_code: z.string().nullable().default(null),
  status: z.string().nullable().default(null),
  lifecycle_stage: z.string().nullable().default(null),
});

/** Order lain yang bisa dipilih untuk berbagi marker (ringan, terbaru dulu). */
export async function fetchShareableOrders(): Promise<{ data: ShareableOrder[] | null; error: Error | null }> {
  const { data, error } = await supabase
    .from('production_orders')
    .select('id, product, client_production_code, status, lifecycle_stage')
    .order('created_at', { ascending: false });
  if (error) return { data: null, error };
  const rows = Array.isArray(data) ? data : [];
  const parsed = z.array(shareableOrderRowSchema).safeParse(rows);
  if (!parsed.success) return { data: null, error: new Error('Invalid shareable production orders response') };
  return {
    data: parsed.data.map(row => ({
      id: row.id,
      product: row.product?.trim() || null,
      clientProductionCode: row.client_production_code?.trim() || null,
      status: row.status?.trim() || null,
      lifecycleStage: row.lifecycle_stage?.trim() || null,
    })),
    error: null,
  };
}

/** Peta foto aksesoris per `materialId` untuk tabel BOM Prepare. */
export interface AccessoryPhotos {
  orderId: string;
  photos: Record<string, string>;
}

export interface AccessoryPhotosSaveInput {
  orderId: string;
  /** Hanya path objek (bukan URL); hapus foto dengan mengeluarkan kuncinya. */
  photos: Record<string, string>;
}

const accessoryPhotoPath = z.string().trim().min(1, 'Path foto aksesoris tidak valid')
  .refine(path => !path.startsWith('/') && !path.includes('\\')
    && !path.split('/').some(segment => segment === '..' || !segment), 'Path foto aksesoris tidak valid');

/** Kunci peta adalah materialId; kunci kosong tidak bisa dipetakan ke baris mana pun. */
const accessoryPhotosSchema = z.record(
  z.string().trim().min(1, 'Material id foto aksesoris wajib diisi'),
  accessoryPhotoPath,
);

const accessoryPhotosResponse = z.strictObject({ orderId: z.string().min(1), photos: accessoryPhotosSchema });
const accessoryPhotosInput = z.strictObject({
  orderId: z.string().trim().min(1, 'Order id wajib diisi'),
  photos: accessoryPhotosSchema,
});

/**
 * Baca foto aksesoris satu order.
 *
 * `null` berarti belum ada foto dan menjadi peta kosong; bentuk lain harus
 * cocok dengan kontrak RPC, supaya payload asing tidak ditampilkan sebagai
 * foto aksesoris order ini.
 */
export async function fetchAccessoryPhotos(
  orderId: string,
): Promise<{ data: AccessoryPhotos | null; error: Error | null }> {
  const id = orderId?.trim();
  if (!id) return { data: null, error: new Error('Order id wajib diisi untuk memuat foto aksesoris') };
  const { data, error } = await supabase.rpc('production_accessory_photos_get', { p_order_id: id });
  if (error) return { data: null, error };
  if (data === null || data === undefined) return { data: { orderId: id, photos: {} }, error: null };
  // Kolom jsonb boleh null; itu sama artinya dengan "belum ada foto".
  const normalized = data && typeof data === 'object' && !Array.isArray(data)
    && (data as Record<string, unknown>).photos == null
    ? { ...(data as Record<string, unknown>), photos: {} }
    : data;
  const parsed = accessoryPhotosResponse.safeParse(normalized);
  if (!parsed.success) return { data: null, error: new Error('Invalid production accessory photos response') };
  if (parsed.data.orderId !== id) {
    return { data: null, error: new Error('Invalid production accessory photos response: orderId') };
  }
  return { data: parsed.data, error: null };
}

/**
 * Simpan `{orderId, photos}` lewat `production_accessory_photos_save`.
 *
 * Kunci payload persis dua yang didokumentasikan RPC. Server pemilik gate
 * stage ("hanya sampai PREPARE") dan pesannya diteruskan apa adanya.
 */
export async function saveAccessoryPhotos(
  input: AccessoryPhotosSaveInput,
): Promise<{ data: AccessoryPhotos | null; error: Error | null }> {
  const parsed = accessoryPhotosInput.safeParse(input);
  if (!parsed.success) return { data: null, error: new Error(firstIssue(parsed.error)) };
  const payload = { orderId: parsed.data.orderId, photos: parsed.data.photos };

  const { data, error } = await supabase.rpc('production_accessory_photos_save', { p_input: payload });
  if (error) return { data: null, error };

  const full = accessoryPhotosResponse.safeParse(data);
  if (full.success) {
    if (full.data.orderId !== payload.orderId) {
      return { data: null, error: new Error('Invalid production accessory photos response: orderId') };
    }
    return { data: full.data, error: null };
  }
  // A minimal `{orderId}` acknowledgement is accepted; anything else is not proof.
  if (data && typeof data === 'object' && !Array.isArray(data)
    && (data as Record<string, unknown>).orderId === payload.orderId
    && !('photos' in (data as Record<string, unknown>))) {
    return { data: payload, error: null };
  }
  return { data: null, error: new Error('Invalid production accessory photos response; outcome unverified') };
}

/** Actor-scoped receipt lookup; null is not evidence that an in-flight write failed. */
export async function fetchSampleAction(actionKey: string): Promise<{ data: OrderEntryDetail | null; error: Error | null }> {
  const { data, error } = await supabase.rpc('order_entry_sample_action_get', { p_input: { actionKey } });
  if (error) return { data: null, error };
  return data === null ? { data: null, error: null } : savedOrderResponse(data);
}

export async function save(input: OrderEntrySaveInput): Promise<{ data: OrderEntryDetail | null; error: Error | null }> {
  if (input.variations.some(v => v.plannedQuantity != null && (!Number.isSafeInteger(v.plannedQuantity) || v.plannedQuantity <= 0))) {
    return { data: null, error: new Error('Qty rencana harus bilangan bulat positif') };
  }
  if (input.sampleSelection) {
    if (!input.actionKey || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.actionKey)) {
      return { data: null, error: new Error('Sample order save requires a UUID action key') };
    }
    const { data, error } = await supabase.rpc('order_entry_save_sample_once', { p_input: {
      actionKey: input.actionKey,
      order: { id: input.id ?? null, productionCode: input.productionCode, clientProductionCode: input.clientProductionCode ?? null,
        productId: input.productId ?? null, product: input.product, brand: input.brand,
        variations: input.variations.filter(v => v.id || v.color?.trim() || v.size?.trim() || v.plannedQuantity != null).map(v => ({ ...(v.id ? { id: v.id } : {}), color: v.color, size: v.size, plannedQuantity: v.plannedQuantity ?? null })),
        components: input.components.map(c => ({ key: c.key, value: c.value })) },
      selection: { clientId: input.sampleSelection.clientId, requestId: input.sampleSelection.requestId,
        attemptId: input.sampleSelection.attemptId, bomRevision: input.sampleSelection.bomRevision },
    } });
    if (error) return { data: null, error };
    return savedOrderResponse(data);
  }
  const { data, error } = await supabase.rpc('order_entry_save', {
    p_order_id: input.id ?? null,
    p_production_code: input.productionCode,
    p_client_production_code: input.clientProductionCode ?? null,
    p_product_id: input.productId ?? null,
    p_product: input.product,
    p_brand: input.brand,
    p_variations: input.variations,
    p_components: input.components,
    p_actor: input.actor,
  });

  if (error) return { data: null, error };
  return savedOrderResponse(data);
}

/**
 * Simpan komponen harga dari step Costing. Request tidak lagi mengisi harga.
 * Server menghitung ulang `total_per_piece` dari komponen yang dikirim.
 */
export async function saveOrderPrice(
  orderId: string,
  components: Array<{ key: string; value: number | null }>,
): Promise<{ data: { orderId: string; totalPerPiece: number } | null; error: Error | null }> {
  const { data, error } = await supabase.rpc('production_order_price_save', {
    p_input: {
      orderId,
      components: components
        .filter(component => component.value != null && Number.isFinite(component.value))
        .map(component => ({ key: component.key, value: Math.round(component.value as number) })),
    },
  });
  if (error) return { data: null, error };
  return { data: data as { orderId: string; totalPerPiece: number }, error: null };
}

/**
 * Ambil pratinjau kode produksi untuk satu order.
 *
 * `brand` adalah client ORDER. `sampleCode` adalah sample yang dipilih, juga
 * bila milik brand pasangan: nomor P dan B mengikuti produk di Register
 * Product, dan produk itu dikenali dari desain sample-nya.
 *
 * Nomor di sini **tidak dipesan** — hanya untuk ditampilkan di form sebelum
 * disimpan. Kode yang berlaku adalah yang dikembalikan `save()`, karena
 * `production_code_allocate()` yang mengunci nomor saat penyimpanan. Karena itu
 * nilai ini tidak pernah dipakai sebagai kunci, dan tidak masalah bila
 * bergeser satu angka saat ada user lain yang menyimpan bersamaan.
 *
 * Kembalian `null` berarti kodenya belum pasti: client belum terdaftar, RPC
 * gagal, atau server masih menulis … untuk produk yang belum dikenali.
 * Pemanggil menampilkan placeholder, bukan error.
 */
export async function previewProductionCode(brand: string, productId?: string | null, sampleCode?: string | null): Promise<string | null> {
  const { data, error } = await supabase.rpc('production_code_preview', {
    p_brand: brand, p_product_id: productId ?? null, p_sample_code: sampleCode ?? null,
  });
  if (error) return null;
  return typeof data === 'string' && !data.includes('…') ? data : null;
}

/** Satu baris laporan order yang tidak bisa dibatalkan oleh pembatalan massal. */
export interface CancelSkipped {
  id: string;
  productionCode?: string | null;
  reason: string;
}

export interface CancelManyResult {
  cancelled: number;
  skipped: CancelSkipped[];
}

/**
 * Batalkan banyak order sekaligus.
 *
 * Lewat RPC `cancel_production_orders`, bukan loop `cancel()` dari klien:
 * pembatalan per baris harus divalidasi terhadap status dan progres terbaru,
 * dan tiap baris perlu dikunci (`FOR UPDATE`) supaya dua user tidak
 * membatalkan order yang sama bersamaan.
 *
 * RPC sengaja tidak menggagalkan seluruh batch bila satu order tidak bisa
 * dibatalkan: yang memenuhi syarat tetap dibatalkan, sisanya dilaporkan
 * beserta alasannya agar UI bisa menjelaskan kenapa.
 */
export async function cancelMany(
  ids: string[],
  actor: string,
): Promise<{ data: CancelManyResult | null; error: Error | null }> {
  const { data, error } = await supabase.rpc('cancel_production_orders', {
    p_production_order_ids: ids,
    p_actor: actor,
  });
  if (error) return { data: null, error };

  const result = (data ?? {}) as { cancelled?: number; skipped?: CancelSkipped[] };
  return {
    data: {
      cancelled: result.cancelled ?? 0,
      skipped: result.skipped ?? [],
    },
    error: null,
  };
}

/**
 * Simpan path foto ke order.
 *
 * Langsung ke tabel production_orders (bukan RPC baru) karena policy UPDATE
 * untuk role authenticated sudah USING(true) WITH CHECK(true), dan foto
 * bukan bagian dari transaksi penyimpanan order — order harus tetap
 * tersimpan walau unggah fotonya gagal.
 */
export async function setProductPhoto(
  id: string,
  filePath: string,
): Promise<{ error: Error | null }> {
  const { error } = await supabase
    .from('production_orders')
    .update({ product_photo_path: filePath })
    .eq('id', id);
  return { error };
}

export interface SetVariationPhotoResult {
  /** Path yang tersimpan, atau null bila foto dilepas. */
  photoPath: string | null;
  error: Error | null;
}

/**
 * Pasang foto ke satu variasi.
 *
 * Lewat RPC `order_entry_set_variation_photo`, bukan update tabel langsung:
 * production_order_variations ber-RLS SELECT saja, dan memberi policy UPDATE
 * akan membuka celah bagi klien untuk mengubah quantity/color sambil
 * melewati validasi struktur di order_entry_save.
 *
 * Unggah objek terjadi sebelum RPC dipanggil, dan objek lama dihapus setelah
 * path baru tersimpan — jadi tidak ada jendela di mana kolom menunjuk ke
 * objek yang sudah hilang.
 */
export async function setVariationPhoto(
  variationId: string,
  orderId: string,
  file: File,
): Promise<SetVariationPhotoResult> {
  const upload = await uploadVariationPhoto({ orderId, variationId, file });
  if (upload.error) return { photoPath: null, error: upload.error };

  const { data, error } = await supabase.rpc('order_entry_set_variation_photo', {
    p_variation_id: variationId,
    p_photo_path: upload.filePath,
  });

  if (error) {
    // Path tidak tersimpan, jadi objek yang baru diunggah menjadi sampah.
    await removeProductPhotoByPath(upload.filePath);
    return { photoPath: null, error };
  }

  const oldPath = (data as { oldPhotoPath?: string | null } | null)?.oldPhotoPath ?? null;
  if (oldPath && oldPath !== upload.filePath) {
    await removeProductPhotoByPath(oldPath);
  }

  return { photoPath: upload.filePath, error: null };
}

/**
 * Lepas foto dari satu variasi.
 *
 * Kolom dinul-kan lebih dulu, lalu objeknya dihapus — kalau hapus objek
 * gagal, kolom sudah konsisten dan tidak meninggalkan URL mati di UI.
 */
export async function clearVariationPhoto(
  variationId: string,
  oldPath: string | null | undefined,
): Promise<{ error: Error | null }> {
  const { error } = await supabase.rpc('order_entry_set_variation_photo', {
    p_variation_id: variationId,
    p_photo_path: null,
  });
  if (error) return { error };
  if (oldPath) await removeProductPhotoByPath(oldPath);
  return { error: null };
}

/**
 * Lepas foto dari order: null-kan kolom, lalu hapus objeknya dari storage.
 * Urutan sengaja kolom dulu — kalau hapus objek yang gagal, kolom sudah
 * konsisten dan tidak meninggalkan URL mati di UI.
 */
export async function clearProductPhoto(
  id: string,
  oldPath: string | null | undefined,
): Promise<{ error: Error | null }> {
  const { error } = await supabase
    .from('production_orders')
    .update({ product_photo_path: null })
    .eq('id', id);
  if (error) return { error };
  if (oldPath) await removeProductPhotoByPath(oldPath);
  return { error: null };
}
