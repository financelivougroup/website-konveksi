import { ORDER_PRICE_COMPONENTS, type OrderEntryOverview } from '../types/pipeline.ts';
import { productIdFromClientCode } from './clientProductionCodes.ts';
import { kanbanOrderHistory } from './kanbanOrderHistory.ts';

type Order = Pick<OrderEntryOverview, 'id' | 'brand' | 'productId' | 'productionCode' | 'clientProductionCode' | 'createdAt' | 'status'>;
type Candidate = Order & Pick<OrderEntryOverview, 'totalPerPiece'>;
const normalize = (value?: string | null) => value?.trim().toUpperCase() ?? '';

function identity(order: Order) {
  // Either column may contain the client code on imported orders. Never join on P or a sample/name.
  const ids = new Set([order.productId, productIdFromClientCode(order.productionCode),
    productIdFromClientCode(order.clientProductionCode)].map(normalize).filter(Boolean));
  const [id] = ids;
  return ids.size === 1 && !/^P\d+$/.test(id) ? id : null;
}

export function costingCandidates<T extends Candidate>(current: Order, history: readonly T[]): T[] {
  const brand = normalize(current.brand);
  const product = identity(current);
  const batch = kanbanOrderHistory(current.productionCode, current.clientProductionCode).restock;
  if (!brand || !product || batch === 0 || current.status === 'CANCELLED') return [];
  const date = Date.parse(current.createdAt);
  return history.flatMap(row => {
    if (!row.id || row.id === current.id || row.status === 'CANCELLED' || normalize(row.brand) !== brand
      || identity(row) !== product || !Number.isSafeInteger(row.totalPerPiece) || row.totalPerPiece <= 0) return [];
    const ordinal = kanbanOrderHistory(row.productionCode, row.clientProductionCode).restock;
    const time = Date.parse(row.createdAt);
    // Internal B survives backdating and tied import timestamps. Only use dates if B is unavailable.
    if (batch != null && ordinal != null) {
      if (ordinal >= batch) return [];
    } else if (!(time < date)) return [];
    return [{ row, rank: batch == null ? -1 : ordinal ?? -1, time }];
  }).sort((a, b) => b.rank - a.rank || b.time - a.time || b.row.id.localeCompare(a.row.id))
    .map(item => item.row);
}

const editable = new Set<string>(ORDER_PRICE_COMPONENTS.map(row => row.key).filter(key => key !== 'material_basic'));

export function costingValues(components: readonly { key: string; value: number | null }[]) {
  const prices = new Map<string, number>();
  for (const { key, value } of components) {
    if (!editable.has(key) || value == null) continue;
    if (prices.has(key) || !Number.isInteger(value) || value < 0 || value > 2147483647) return new Map<string, number>();
    prices.set(key, value);
  }
  if (![...prices.values()].some(value => value > 0)) prices.clear();
  return prices;
}
