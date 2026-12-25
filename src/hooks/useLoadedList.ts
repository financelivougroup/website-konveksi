import { useCallback, useEffect, useState } from 'react';
import { notify } from '@/lib/notify';

interface Loaded<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/** Layanan yang melempar error diperlakukan sama dengan yang mengembalikannya. */
async function read<T>(load: () => Promise<Loaded<T>>): Promise<Loaded<T>> {
  try {
    return await load();
  } catch (error) {
    return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
  }
}

/**
 * Daftar milik satu halaman: pemuatan awal, coba lagi, dan muat ulang setelah menyimpan.
 *
 * Gagal memuat dibedakan dari daftar kosong, supaya halaman tidak menulis
 * "Belum ada …" padahal koneksinya yang putus. Muat ulang yang gagal tidak
 * mengosongkan baris yang sudah tampil.
 *
 * `load` harus stabil (fungsi tingkat modul) karena menjadi dependensi efek.
 */
export function useLoadedList<T>(load: () => Promise<Loaded<T>>) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void read(load).then((result) => {
      if (cancelled) return;
      setError(result.error?.message ?? null);
      if (!result.error) setItems(result.data ?? []);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [load, attempt]);

  const retry = useCallback(() => {
    setLoading(true);
    setAttempt((value) => value + 1);
  }, []);

  const refresh = useCallback(async () => {
    const result = await read(load);
    if (result.error) {
      notify.error(result.error, 'Data gagal dimuat ulang.');
      return;
    }
    setItems(result.data ?? []);
  }, [load]);

  return { items, setItems, loading, error, retry, refresh };
}
