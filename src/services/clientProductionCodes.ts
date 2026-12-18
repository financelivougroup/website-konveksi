import { supabase } from '@/lib/supabase';
import { availablePdff } from '@/lib/clientProductionCodes';

export async function fetchAvailablePdff() {
  const { data, error } = await supabase.rpc('order_entry_available_pdff');
  if (error) throw error;
  return availablePdff(data);
}
