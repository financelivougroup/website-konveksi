import { supabase } from '@/lib/supabase';
import { readCompleteSources, readKeysetPages } from '@/lib/readKeysetPages';
import { LOW_STOCK_LIMIT } from '@/lib/lowStock';
import type { LowStockSnapshot } from '@/types/lowStock';

// ID numerik Jan (livou) di Pancake. Membership, bukan kesamaan seluruh array.
const JAN_SUPPLIER_ID = 5119;

function readRows<T>(table: string, columns: string, ids?: string[]): Promise<T[]> {
  return readKeysetPages<T & { id: string }>(async (after) => {
    let query = supabase.from(table).select(columns).order('id').limit(500);
    if (after !== null) query = query.gt('id', after);
    if (table === 'pancake_products') {
      query = query.is('deleted_at', null).contains('raw', { supplier_product_ids: [JAN_SUPPLIER_ID] });
    }
    if (table === 'pancake_variations') {
      query = query.is('deleted_at', null).lt('sellable', LOW_STOCK_LIMIT).in('product_id', ids ?? []);
    }
    if (table === 'production_orders') query = query.eq('status', 'PULLED');
    if (table === 'work_orders') query = query.in('prod_status', ['NEW', 'PROGRESS']);
    if (table === 'cutting_records' || table === 'sewing_records') query = query.in('work_order_id', ids ?? []);
    const { data, error } = await query;
    if (error) throw new Error(`${table}: ${error.message}`);
    return data as unknown as (T & { id: string })[];
  });
}

// Batasi panjang URL PostgREST, dan jangan baca seluruh riwayat jahit.
async function related<T>(table: string, columns: string, parents: { id: string }[]): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < parents.length; i += 80) {
    rows.push(...await readRows<T>(table, columns, parents.slice(i, i + 80).map(p => p.id)));
  }
  return rows;
}

export async function fetchLowStock(): Promise<LowStockSnapshot> {
  const sources = await readCompleteSources<Pick<LowStockSnapshot, 'products' | 'orders' | 'workOrders'>>({
    products: () => readRows('pancake_products', 'id,custom_id,name,brand_name'),
    orders: () => readRows('production_orders', 'id,status'),
    workOrders: () => readRows('work_orders', 'id,source_order_id,prod_status,brand,product_id,variation_id,warna,size'),
  });
  const details = await readCompleteSources<Pick<LowStockSnapshot, 'variants' | 'cutting' | 'sewing'>>({
    variants: () => related('pancake_variations', 'id,product_id,display_id,fields,sellable', sources.products),
    cutting: () => related('cutting_records', 'id,work_order_id,total_cutting', sources.workOrders),
    sewing: () => related('sewing_records', 'id,work_order_id,qty_selesai', sources.workOrders),
  });
  return { ...sources, ...details };
}
