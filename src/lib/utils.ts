import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * UUID v4 yang tetap jalan di konteks non-secure (mis. http://IP:5173).
 * `crypto.randomUUID` hanya tersedia di secure context; tanpa fallback,
 * tombol simpan gagal dengan "crypto.randomUUID is not a function".
 */
export function randomUuid(): string {
  const webCrypto = globalThis.crypto
  if (webCrypto && typeof webCrypto.randomUUID === 'function') return webCrypto.randomUUID()
  const bytes = new Uint8Array(16)
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') webCrypto.getRandomValues(bytes)
  else for (let index = 0; index < 16; index++) bytes[index] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * Generate the next manual-prefix ID (e.g. PO-001, WO-001)
 * by querying the max existing ID from a Supabase table.
 */
export async function generateId(
  prefix: string,
  tableName: string,
  idColumn: string = 'id'
): Promise<string> {
  // Keep presentation helpers in this module independent of dashboard auth.
  const { supabase } = await import('@/lib/supabase')
  // Coba sequential dulu, fallback ke random UUID
  const { data, error } = await supabase
    .from(tableName)
    .select(idColumn)
    .order(idColumn, { ascending: false })
    .limit(1)

  if (error || !data || data.length === 0) {
    return `${prefix}-${randomUuid().slice(0, 8)}`
  }

  const lastId = ((data[0] as unknown) as Record<string, unknown>)[idColumn] as string
  const numPart = lastId.replace(`${prefix}-`, '')
  const num = parseInt(numPart, 10)

  // Kalau ID existing bukan format sequential, pake random UUID
  if (Number.isNaN(num) || numPart.length > 6) {
    return `${prefix}-${randomUuid().slice(0, 8)}`
  }

  const nextNum = num + 1
  return `${prefix}-${String(nextNum).padStart(3, '0')}`
}

export function formatCurrency(value: unknown): string {
  if (typeof value === 'number') return 'Rp ' + Math.round(value).toLocaleString('id-ID');
  return String(value || '-');
}

// AppSheet treats a number as blank only when truly empty
// (undefined / null / "" / NaN). Explicit 0 is a real value -> not blank.
function isBlank(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isNaN(n);
}

function toNum(value: unknown): number {
  if (typeof value === 'number') return value;
  const n = Number(value);
  return Number.isNaN(n) ? 0 : n;
}

/**
 * Compute "Cut vs Upload" following the AppSheet formula:
 *   IF ISNULL([Total Cutting]) -> ""
 *   ELSE IF (Quantity = Total Selesai Jahit) AND (Total Selesai Jahit = Total Cutting) -> "LENGKAP"
 *   ELSE -> "ON PROGRESS"
 *
 * **`quantity > 0` adalah penjaga wajib** sejak input qty manual dihapus dari
 * Order Entry: order baru ber-qty 0 sampai POS client mengisinya. Tanpa
 * penjaga ini, baris yang cutting dan jahitnya sama-sama 0 akan memenuhi
 * `0 === 0 === 0` dan terbaca "LENGKAP" — padahal belum ada pekerjaan apa pun.
 * Qty 0 diperlakukan sama seperti cutting kosong: belum bisa dinilai.
 */
export function computeCutVsUpload(row: Record<string, unknown>): string {
  if (isBlank(row.totalCutting)) return '';
  const quantity = toNum(row.quantity);
  if (quantity <= 0) return '';
  const totalSelesaiJahit = toNum(row.totalSelesaiJahit);
  const totalCutting = toNum(row.totalCutting);
  if (quantity === totalSelesaiJahit && totalSelesaiJahit === totalCutting) {
    return 'LENGKAP';
  }
  return 'ON PROGRESS';
}

/**
 * Compute "STATUS STOCK":
 *   Cut vs Upload = ON PROGRESS  -> "DALAM PROSES PRODUKSI"
 *   otherwise (LENGKAP / kosong) -> "TUNGGU KEPUTUSAN"
 */
export function computeStatusStock(row: Record<string, unknown>): string {
  const cutVsUpload = isBlank(row.cutVsUpload) ? computeCutVsUpload(row) : String(row.cutVsUpload);
  return cutVsUpload === 'ON PROGRESS' ? 'DALAM PROSES PRODUKSI' : 'TUNGGU KEPUTUSAN';
}

export function getBadgeClass(value: unknown): string {
  const v = String(value).toUpperCase();
  if (['LENGKAP', 'CLEAR FINISH', 'DONE REGISTER', 'BALANCE', 'DITERIMA', 'AKTIF'].includes(v)) return 'success';
  if (['ON PROGRESS', 'SEDANG MENGEJAR', 'DALAM PERJALANAN', 'STOK MENIPIS'].some(x => v.includes(x))) return 'warning';
  if (['MASALAH', 'TYPO', 'NOT REGISTER', 'TIDAK CAPAI', 'NON-AKTIF'].some(x => v.includes(x))) return 'danger';
  if (['TUNGGU KEPUTUSAN', 'MENUNGGU', 'PERLU ISI', 'PERLU HAPUS'].some(x => v.includes(x))) return 'purple';
  if (['DALAM PROSES PRODUKSI', 'PRDN', 'WHLB', 'PENJAHIT', 'LEADER', 'FINISHING', 'ATASAN', 'BAWAHAN', 'OUTER', 'SUDAH ISI'].some(x => v.includes(x))) return 'info';
  return 'info';
}

export function getBadgeStyles(variant: string): string {
  switch (variant) {
    case 'success':
      return 'bg-green-100 text-green-700 dark:bg-green-400/10 dark:text-green-300';
    case 'warning':
      return 'bg-amber-100 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300';
    case 'danger':
      return 'bg-red-100 text-red-700 dark:bg-red-400/10 dark:text-red-300';
    case 'info':
      return 'bg-blue-100 text-blue-700 dark:bg-blue-400/10 dark:text-blue-300';
    case 'purple':
      return 'bg-purple-100 text-purple-700 dark:bg-purple-400/10 dark:text-purple-300';
    default:
      return 'bg-gray-100 text-gray-700 dark:bg-muted dark:text-muted-foreground';
  }
}

export function getRowCondColor(row: Record<string, unknown>, condColors: Array<{ field: string; operator: string; value: string; color: string }>): string {
  for (const cc of condColors) {
    const val = String(row[cc.field] || '').toLowerCase();
    const target = cc.value.toLowerCase();
    if (cc.operator === 'contains' && val.includes(target)) {
      return getCondColorClass(cc.color);
    }
    if (cc.operator === 'equals' && val === target) {
      return getCondColorClass(cc.color);
    }
  }
  return '';
}

function getCondColorClass(color: string): string {
  switch (color) {
    case 'red': return 'bg-red-50 hover:bg-red-100 dark:bg-red-400/10 dark:hover:bg-red-400/20';
    case 'yellow': return 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-400/10 dark:hover:bg-amber-400/20';
    case 'green': return 'bg-green-50 hover:bg-green-100 dark:bg-green-400/10 dark:hover:bg-green-400/20';
    case 'blue': return 'bg-blue-50 hover:bg-blue-100 dark:bg-blue-400/10 dark:hover:bg-blue-400/20';
    case 'purple': return 'bg-purple-50 hover:bg-purple-100 dark:bg-purple-400/10 dark:hover:bg-purple-400/20';
    default: return '';
  }
}
