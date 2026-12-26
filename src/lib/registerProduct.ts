/**
 * Helper murni untuk halaman Register Product.
 *
 * Dipisah dari komponen supaya aturan penomoran dan pemetaan client bisa diuji
 * tanpa merender React, dan supaya tidak ada perhitungan urutan yang ditulis
 * ulang di dua tempat.
 */

export interface RegisterProductClientRef {
  id: number
  namaClient: string
  kodeClient: string
}

export interface RegisterProductOption {
  value: string
  label: string
}

/**
 * `client_id` di database adalah bigint, sedangkan nilai `<Select>` selalu
 * string. Konversi dilakukan di satu tempat ini; string kosong, desimal, nol,
 * dan teks bukan angka menghasilkan `null` (tidak valid), bukan NaN yang lolos
 * ke RPC.
 */
export function parseClientId(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

/** Opsi dropdown client: nilai = id, label menyertakan kode client. */
export function clientOptions(clients: readonly RegisterProductClientRef[]): RegisterProductOption[] {
  return clients.map(client => ({
    value: String(client.id),
    label: client.kodeClient ? `${client.namaClient} · ${client.kodeClient}` : client.namaClient,
  }))
}

/** Nama client untuk ditampilkan; `null` bila client tidak lagi ditemukan. */
export function clientLabel(clientId: number, clients: readonly RegisterProductClientRef[]): string | null {
  return clients.find(client => client.id === clientId)?.namaClient ?? null
}

function kodeSequence(kode: string): number {
  const digits = kode.replace(/^P/, '')
  return Number.parseInt(digits, 10)
}

/**
 * Urutkan produk mengikuti tanggal approve design sampling — approve paling
 * awal lebih dulu, karena di urutan itulah server menerbitkan P001, P002, ...
 *
 * Produk tanpa tanggal approve diletakkan di AKHIR, bukan dianggap tanggal
 * paling awal: tidak adanya sampling approved bukan bukti produk itu terdaftar
 * lebih dulu, dan mengarang tanggal akan membuat urutan P terlihat berbeda
 * dari sumbernya. Pemecah seri memakai nomor kode, lalu id, supaya urutan
 * stabil dan tetap sama di setiap pemuatan.
 */
export function sortByApprovalDate<T extends {
  id: number
  kode_produk: string
  tanggal_approve: string | null
}>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.tanggal_approve !== b.tanggal_approve) {
      if (a.tanggal_approve === null) return 1
      if (b.tanggal_approve === null) return -1
      return a.tanggal_approve < b.tanggal_approve ? -1 : 1
    }
    if (a.kode_produk !== b.kode_produk) return kodeSequence(a.kode_produk) - kodeSequence(b.kode_produk)
    return a.id - b.id
  })
}

/**
 * Label status saat produk belum punya tanggal approve. Sengaja berupa kalimat
 * utuh yang bisa langsung dipakai di tabel maupun dialog, supaya UI tidak
 * pernah menampilkan tanggal kosong seolah-olah tanggalnya diketahui.
 */
export const NO_APPROVAL_LABEL = 'Belum ada sampling approved'

/**
 * Penjelasan badge `kode_tertunda`. Flag ini datang dari server; UI hanya
 * menampilkannya. Artinya kode tidak bisa mengikuti urutan tanggal approve
 * karena nomor produk di client yang sama sudah terbit: tercetak di label/QR
 * (`LABEL_QR_TERBIT:`) atau di kode produksi (`KODE_PRODUKSI_TERBIT:`). Nomor
 * yang tampil adalah nomor final yang diberikan server, bukan tebakan UI.
 */
export const KODE_TERTUNDA_HINT =
  'Kode produk ini tidak bisa digeser ke urutan tanggal approve karena nomor produk di client ini sudah terbit di label/QR atau di kode produksi. Nomor ini final dan dipakai apa adanya; alasan lengkap dikirim server pada kode_tertunda_alasan.'

/** Field yang boleh diubah lewat Register Product; identitas tidak termasuk. */
export type EditableProductField = 'kategori' | 'pic' | 'foto_url'
