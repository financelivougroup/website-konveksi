import type { LowStockFilters, LowStockRow, LowStockSnapshot, StockBrand } from '../types/lowStock.ts';
import { COLOUR_FIELD_NAMES, SIZE_FIELD_NAMES, variantNumber, variationFieldValue } from './pancakeVariants.ts';

export const LOW_STOCK_LIMIT = 20;
const normalize = (text: string | null) => (text ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

export function stockBrand(name: string | null, productId: string | null): StockBrand | null {
  const brand = normalize(name);
  if (brand === 'LIVOU' || brand === 'CASSCA') return brand;
  // Sebagian Produk Pancake belum memiliki brand_name. Jangan timpa brand yang terisi.
  if (!brand && normalize(productId).startsWith('CSC-')) return 'CASSCA';
  if (!brand && normalize(productId).startsWith('LVU-')) return 'LIVOU';
  return null;
}

export function stockKey(brand: string | null, productId: string | null, color: string | null, size: string | null) {
  const parts = [brand, productId, color, size].map(normalize);
  return parts.every(Boolean) ? JSON.stringify(parts) : null;
}

function activeVariations(snapshot: LowStockSnapshot) {
  const pulled = new Set(snapshot.orders.filter(o => o.status === 'PULLED').map(o => o.id));
  const sewn = new Map<string, number>();
  for (const row of snapshot.sewing) {
    sewn.set(row.work_order_id, (sewn.get(row.work_order_id) ?? 0) + row.qty_selesai);
  }
  // Jumlah order POS bisa masih nol. Antrean fisik dihitung per WO dari hasil potong.
  const queued = new Set(snapshot.cutting
    .filter(row => row.total_cutting > 0 && row.total_cutting > (sewn.get(row.work_order_id) ?? 0))
    .map(row => row.work_order_id));
  const index = new Map<string, Set<string>>();
  for (const wo of snapshot.workOrders) {
    if (!wo.source_order_id || !pulled.has(wo.source_order_id) || !queued.has(wo.id)) continue;
    if (wo.prod_status !== 'PROGRESS' && wo.prod_status !== 'NEW') continue;
    const key = stockKey(wo.brand, wo.product_id, wo.warna, wo.size);
    if (!key) continue;
    const ids = index.get(key) ?? new Set<string>();
    ids.add(normalize(wo.variation_id));
    index.set(key, ids);
  }
  return index;
}

export function buildLowStock(snapshot: LowStockSnapshot) {
  const products = new Map(snapshot.products.map(p => [p.id, p]));
  const active = activeVariations(snapshot);
  const inProduction: LowStockRow[] = [];
  const waitingProduction: LowStockRow[] = [];
  for (const v of snapshot.variants) {
    const p = products.get(v.product_id);
    const sellable = variantNumber(v.sellable);
    if (!p || sellable == null || sellable >= LOW_STOCK_LIMIT) continue;
    const brand = stockBrand(p.brand_name, p.custom_id);
    if (!brand) continue;
    const color = variationFieldValue(v.fields, COLOUR_FIELD_NAMES);
    const size = variationFieldValue(v.fields, SIZE_FIELD_NAMES);
    const key = stockKey(brand, p.custom_id, color, size);
    const ids = key ? active.get(key) : undefined;
    // WO lama tanpa kode varian tetap harus cocok keempat atributnya.
    const matches = ids && (ids.has('') || !normalize(v.display_id) || ids.has(normalize(v.display_id)));
    const rows = matches ? inProduction : waitingProduction;
    rows.push({ id: v.id, brand, product: p.name, productId: p.custom_id, variationId: v.display_id, color, size, sellable });
  }
  const byStock = (a: LowStockRow, b: LowStockRow) => a.sellable - b.sellable
    || a.product.localeCompare(b.product) || a.id.localeCompare(b.id);
  return { inProduction: inProduction.sort(byStock), waitingProduction: waitingProduction.sort(byStock) };
}

export function filterLowStockRows(rows: LowStockRow[], filters: LowStockFilters) {
  const query = normalize(filters.search ?? '');
  return rows.filter(row => (!filters.product || row.product === filters.product)
    && (!filters.color || row.color === filters.color)
    && (!filters.size || row.size === filters.size)
    && (!filters.stock || filters.stock === (row.sellable <= 0 ? 'Habis' : 'Rendah'))
    && (!query || [row.product, row.productId, row.variationId, row.color, row.size].some(value => normalize(value).includes(query))));
}
