import { supabase } from '@/lib/supabase';
import { createQrProductScanService } from './qrProductScan';

// Customer-origin URLs are accepted only when they match the configured public origin.
// The tailor probe lets a /scan/ URL carrying a printed tailor token surface
// the tailor-label error instead of product-not-found (ScanRpc stays product-only).
export const qrProductScan = createQrProductScanService(
  (name, args) => supabase.rpc(name, args),
  import.meta.env.VITE_QR_CUSTOMER_ORIGIN,
  async (token: string) => {
    const { error } = await supabase.rpc('qr_public_tailor_scan', { p_token: token });
    if (!error) return true;
    if (error.message.includes('QR_TAILOR_NOT_FOUND')) return false;
    throw new Error(error.message);
  },
);
