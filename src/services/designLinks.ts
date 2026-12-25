import { supabase } from '@/lib/supabase';
import { parseDesignLinks, type DesignLink } from '@/lib/designLinks';

export async function list(): Promise<DesignLink[]> {
  const { data, error } = await supabase.rpc('design_product_links');
  if (error) throw new Error(error.message);
  return parseDesignLinks(data);
}

/** `sampleCode: null` melepas sambungan. */
export async function save(link: Pick<DesignLink, 'clientId' | 'productId' | 'sampleCode'>): Promise<void> {
  const { data, error } = await supabase.rpc('design_product_link_set', {
    p_input: { clientId: link.clientId, productId: link.productId, sampleCode: link.sampleCode },
  });
  if (error) throw new Error(/FORBIDDEN|DASHBOARD_ACCESS_DENIED/.test(error.message) ? 'Hanya Owner atau Inventory yang dapat menyambungkan nama produk.' : error.message);
  const saved = data as { productId?: string; sampleCode?: string | null } | null;
  if (saved?.productId !== link.productId.trim().toUpperCase() || (saved?.sampleCode ?? null) !== link.sampleCode) {
    throw new Error('Penyimpanan belum terkonfirmasi. Muat ulang lalu periksa.');
  }
}
