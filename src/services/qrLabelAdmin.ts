import { supabase } from '@/lib/supabase';
import { createQrLabelService, qrLabelAdminAvailable } from './qrLabels';

// Set only for a verified target with the current contract and Cutting guards.
// In Vite development the label service is enabled so local label issuance can
// be exercised without the production readiness flag; SQL role checks and the
// Cutting guards still govern actual RPC writes. Production still requires
// VITE_QR_LABEL_ADMIN_READY==='true'.
const readiness = import.meta.env.VITE_QR_LABEL_ADMIN_READY;
const devReady = import.meta.env.DEV ? 'true' : readiness;
export const isQrLabelAdmin = (role: string) => qrLabelAdminAvailable(devReady, role);
export const showQrLabelAdmin = (role: string) => qrLabelAdminAvailable(devReady, role);
export const qrLabels = createQrLabelService(import.meta.env.DEV || readiness === 'true', (name, args) => supabase.rpc(name, args));
