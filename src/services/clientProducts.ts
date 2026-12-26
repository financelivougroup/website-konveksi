import { z } from 'zod'
import { supabase } from '@/lib/supabase'

/**
 * Registry produk per client (Register Product).
 *
 * Kontrak RPC final — tidak ada jalur tambah manual:
 * - `master_product_list(p_client_id bigint default null)` → jsonb (array baris)
 * - `master_product_create_from_sampling(p_attempt_id uuid)` → jsonb (baris)
 * - `master_product_update(p_input jsonb)` → jsonb (baris hasil simpan)
 * - `master_product_sync_sampling(p_client_id bigint)` → jsonb (catch-up)
 * - `master_product_mark_label_issued(p_id integer)` → jsonb (stempel label/QR)
 *
 * `master_product_create(jsonb)` sudah DIHAPUS dari database: produk hanya
 * lahir dari sampling yang di-approve (trigger approval) atau dari
 * `master_product_create_from_sampling` untuk replay/catch-up.
 *
 * `kode_produk` (P001, P002, ...) dialokasikan server mengikuti TANGGAL
 * APPROVE design sampling — approve paling awal = P001 — bukan urutan create.
 * Backdate saat migrasi ikut urutan selama nomornya belum terbit di label/QR
 * atau di kode produksi. Bila sudah, server tidak menggeser kode: produk baru
 * mendapat nomor berikutnya dan `kode_tertunda = true` beserta alasannya.
 *
 * Satu sample boleh dipakai Livou dan Cassca. Masing-masing punya barisnya
 * sendiri, jadi `sampling_attempt_id` bisa sama di dua `client_id`.
 *
 * Baris server (snake_case) dipetakan ke bentuk UI:
 * `{ id, client_id, kode_produk, nama_produk, kategori, pic, foto_url,
 *    tanggal_approve, status?, kode_tertunda?, kode_tertunda_alasan? }`.
 */

const KODE_PRODUK_PATTERN = /^P\d{3,}$/
const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tanggal harus berformat YYYY-MM-DD')
const requiredLabel = z.string().trim().min(1).max(200)
const optionalLabel = z.string().trim().min(1).max(200).nullable()
const photoRef = z.string().trim().min(1).max(2000).nullable()

/** Kode produk yang diterbitkan server; read-only di seluruh UI. */
export const kodeProdukSchema = z.string().regex(
  KODE_PRODUK_PATTERN,
  'Kode produk harus berbentuk P001 atau lebih panjang',
)

export const clientProductSchema = z.strictObject({
  id,
  client_id: id,
  kode_produk: kodeProdukSchema,
  nama_produk: requiredLabel,
  kategori: optionalLabel,
  pic: optionalLabel,
  foto_url: photoRef,
  /**
   * Tanggal approve design sampling — sumber urutan kode. `null` tidak
   * diharapkan untuk baris hasil approval; bila terjadi, UI mengatakannya
   * apa adanya alih-alih mengarang tanggal.
   */
  tanggal_approve: dateOnly.nullable(),
  /** Status produk dari server (mis. Aktif/Nonaktif); null bila belum ada. */
  status: z.string().trim().min(1).max(60).nullable().optional(),
  /** Flag server: kode tidak bisa digeser karena nomornya sudah terbit di label/QR atau kode produksi. */
  kode_tertunda: z.boolean().optional(),
  /** Alasan flag dari server; null/absent bila kode final. */
  kode_tertunda_alasan: z.string().trim().min(1).max(500).nullable().optional(),
})

/** Baris mentah yang dikembalikan RPC (sebelum dipetakan ke bentuk UI). */
const serverProductSchema = z.strictObject({
  id,
  client_id: id,
  kode_produk: kodeProdukSchema,
  product: requiredLabel,
  brand: requiredLabel,
  category: optionalLabel,
  pic: optionalLabel,
  photo_path: photoRef,
  product_id: z.string().trim().min(1).max(2000),
  status_product: z.string().trim().min(1).max(200).nullable(),
  warning_stock: z.string().trim().min(1).max(200).nullable(),
  sampling_attempt_id: z.string().uuid(),
  tanggal_approve: dateOnly.nullable(),
  kode_tertunda: z.boolean(),
  kode_tertunda_alasan: z.string().trim().min(1).max(2000).nullable(),
})

/** Field yang boleh diubah dari UI. Identitas tidak termasuk. */
const editableFields = {
  kategori: optionalLabel,
  pic: optionalLabel,
  foto_url: photoRef,
}

const updateInputSchema = z.strictObject({ id, ...editableFields })
const listInputSchema = z.strictObject({ client_id: id.nullable() })
const attemptIdSchema = z.string().uuid('ID sampling attempt tidak valid')

export type ClientProduct = z.infer<typeof clientProductSchema>
export type UpdateClientProductInput = z.infer<typeof updateInputSchema>

/** Identity projection used by Create New Order V2 to link an approved attempt. */
export interface OrderEntryClientProduct {
  id: number
  client_id: number
  kode_produk: string
  product_id: string
  nama_produk: string
  foto_url: string | null
  sampling_attempt_id: string
}
export type ClientProductResult<T> =
  | { data: T; error: null }
  | { data: null; error: Error | { message: string; code?: string } }

export class ClientProductInputError extends Error {
  readonly code = 'INVALID_INPUT'
}

export class ClientProductContractError extends Error {
  readonly code = 'INVALID_RPC_RESPONSE'
}

function parse<T>(schema: z.ZodType<T>, value: unknown, input = false): T {
  const result = schema.safeParse(value)
  if (!result.success) {
    throw input
      ? new ClientProductInputError(result.error.message)
      : new ClientProductContractError(result.error.message)
  }
  return result.data
}

function failure(error: unknown): { data: null; error: Error } {
  return { data: null, error: error instanceof Error ? error : new Error(String(error)) }
}

/** Petakan baris RPC ke bentuk yang dipakai halaman Register Product. */
function toClientProduct(row: z.infer<typeof serverProductSchema>): ClientProduct {
  return {
    id: row.id,
    client_id: row.client_id,
    kode_produk: row.kode_produk,
    nama_produk: row.product,
    kategori: row.category,
    pic: row.pic,
    foto_url: row.photo_path,
    tanggal_approve: row.tanggal_approve,
    status: row.status_product,
    kode_tertunda: row.kode_tertunda,
    kode_tertunda_alasan: row.kode_tertunda_alasan,
  }
}

/** Baris list tidak boleh berisi identitas ganda. */
function assertUnique(rows: ClientProduct[]): void {
  const ids = new Set(rows.map(row => row.id))
  const codes = new Set(rows.map(row => `${row.client_id}:${row.kode_produk}`))
  if (ids.size !== rows.length || codes.size !== rows.length) {
    throw new ClientProductContractError('Daftar produk berisi identitas ganda')
  }
}

/**
 * Daftar produk, opsional disaring satu client.
 *
 * `null` berarti semua client dan dikirim eksplisit sebagai `p_client_id: null`
 * supaya perilakunya tidak bergantung pada default parameter server.
 */
export async function list(clientId: number | null = null): Promise<ClientProductResult<ClientProduct[]>> {
  try {
    const payload = parse(listInputSchema, { client_id: clientId }, true)
    const { data, error } = await supabase.rpc('master_product_list', { p_client_id: payload.client_id })
    if (error) return { data: null, error }
    const serverRows = parse(z.array(serverProductSchema), data)
    const rows = serverRows.map(toClientProduct)
    assertUnique(rows)
    if (payload.client_id !== null && rows.some(row => row.client_id !== payload.client_id)) {
      throw new ClientProductContractError('Daftar produk berisi client di luar filter')
    }
    return { data: rows, error: null }
  } catch (error) {
    return failure(error)
  }
}

/**
 * Identitas produk lintas client untuk Create New Order V2.
 *
 * `master_product_list` sudah mengembalikan `sampling_attempt_id` dan
 * `product_id`; fungsi ini mempertahankan keduanya supaya pemilih produk bisa
 * menautkan attempt yang benar tanpa mencocokkan nama client/produk saja.
 */
export async function listForOrderEntry(): Promise<ClientProductResult<OrderEntryClientProduct[]>> {
  try {
    const { data, error } = await supabase.rpc('master_product_list', { p_client_id: null })
    if (error) return { data: null, error }
    const serverRows = parse(z.array(serverProductSchema), data)
    const rows = serverRows.map(row => ({
      id: row.id,
      client_id: row.client_id,
      kode_produk: row.kode_produk,
      product_id: row.product_id,
      nama_produk: row.product,
      foto_url: row.photo_path,
      sampling_attempt_id: row.sampling_attempt_id,
    }))
    if (new Set(rows.map(row => row.id)).size !== rows.length) {
      throw new ClientProductContractError('Daftar produk berisi identitas ganda')
    }
    return { data: rows, error: null }
  } catch (error) {
    return failure(error)
  }
}

/**
 * Mendaftarkan produk dari sampling attempt yang sudah APPROVED.
 *
 * Ini satu-satunya jalur create yang tersedia untuk UI/server; tidak ada
 * payload yang bisa mengarang client, nama, kode, atau tanggal approve.
 * Memanggil ulang attempt yang sama bersifat idempoten.
 */
export async function createFromSampling(
  attemptId: string,
): Promise<ClientProductResult<ClientProduct>> {
  try {
    const attempt = parse(attemptIdSchema, attemptId, true)
    const { data, error } = await supabase.rpc('master_product_create_from_sampling', { p_attempt_id: attempt })
    if (error) return { data: null, error }
    const serverRow = parse(serverProductSchema, data)
    if (serverRow.sampling_attempt_id !== attempt) {
      throw new ClientProductContractError('Produk yang dikembalikan bukan milik sampling attempt ini')
    }
    return { data: toClientProduct(serverRow), error: null }
  } catch (error) {
    return failure(error)
  }
}

/**
 * Ubah field non-identitas saja: kategori, PIC, foto.
 *
 * Nama field UI dipetakan ke nama kolom server (category, photo_path).
 * Identitas (kode, client, sampling attempt, tanggal approve) tidak pernah
 * dikirim; server juga menolaknya dengan kode error tersendiri.
 */
export async function update(input: UpdateClientProductInput): Promise<ClientProductResult<ClientProduct>> {
  try {
    const payload = parse(updateInputSchema, input, true)
    const rpcInput = {
      id: payload.id,
      category: payload.kategori,
      pic: payload.pic,
      photo_path: payload.foto_url,
    }
    const { data, error } = await supabase.rpc('master_product_update', { p_input: rpcInput })
    if (error) return { data: null, error }
    const row = toClientProduct(parse(serverProductSchema, data))
    if (row.id !== payload.id || row.kategori !== payload.kategori
      || row.pic !== payload.pic || row.foto_url !== payload.foto_url) {
      throw new ClientProductContractError('Hasil ubah produk tidak cocok dengan permintaan')
    }
    return { data: row, error: null }
  } catch (error) {
    return failure(error)
  }
}
