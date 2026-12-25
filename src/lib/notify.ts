import { toast } from 'sonner';
import { friendlyError } from '@/lib/friendlyError';
import type { PermanentDeleteResult } from '@/types/permanentDeletion';

/**
 * Satu-satunya jalur pesan berhasil dan gagal di dashboard.
 *
 *   notify.success('Invoice dibuat.')
 *   notify.error(error, 'Invoice gagal dibuat.')
 *
 * Kesalahan isian tetap ditulis di bawah isiannya, bukan lewat notifikasi.
 */
export const notify = {
  success: (message: string) => { toast.success(message); },
  info: (message: string) => { toast.info(message); },
  /** Pesan gagal tampil lebih lama karena biasanya perlu ditindaklanjuti. */
  error: (error: unknown, fallback?: string, duration = 8000) => { toast.error(friendlyError(error, fallback), { duration }); },
};

/** Kabar setelah hapus permanen, termasuk media yang belum ikut terhapus. */
export function notifyDeleted(result: PermanentDeleteResult, noun: string) {
  notify.success(`${result.deletedIds.length} ${noun} dihapus permanen.`);
  if (result.cleanupPending > 0 || result.cleanupError) notify.info('Pembersihan media masih tertunda. Periksa status pembersihan.');
}
