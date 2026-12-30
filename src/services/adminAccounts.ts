import { supabase } from '@/lib/supabase';

export const accountRoles = ['staff', 'gudang', 'leader', 'supervisor', 'inventory', 'finance'] as const;
export type AccountRole = typeof accountRoles[number];
type Command = { action: 'create'; username: string; displayName: string; role: AccountRole; password: string }
  | { action: 'reset'; userId: string; password: string };

// Live: layanannya di domain Supabase. Lokal: Vite meneruskannya dari alamat yang sama.
const endpoint = import.meta.env.DEV ? '/api/admin/accounts' : `${import.meta.env.VITE_SUPABASE_URL}/api/admin/accounts`;

export async function manageAccount(command: Command) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Masuk ulang sebagai Owner.');
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', cache: 'no-store',
    headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  }).catch(() => null);
  const result = await response?.json().catch(() => null);
  if (response?.ok && result?.ok === true && typeof result.id === 'string' &&
    (command.action === 'create' || result.id === command.userId)) return result.id as string;
  switch (result?.error) {
    case 'FORBIDDEN': throw new Error('Gunakan sesi login Owner untuk mengelola akun non-Owner.');
    case 'CONFLICT': throw new Error('Username sudah digunakan.');
    case 'RATE_LIMITED': throw new Error('Terlalu banyak permintaan. Coba lagi setelah satu menit.');
    case 'INVALID_INPUT': throw new Error('Periksa data akun dan password.');
    default: throw new Error('Hasil belum terkonfirmasi. Muat ulang sebelum mencoba lagi.');
  }
}
