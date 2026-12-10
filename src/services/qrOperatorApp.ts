import { createClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { createQrOperatorService } from './qrOperator';

// Separate from the demo and label-print gates. SQL authorization and activation
// still govern actual writes even in an explicitly opted-in frontend build.
// In Vite development the operator station is available (App.tsx already
// lazy-loads it in DEV); production still requires VITE_QR_OPERATOR_READY==='true'.
export const isQrOperatorAvailable = () => import.meta.env.DEV || import.meta.env.VITE_QR_OPERATOR_READY === 'true';

export function connectQrOperator(actorId: string) {
  // Pin every request to the same checked session. Do not let a shared client
  // implicitly switch JWTs between the actor check and the actual RPC.
  const client = (token: string) => createClient(import.meta.env.VITE_SUPABASE_URL,
    import.meta.env.VITE_SUPABASE_ANON_KEY, { accessToken: async () => token });
  return createQrOperatorService({
    enabled: isQrOperatorAvailable(),
    actorId,
    workerOrigin: import.meta.env.VITE_R2_SIGN_ENDPOINT ?? '',
    customerOrigin: import.meta.env.VITE_QR_CUSTOMER_ORIGIN,
    async session() {
      const { data, error } = await supabase.auth.getSession();
      return error || !data.session ? null : { actorId: data.session.user.id, token: data.session.access_token };
    },
    rpc: (name, args, token) => client(token).rpc(name, args).abortSignal(AbortSignal.timeout(30_000)),
    upload: (path, options) => fetch(path, { ...options, signal: AbortSignal.timeout(75_000) }),
    async stagePics(station, token) {
      const { data, error } = await client(token).from('register_penjahit')
        .select('id,pic_penjahit,posisi,status').order('pic_penjahit');
      if (error) throw error;
      const positions = station === 'kancing' ? ['penjahit', 'finishing'] : ['finishing'];
      return (data ?? []).filter(row => positions.includes(row.posisi?.trim().toLowerCase() ?? '')
        && row.status?.trim().toLowerCase() === 'aktif' && Number.isInteger(row.id) && row.id > 0
        && typeof row.pic_penjahit === 'string' && row.pic_penjahit.trim())
        .map(row => ({ id: row.id as number, name: row.pic_penjahit as string }));
    },
  });
}
