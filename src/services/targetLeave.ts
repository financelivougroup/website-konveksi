import { supabase } from '@/lib/supabase';
import type { TargetLeaveDay } from '@/lib/targetLeave';

function validDay(value: unknown): value is TargetLeaveDay {
  if (!value || typeof value !== 'object') return false;
  const { staff_id, date, days } = value as Partial<TargetLeaveDay>;
  return typeof staff_id === 'number' && Number.isSafeInteger(staff_id) && staff_id > 0 &&
    (days === 0.5 || days === 1) && typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
}

export async function fetchTargetLeaveDays(): Promise<{data: TargetLeaveDay[]; error: Error | null}> {
  try {
    const { data, error } = await supabase.rpc('target_leave_days');
    if (!error && Array.isArray(data) && data.every(validDay)) return { data, error: null };
  } catch {
    // A failed read must never be treated as zero leave.
  }
  return { data: [], error: new Error('Izin untuk Target Jahit gagal dimuat.') };
}

export interface TargetLeaveType { code: string; name: string; enabled: boolean }

function validType(value: unknown): value is TargetLeaveType {
  if (!value || typeof value !== 'object') return false;
  const { code, name, enabled } = value as Partial<TargetLeaveType>;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) &&
    typeof name === 'string' && !!name.trim() && typeof enabled === 'boolean';
}

export async function fetchTargetLeaveTypes(): Promise<TargetLeaveType[]> {
  const { data, error } = await supabase.rpc('target_leave_types');
  if (error || !Array.isArray(data) || !data.every(validType)) throw new Error('Jenis izin gagal dimuat.');
  return data;
}

export async function saveTargetLeaveType(item: TargetLeaveType): Promise<void> {
  const { data, error } = await supabase.rpc('target_leave_type_save', {
    p_code: item.code, p_name: item.name, p_enabled: item.enabled,
  });
  if (error?.code === '23514') throw new Error('Pengaturan terkunci karena bulan sudah final.');
  if (error || !validType(data) || data.code !== item.code || data.name !== item.name || data.enabled !== item.enabled) {
    throw new Error('Penyimpanan jenis izin belum terkonfirmasi. Muat ulang sebelum mencoba lagi.');
  }
}
