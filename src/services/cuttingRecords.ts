import { supabase } from '@/lib/supabase'
import type { CuttingRecord } from '@/types/pipeline'
import { generateId } from '@/lib/utils'

const TABLE = 'cutting_records'

export async function saveActual(input: {
  orderId: string; variationId: string; plan: number; actual: number; date: string; pic: string; previous: string | null
}): Promise<CuttingRecord> {
  const { data, error } = await supabase.rpc('production_cutting_save', {
    p_order: input.orderId, p_variation: input.variationId, p_plan: input.plan, p_actual: input.actual,
    p_date: input.date, p_pic: input.pic, p_previous: input.previous,
  })
  if (error) throw error
  if (typeof data !== 'string' || !data) throw new Error('Work Order tidak terkonfirmasi. Muat ulang.')
  const { data: row, error: failure } = await fetchByWorkOrder(data)
  if (failure || !row || row.workOrderId !== data || row.totalCutting !== input.actual ||
      row.plannedQuantity !== input.plan || row.executionDate !== input.date || row.executionPic !== input.pic || !row.evidencePath) {
    throw new Error('Hasil Cutting belum terkonfirmasi. Muat ulang sebelum mencoba lagi.')
  }
  return row
}

export async function submitCutting(orderId: string, key: string, note: string) {
  const { data, error } = await supabase.rpc('production_cutting_submit', { p_order: orderId, p_key: key, p_note: note })
  if (error) throw error
  if (data !== 'PROGRESS') throw new Error('Tahap belum terkonfirmasi. Muat ulang.')
}

function mapRow(row: Record<string, unknown>): CuttingRecord {
  return {
    id: row.id as string,
    workOrderId: row.work_order_id as string,
    totalCutting: row.total_cutting as number,
    sisaCutting: row.sisa_cutting as number,
    inputBy: row.input_by as string,
    executionPic: (row.execution_pic as string | null) ?? null,
    inputAt: row.input_at as string,
    locked: row.locked as boolean,
    evidencePath: (row.evidence_path as string | null) ?? null,
    executionDate: (row.execution_date as string | null) ?? null,
    plannedQuantity: (row.planned_quantity as number | null) ?? null,
  }
}

export async function fetchAll(): Promise<{ data: CuttingRecord[] | null; error: Error | null }> {
  const { data, error } = await supabase.from(TABLE).select('*').order('input_at', { ascending: false })
  return { data: (data as Record<string, unknown>[])?.map(mapRow) || null, error }
}

export async function fetchByWorkOrder(workOrderId: string): Promise<{ data: CuttingRecord | null; error: Error | null }> {
  const { data, error } = await supabase.from(TABLE).select('*').eq('work_order_id', workOrderId).maybeSingle()
  return { data: data ? mapRow(data as Record<string, unknown>) : null, error }
}

export async function create(input: Omit<CuttingRecord, 'id'>): Promise<{ data: CuttingRecord | null; error: Error | null }> {
  if (!Number.isSafeInteger(input.totalCutting) || input.totalCutting <= 0) return { data: null, error: new Error('Actual Cutting harus bilangan bulat positif.') }
  const existing = await fetchByWorkOrder(input.workOrderId)
  if (existing.error) return existing
  if (existing.data) return { data: null, error: new Error('Cutting sudah tercatat. Muat ulang sebelum mencoba lagi.') }
  const id = await generateId('CR', TABLE)
  const { data, error } = await supabase.from(TABLE).insert({
    id,
    work_order_id: input.workOrderId,
    total_cutting: input.totalCutting,
    sisa_cutting: input.sisaCutting,
    input_by: input.inputBy,
    ...(input.executionPic != null ? { execution_pic: input.executionPic } : {}),
    input_at: input.inputAt,
    locked: input.locked ?? true,
    ...(input.evidencePath != null ? { evidence_path: input.evidencePath, execution_date: input.executionDate, planned_quantity: input.plannedQuantity } : {}),
  }).select().single()
  if (error) return { data: null, error }
  if (!data || data.id !== id || data.work_order_id !== input.workOrderId) return { data: null, error: new Error('Cutting insert target mismatch; muat ulang sebelum mencoba lagi.') }
  const readback = await fetchByWorkOrder(input.workOrderId)
  if (readback.error) return { data: null, error: new Error(`Cutting hasil mungkin tersimpan; muat ulang sebelum mencoba lagi: ${readback.error.message}`) }
  if (!readback.data || readback.data.id !== id || readback.data.totalCutting !== input.totalCutting ||
    (input.executionPic != null && readback.data.executionPic !== input.executionPic) ||
    (input.evidencePath != null && (readback.data.evidencePath !== input.evidencePath || readback.data.executionDate !== input.executionDate || readback.data.plannedQuantity !== input.plannedQuantity))) {
    return { data: null, error: new Error('Cutting readback mismatch; hasil mungkin tersimpan, muat ulang sebelum mencoba lagi.') }
  }
  return readback
}

/**
 * Ubah angka Actual Cutting pada catatan yang sudah ada.
 * Dipakai input inline di tab Cutting; readback memastikan angka tersimpan.
 */
export async function update(
  id: string,
  input: { totalCutting: number; sisaCutting: number; inputBy: string; executionPic?: string | null; executionDate?: string | null },
): Promise<{ data: CuttingRecord | null; error: Error | null }> {
  if (!Number.isSafeInteger(input.totalCutting) || input.totalCutting <= 0) {
    return { data: null, error: new Error('Actual Cutting harus bilangan bulat positif.') }
  }
  const { data, error } = await supabase.from(TABLE).update({
    total_cutting: input.totalCutting,
    sisa_cutting: input.sisaCutting,
    input_by: input.inputBy,
    ...(input.executionPic != null ? { execution_pic: input.executionPic } : {}),
    ...(input.executionDate != null ? { execution_date: input.executionDate } : {}),
  }).eq('id', id).select().single()
  if (error) return { data: null, error }
  if (!data || data.id !== id) return { data: null, error: new Error('Cutting update target mismatch; muat ulang sebelum mencoba lagi.') }
  const mapped = mapRow(data as Record<string, unknown>)
  if (mapped.totalCutting !== input.totalCutting) {
    return { data: null, error: new Error('Cutting readback mismatch; hasil mungkin tersimpan, muat ulang sebelum mencoba lagi.') }
  }
  return { data: mapped, error: null }
}

export async function remove(id: string): Promise<{ error: Error | null }> {
  const { error } = await supabase.from(TABLE).delete().eq('id', id)
  return { error }
}
