import { supabase } from '@/lib/supabase';
import { createQrCustomerPublishService, readHistoryPublication } from './qrCustomerPublish';

// Authenticated (owner) publish call; the shared client carries the logged-in
// session and the RPC re-checks the owner role server-side.
export const qrCustomerPublish = createQrCustomerPublishService(
  (name, args) => supabase.rpc(name, args),
);

export const getHistoryPublication = (id: string) =>
  readHistoryPublication(id, (name, args) => supabase.rpc(name, args));

export const publishQrCustomerPublication = qrCustomerPublish.publishQrCustomerPublication;
