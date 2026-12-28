import { useEffect, useRef, useState } from 'react';
import { friendlyError } from '@/lib/friendlyError';

type Result<T> = { data: T; error: null } | { data: null; error: { message: string } };
export async function valueOfResult<T>(request: Promise<Result<T>>): Promise<T> {
  const result = await request;
  if (result.error) throw new Error(result.error.message);
  return result.data;
}
function message(error: unknown) {
  return friendlyError(error, 'Tidak dapat menghubungi server.');
}
export function useRead<T>(load: () => Promise<T>) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ load: typeof load; version: number; data?: T; error?: string }>();
  useEffect(() => {
    let active = true;
    load().then(
      (data) => {
        if (active) setResult({ load, version, data });
      },
      (error) => {
        if (active) setResult({ load, version, error: message(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [load, version]);
  const current = result?.load === load && result.version === version ? result : null;
  return { data: current?.data, error: current?.error, loading: !current, reload: () => setVersion((v) => v + 1) };
}
export function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
const currency = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
export const rp = (x: number | null) => (x == null ? '—' : currency.format(x));
export const stamp = (x: string | null) =>
  x ? new Date(x).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }) : '—';
export const day = (x: string | null) => (x ? x.split('-').reverse().join('/') : '—');
export const directionNames = { DEBIT: 'Keluar', CREDIT: 'Masuk' };
/** Tombol di dalam baris tabel; marginnya menjaga tinggi baris tetap 37px. */
export const ROW_BUTTON = 'h-7 px-2 sm:-my-1';
