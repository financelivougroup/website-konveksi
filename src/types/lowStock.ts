export type StockBrand = 'LIVOU' | 'CASSCA';

/** Proyeksi baca saja, bukan salinan raw POS. */
export interface LowStockSnapshot {
  products: { id: string; custom_id: string | null; name: string; brand_name: string | null }[];
  variants: { id: string; product_id: string; display_id: string | null; fields: unknown; sellable: number | string | null }[];
  orders: { id: string; status: string }[];
  workOrders: {
    id: string; source_order_id: string | null; prod_status: string;
    brand: string | null; product_id: string | null; variation_id: string | null;
    warna: string | null; size: string | null;
  }[];
  cutting: { work_order_id: string; total_cutting: number }[];
  sewing: { work_order_id: string; qty_selesai: number }[];
}

export interface LowStockRow {
  id: string;
  brand: StockBrand;
  product: string;
  productId: string | null;
  variationId: string | null;
  color: string | null;
  size: string | null;
  sellable: number;
}

export interface LowStockFilters {
  search?: string;
  product?: string;
  color?: string;
  size?: string;
  stock?: string;
}
