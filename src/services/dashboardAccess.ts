import { z } from 'zod';
import { supabase } from '@/lib/supabase';

const base = z.enum(['inventory', 'staff', 'finance', 'supervisor']);
const role = z.union([base, z.literal('owner')]);
const level = z.enum(['full', 'edit', 'view', 'none']);
const rules = z.record(z.string(), level);
const id = z.string().uuid();
const me = z.object({ id, role, rules, isGudang:z.boolean().optional(), title:z.string().optional() });
const config = z.object({
  levels: z.record(z.string(), z.array(level).min(1)).optional(),
  roles: z.array(z.object({ id, base, name:z.string(), system:z.boolean(), builtin:z.boolean().optional(), roleKey:z.string().nullable().optional(), rules, revision:z.number().int() })).min(1),
  users: z.array(z.object({ id, base:role, name:z.string(), username:z.string(), department:z.string().nullish(), custom:id.nullable() })),
});
export type AccessConfig = z.infer<typeof config>;
export type RoleDraft = Omit<AccessConfig['roles'][number], 'system' | 'id'> & { id:string|null; members:string[] };

export async function myAccess() {
  const { data, error } = await supabase.rpc('dashboard_access_me');
  if (error) throw error;
  return me.parse(data);
}
export async function readAccess() {
  const { data, error } = await supabase.rpc('dashboard_access_admin');
  if (error) throw error;
  return config.parse(data);
}
export async function saveAccess(draft: RoleDraft) {
  const { data, error } = await supabase.rpc('dashboard_access_save', { p_input:draft });
  if (error) throw new Error(error.code === '23505' ? 'Nama peran sudah digunakan.' :
    /STALE_ROLE|INVALID_MEMBER/.test(error.message) ? 'Data berubah. Muat ulang sebelum menyimpan.' : 'Tidak dapat menyimpan akses.');
  const receipt = id.safeParse(data);
  const fresh = await readAccess().catch(() => null);
  const saved = receipt.success ? receipt.data : null;
  const row = fresh?.roles.find(r => r.id === saved);
  const members = fresh?.users.filter(u => u.custom === saved).map(u => u.id);
  if (!fresh || !saved || (draft.id && saved !== draft.id) || !row || !members ||
      (draft.id === null && row.system) || row.revision !== draft.revision + 1 ||
      row.name !== draft.name || row.base !== draft.base ||
      Object.keys(row.rules).length !== Object.keys(draft.rules).length ||
      Object.entries(row.rules).some(([key,value]) => draft.rules[key] !== value) ||
      members.length !== draft.members.length || members.some(u => !draft.members.includes(u))) {
    throw new Error('Hasil simpan belum terverifikasi. Muat ulang untuk memeriksa.');
  }
  return { fresh, saved };
}
