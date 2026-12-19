import { supabase } from '@/lib/supabase';
import type { SewingRecord } from '@/types/pipeline';

// Same palette indices as PublicScanPage. Never guess based on name or employee id.
const avatarKeys = ['jingga', 'hijau', 'biru', 'ungu'];
export async function reportAvatars() {
  const { data, error } = await supabase.rpc('target_report_avatars');
  const avatars = new Map<number, number>();
  if (!error)
    for (const row of data ?? []) {
      const index = avatarKeys.indexOf(row.avatar_key);
      if (index >= 0) avatars.set(row.staff_id, index);
    }
  return { avatars, error };
}

// Do not truncate historical totals at the REST row limit.
export async function reportSewing() {
  const records: SewingRecord[] = [];
  for (;;) {
    const { data, error, count } = await supabase
      .from('sewing_records')
      .select('id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan,input_by,input_at', {
        count: 'exact',
      })
      .order('id')
      .range(records.length, records.length + 499);
    if (error) return { data: null, error };
    for (const s of data)
      records.push({
        id: s.id,
        workOrderId: s.work_order_id,
        workCode: s.work_code,
        picPenjahit: s.pic_penjahit,
        qtySelesai: s.qty_selesai,
        tanggalLaporan: s.tgl_laporan,
        inputBy: s.input_by,
        inputAt: s.input_at,
      });
    if (count !== null && records.length === count) return { data: records, error: null };
    if (!data.length || count === null || records.length > count)
      return { data: null, error: new Error('Data jahit berubah. Muat ulang laporan.') };
  }
}
