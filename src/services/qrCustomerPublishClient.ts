import { supabase } from '@/lib/supabase';
import { createQrCustomerPublishService } from './qrCustomerPublish';

// Authenticated (owner) publish call; the shared client carries the logged-in
// session and the RPC re-checks the owner role server-side.
export const qrCustomerPublish = createQrCustomerPublishService(
  (name, args) => supabase.rpc(name, args),
);

export const publishQrCustomerPublication = qrCustomerPublish.publishQrCustomerPublication;
