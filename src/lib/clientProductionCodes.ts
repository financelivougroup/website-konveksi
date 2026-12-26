import { z } from 'zod';

/** Sebagian nama Pancake ditulis "Gena Pants | LVU-PNT-02". Hanya akhiran Product ID barisnya sendiri yang dibuang. */
function withoutProductId(product: string, productId: string): string {
  const suffix = ` | ${productId}`;
  return product.endsWith(suffix) ? product.slice(0, -suffix.length).trim() : product;
}

const text = z.string().trim().min(1);
const pdffRow = z.object({
  code: text.toUpperCase().regex(/^PDFF_(LVU|CSC)-/),
  clientId: text,
  clientCode: text,
  brand: text,
  productId: text,
  product: text,
  quantity: z.number(),
  orderNumber: text,
  date: z.union([z.iso.date(), z.literal('')]),
}).transform(row => ({ ...row, product: withoutProductId(row.product, row.productId) }));

export type PdffOrder = z.infer<typeof pdffRow>;

export function productIdFromClientCode(code?: string | null): string {
  return /^(?:PDFF_)?([A-Z0-9]+(?:-[A-Z0-9]+)+)_B-\d+(?:_PRDN)?$/i.exec(code?.trim() ?? '')?.[1] ?? '';
}

export function requiresPdff(brand: string) {
  return /^(livou|cassca)$/i.test(brand.trim());
}

export function availablePdff(data: unknown): PdffOrder[] {
  // Keep RPC timestamp order within each day, including when two notes share a date.
  const rows = z.array(pdffRow).parse(data).sort((a, b) => b.date.localeCompare(a.date));
  const seen = new Set<string>();
  return rows.filter(({ code }) => {
    if (seen.has(code)) return false;
    seen.add(code);
    return true;
  });
}

export function searchClientOrders(orders: readonly PdffOrder[], keyword: string) {
  const query = keyword.trim().toLowerCase();
  return orders.filter(row => [row.code, row.orderNumber, row.clientCode, row.brand, row.productId, row.product]
    .some(value => value.toLowerCase().includes(query)));
}
