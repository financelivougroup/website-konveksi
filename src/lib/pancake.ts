/**
 * Aturan tampilan status sinkronisasi Pancake — murni, tanpa IO, supaya bisa
 * diuji tanpa Supabase.
 */

/**
 * Sinkronisasi dijadwalkan tiap menit. Data dianggap terlambat setelah 5 menit
 * tanpa pembaruan: satu siklus terlewat belum memerahkan badge, dua siklus
 * terlewat harus terlihat.
 */
export const PANCAKE_STALE_AFTER_MS = 5 * 60_000;

/** Selang auto-refresh halaman selama halaman terbuka. */
export const PANCAKE_REFRESH_MS = 30_000;

export interface PancakeSyncClock {
  lastSyncedAt: string | null;
  status: 'ok' | 'error' | 'unknown';
}

/** Badge hijau hanya bila status terakhir `ok` DAN umurnya masih segar. */
export function isSyncHealthy(sync: PancakeSyncClock, now: number): boolean {
  if (sync.status !== 'ok' || sync.lastSyncedAt === null) return false;
  const at = Date.parse(sync.lastSyncedAt);
  if (Number.isNaN(at)) return false;
  return now - at <= PANCAKE_STALE_AFTER_MS;
}

/** Umur sinkronisasi dalam bahasa manusia; `null` bila belum/tidak valid. */
export function describeSyncAge(lastSyncedAt: string | null, now: number): string | null {
  if (lastSyncedAt === null) return null;
  const at = Date.parse(lastSyncedAt);
  if (Number.isNaN(at)) return null;
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return 'baru saja';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} menit lalu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  return `${days} hari lalu`;
}
