import type { ProductionDiscussion } from '@/types/pipeline'

// ===== Helper murni panel diskusi kartu Kanban =====
//
// Dipisah dari komponennya supaya bisa diuji dengan `node --test` (runner
// proyek ini tidak memproses JSX). Semua fungsi di sini bebas efek samping.

/**
 * Saring thread dengan kata kunci pencarian.
 *
 * Mencocokkan isi pesan DAN nama penulis, tanpa membedakan huruf besar/kecil.
 * Kata kunci kosong (atau hanya spasi) mengembalikan seluruh pesan apa adanya.
 *
 * Panel diskusi tidak lagi punya tab per tahap (permintaan user: "untuk
 * diskusional sendiri nggak perlu ada tab per status variasi"), jadi ini satu-
 * satunya penyaring pada daftar pesan.
 */
export function searchDiscussions(
  messages: ProductionDiscussion[],
  query: string,
): ProductionDiscussion[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return messages
  return messages.filter(
    (message) =>
      message.body.toLowerCase().includes(needle) ||
      message.author.toLowerCase().includes(needle),
  )
}

/** Inisial avatar: maksimal dua huruf dari kata pertama dan kata terakhir. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

const TIME_FORMAT = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

/** Waktu pesan versi ringkas; string kosong bila tanggalnya tidak valid. */
export function formatDiscussionTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : TIME_FORMAT.format(date)
}
