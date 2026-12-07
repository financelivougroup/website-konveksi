import { z } from 'zod'
import { supabase } from '@/lib/supabase'

export interface MasterProduct {
  id: number
  brand: string
  product_id: string
  product: string
  category: string | null
  status_product: string | null
  warning_stock: string | null
}

export type MasterProductScope = { kind: 'final' } | { kind: 'testing'; batchId: string }
export interface MasterProductPage {
  scope: MasterProductScope
  rows: MasterProduct[]
  nextCursor: number | null
}

type Result<T> = { data: T | null; error: Error | null }
const PAGE_LIMIT = 200
const positiveId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('final') }).strict(),
  z.object({ kind: z.literal('testing'), batchId: z.string().uuid() }).strict(),
])
const pageSchema = z.object({
  scope: scopeSchema,
  rows: z.array(z.object({
    id: positiveId,
    brand: z.string(),
    product_id: z.string(),
    product: z.string(),
    category: z.string().nullable(),
    status_product: z.string().nullable(),
    warning_stock: z.string().nullable(),
  }).strict()).max(PAGE_LIMIT),
  nextCursor: positiveId.nullable(),
}).strict()

function invalid(code: 'INVALID_INPUT' | 'INVALID_RPC_RESPONSE'): Error {
  return Object.assign(new Error(code === 'INVALID_INPUT'
    ? 'Invalid master products scope or cursor'
    : 'Invalid master products RPC response'), { code })
}

export async function fetchPage(
  scope: MasterProductScope = { kind: 'final' },
  cursor: number | null = null,
): Promise<Result<MasterProductPage>> {
  const parsedScope = scopeSchema.safeParse(scope)
  const parsedCursor = positiveId.nullable().safeParse(cursor)
  if (!parsedScope.success || !parsedCursor.success) return { data: null, error: invalid('INVALID_INPUT') }
  const requested = parsedScope.data
  try {
    const { data, error } = await supabase.rpc('master_products_read', {
      p_scope: requested.kind,
      p_batch_id: requested.kind === 'testing' ? requested.batchId : null,
      p_after_id: parsedCursor.data,
      p_limit: PAGE_LIMIT,
    })
    // Server errors (including reset/authorization failures) must never become an empty/final result.
    if (error) return { data: null, error }
    const parsed = pageSchema.safeParse(data)
    if (!parsed.success) return { data: null, error: invalid('INVALID_RPC_RESPONSE') }
    const page = parsed.data
    if (page.scope.kind !== requested.kind || (requested.kind === 'testing'
      && (page.scope.kind !== 'testing' || page.scope.batchId !== requested.batchId))) {
      return { data: null, error: invalid('INVALID_RPC_RESPONSE') }
    }
    let previous = parsedCursor.data ?? 0
    for (const row of page.rows) {
      if (row.id <= previous) return { data: null, error: invalid('INVALID_RPC_RESPONSE') }
      previous = row.id
    }
    if (page.nextCursor !== null && (page.rows.length === 0 || page.nextCursor !== previous)) {
      return { data: null, error: invalid('INVALID_RPC_RESPONSE') }
    }
    return { data: page, error: null }
  } catch (error) {
    return { data: null, error: error instanceof Error ? error : new Error(String(error)) }
  }
}

export async function fetchAll(scope: MasterProductScope = { kind: 'final' }): Promise<Result<MasterProduct[]>> {
  // Snapshot the validated scope so caller mutation cannot change the dataset between pages.
  const parsed = scopeSchema.safeParse(scope)
  if (!parsed.success) return { data: null, error: invalid('INVALID_INPUT') }
  const rows: MasterProduct[] = []
  let cursor: number | null = null
  while (true) {
    const result = await fetchPage(parsed.data, cursor)
    if (result.error) return { data: null, error: result.error }
    if (!result.data) return { data: null, error: invalid('INVALID_RPC_RESPONSE') }
    rows.push(...result.data.rows)
    if (result.data.nextCursor === null) return { data: rows, error: null }
    // fetchPage enforces strictly increasing IDs after cursor and nextCursor = last row ID.
    cursor = result.data.nextCursor
  }
}
