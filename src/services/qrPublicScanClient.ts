import { supabase } from '@/lib/supabase';
import { createQrPublicScanService } from './qrPublicScan';

// Public (anon) lookup behind /scan/{token}; the SQL switch governs access.
export const qrPublicScan = createQrPublicScanService(
  (name, args) => supabase.rpc(name, args),
);
