import { ORDER_PRICE_COMPONENTS } from '../types/pipeline.ts';

/**
 * Price completeness rule for the order form.
 *
 * A Request draft is allowed to have no price at all: the samples are still
 * waiting for the client to buy the fabric, so all-zero or all-empty components
 * mean "belum diisi", not "harga Rp0". Completeness is only enforced once the
 * operator actually starts entering a price.
 */
export function priceDraftIssue(components: readonly { value: number | null }[], total: number): string | null {
  if (!components.some(component => (component.value ?? 0) > 0)) return null;
  if (components.some(component => component.value == null) || total <= 0) {
    return 'Total harga per potong harus lebih dari Rp0';
  }
  return null;
}

/** Number of price components every order carries; guards silent schema drift. */
export const ORDER_PRICE_COMPONENT_COUNT = ORDER_PRICE_COMPONENTS.length;
