import { supabase } from '@/lib/supabase';
import { recommendationSchema, type Recommendation } from '@/lib/sewingRecommendation';

const MESSAGES: Record<string, string> = {
  PACKAGE_REPLACED: 'Paket ini sudah diganti karena stok atau jahitannya berubah.',
  PACKAGE_STARTED: 'Paket ini sudah mulai dijahit, jadi tidak bisa dibatalkan.',
  DASHBOARD_ACCESS_DENIED: 'Tidak ada akses untuk tindakan ini.',
};

async function rpc(name: string, args?: Record<string, unknown>): Promise<Recommendation> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(MESSAGES[error.message] ?? error.message);
  const parsed = recommendationSchema.safeParse(data);
  if (!parsed.success) throw new Error('Data rekomendasi tidak terbaca. Muat ulang halaman.');
  return parsed.data;
}

/** Daftar hari ini, antrean, dan yang ditahan. Paket hari ini disusun saat pertama dibuka. */
export const read = () => rpc('sewing_recommendation');

/** Tandai paket sudah atau batal dibagikan; menjawab dengan daftar terbarunya. */
export const give = (id: number, given: boolean) => rpc('sewing_package_give', { p_id: id, p_given: given });
