import { supabase } from '@/lib/supabase';
import { createQrProductScanService } from './qrProductScan';

// Customer-origin URLs are accepted only when they match the configured public origin.
export const qrProductScan = createQrProductScanService(
  (name, args) => supabase.rpc(name, args),
  import.meta.env.VITE_QR_CUSTOMER_ORIGIN,
);
