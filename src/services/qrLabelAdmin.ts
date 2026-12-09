import { supabase } from '@/lib/supabase';
import { createQrLabelService, qrLabelAdminAvailable } from './qrLabels';

// Set only for a verified target with the current contract and Cutting guards.
const readiness = import.meta.env.VITE_QR_LABEL_ADMIN_READY;
export const isQrLabelAdmin = (role: string) => qrLabelAdminAvailable(readiness, role);
export const showQrLabelAdmin = (role: string) => qrLabelAdminAvailable(import.meta.env.DEV ? 'true' : readiness, role);
export const qrLabels = createQrLabelService(readiness === 'true', (name, args) => supabase.rpc(name, args));
