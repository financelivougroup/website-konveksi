import { supabase } from '@/lib/supabase';

/**
 * Roster yang dikembalikan `public.target_bonus_scope()`.
 *
 * RPC hanya memberi identitas (staffId + nama) orang yang boleh dilihat
 * pemanggil. Nominal bonus dihitung halaman dari baris Target Jahit yang
 * sudah di-enrich (benefitAmount), bukan dari RPC — supaya tidak ada gaji
 * atau angka lain yang ikut terbaca.
 */
export interface BonusTargetRosterEntry {
  staffId: number;
  name: string;
}

export interface BonusTargetPayment {
  staffId: number;
  date: string;
  amount: number;
  ref: string;
}

export interface TargetBonusScope {
  team: boolean;
  name: string | null;
  entries: BonusTargetRosterEntry[];
  payments: BonusTargetPayment[];
}

function invalid(message: string): Error {
  return new Error(message);
}

function parseScope(raw: unknown): TargetBonusScope {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || typeof value !== 'object') throw invalid('Respons Bonus Target tidak valid.');
  const obj = value as Record<string, unknown>;
  if (typeof obj.team !== 'boolean') throw invalid('Respons Bonus Target tidak valid: team.');
  if (obj.name !== null && typeof obj.name !== 'string') throw invalid('Respons Bonus Target tidak valid: name.');
  if (!Array.isArray(obj.entries)) throw invalid('Respons Bonus Target tidak valid: entries.');
  if (!Array.isArray(obj.payments)) throw invalid('Respons Bonus Target tidak valid: payments.');

  const entries: BonusTargetRosterEntry[] = [];
  for (const item of obj.entries) {
    if (!item || typeof item !== 'object') throw invalid('Respons Bonus Target tidak valid: roster.');
    const row = item as Record<string, unknown>;
    const staffId = Number(row.staffId);
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (!Number.isInteger(staffId) || staffId <= 0 || !name) {
      throw invalid('Respons Bonus Target tidak valid: roster.');
    }
    entries.push({ staffId, name });
  }

  const payments: BonusTargetPayment[] = [];
  for (const item of obj.payments) {
    if (!item || typeof item !== 'object') throw invalid('Respons Bonus Target tidak valid: pembayaran.');
    const row = item as Record<string, unknown>;
    const staffId = Number(row.staffId);
    const date = typeof row.date === 'string' ? row.date.trim() : '';
    const amount = Number(row.amount);
    const ref = typeof row.ref === 'string' ? row.ref.trim() : '';
    if (!Number.isInteger(staffId) || staffId <= 0 || !date || !Number.isFinite(amount) || amount <= 0 || !ref) {
      throw invalid('Respons Bonus Target tidak valid: pembayaran.');
    }
    payments.push({ staffId, date, amount, ref });
  }

  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : null;
  return { team: obj.team, name, entries, payments };
}

/**
 * Ambil cakupan Bonus Target dari RPC. Semua kegagalan (termasuk
 * `TARGET_DENIED`) dikembalikan sebagai error dan pemanggil harus gagal
 * tertutup — jangan menebak cakupan dari `profiles.orang_id`.
 */
export async function fetchTargetBonusScope(): Promise<{ data: TargetBonusScope | null; error: Error | null }> {
  const { data, error } = await supabase.rpc('target_bonus_scope');
  if (error) return { data: null, error };
  try {
    return { data: parseScope(data), error: null };
  } catch (cause) {
    return { data: null, error: cause instanceof Error ? cause : invalid('Respons Bonus Target tidak valid.') };
  }
}

/** Alias nama pendek untuk pemanggil yang sudah memakai `fetchScope`. */
export const fetchScope = fetchTargetBonusScope;
