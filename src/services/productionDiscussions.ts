import { supabase } from '@/lib/supabase'
import { generateId } from '@/lib/utils'
import { confirmDiscussionInsert } from '@/lib/draftDiscussion'
import type { DiscussionStage, ProductionDiscussion } from '@/types/pipeline'

// Diskusi per kartu Kanban. Tabelnya `production_discussions` (migration
// `2026-11-04-production-discussions.sql`): satu thread per `product_note`,
// tiap pesan boleh ditandai tahap. Pesan bersifat immutable — koreksi
// dilakukan dengan menghapus lalu menulis ulang, sama seperti `audit_logs`.

const TABLE = 'production_discussions'

function mapRow(row: Record<string, unknown>): ProductionDiscussion {
  return {
    id: row.id as string,
    productNote: row.product_note as string,
    stage: (row.stage as DiscussionStage) ?? 'general',
    author: row.author as string,
    authorRole: (row.author_role as string | null) ?? null,
    body: row.body as string,
    createdAt: row.created_at as string,
  }
}

/** Seluruh pesan satu kartu, terlama lebih dulu (urutan baca percakapan). */
export async function fetchByProductNote(
  productNote: string,
): Promise<{ data: ProductionDiscussion[] | null; error: Error | null }> {
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .eq('product_note', productNote)
    .order('created_at', { ascending: true })

  return { data: (data as Record<string, unknown>[] | null)?.map(mapRow) ?? null, error }
}

export async function create(input: {
  id?: string
  productNote: string
  stage: DiscussionStage
  author: string
  authorRole: string | null
  body: string
}): Promise<{ data: ProductionDiscussion | null; error: Error | null }> {
  const id = input.id ?? await generateId('DSC', TABLE)
  if (input.id) {
    try {
      const data = await confirmDiscussionInsert({ ...input, id }, async () => {
        const result = await supabase.from(TABLE).insert({ id, product_note: input.productNote, stage: input.stage, author: input.author, author_role: input.authorRole, body: input.body.trim() }).select().single()
        if (result.error || !result.data) throw result.error ?? new Error('Message not returned')
        return mapRow(result.data as Record<string, unknown>)
      }, async () => {
        const result = await supabase.from(TABLE).select('*').eq('id', id).maybeSingle()
        if (result.error) throw result.error
        return result.data ? mapRow(result.data as Record<string, unknown>) : null
      })
      return { data, error: null }
    } catch (failure) {
      return { data: null, error: failure instanceof Error ? failure : new Error(String(failure)) }
    }
  }
  const { data, error } = await supabase
    .from(TABLE)
    .insert({
      id,
      product_note: input.productNote,
      stage: input.stage,
      author: input.author,
      author_role: input.authorRole,
      body: input.body.trim(),
    })
    .select()
    .single()

  return { data: data ? mapRow(data as Record<string, unknown>) : null, error }
}

export async function remove(id: string): Promise<{ error: Error | null }> {
  const { error } = await supabase.from(TABLE).delete().eq('id', id)
  return { error }
}
