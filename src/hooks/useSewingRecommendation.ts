import { useCallback, useEffect, useRef, useState } from 'react';
import { notify } from '@/lib/notify';
import type { Recommendation } from '@/lib/sewingRecommendation';
import * as recommendationSvc from '@/services/sewingRecommendation';

const REFRESH_MS = 5 * 60_000;

/**
 * Daftar rekomendasi beserta centangnya. Semua permintaan berjalan berurutan,
 * jadi mencentang beberapa paket cepat-cepat tidak saling menimpa.
 */
export function useSewingRecommendation() {
  const [data, setData] = useState<Recommendation | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<ReadonlyMap<number, boolean>>(new Map());
  const chain = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(true);
  const enqueue = useCallback((work: () => Promise<void>) => {
    chain.current = chain.current.then(() => (mounted.current ? work() : undefined));
    return chain.current;
  }, []);

  const load = useCallback((announce = false) => enqueue(async () => {
    setLoading(true);
    try {
      setData(await recommendationSvc.read());
      setError(null);
    } catch (failure) {
      setError(failure);
      if (announce) notify.error(failure, 'Rekomendasi gagal dimuat ulang.');
    } finally {
      setLoading(false);
    }
  }), [enqueue]);

  useEffect(() => {
    mounted.current = true;
    void load();
    // Layar yang dibiarkan terbuka tetap berganti hari dan mengikuti stok terbaru.
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [load]);

  const give = useCallback((id: number, given: boolean) => {
    setPending(current => new Map(current).set(id, given));
    void enqueue(async () => {
      try {
        setData(await recommendationSvc.give(id, given));
      } catch (failure) {
        notify.error(failure, 'Paket gagal ditandai.');
        // Paket yang ditolak biasanya sudah diganti; tampilkan daftar terbarunya.
        await recommendationSvc.read().then(setData, () => undefined);
      } finally {
        setPending(current => {
          const next = new Map(current);
          next.delete(id);
          return next;
        });
      }
    });
  }, [enqueue]);

  return { data, error, loading, pending, load, give };
}
