import type { OrderEntryDetail } from '@/types/pipeline';
import { costingCandidates, costingValues } from '@/lib/costingRestock';
import { fetchAll, fetchOrderEntry } from './productionOrders';

/** Only the authenticated order projections; no Register Harga defaults or preparation reads. */
export async function fetchRestockPrices(current: OrderEntryDetail, signal: AbortSignal) {
  const history = await fetchAll();
  if (!history.data || signal.aborted) return null;
  for (const candidate of costingCandidates(current, history.data)) {
    if (signal.aborted) return null;
    const { data, error } = await fetchOrderEntry(candidate.id);
    if (error || signal.aborted) return null;
    if (!data || data.id !== candidate.id || !Array.isArray(data.pricing?.components)) continue;
    // Recheck the detail: the order may have changed since the list was read.
    if (!costingCandidates(current, [{ ...data, totalPerPiece: data.pricing.totalPerPiece }]).length) continue;
    const values = costingValues(data.pricing.components);
    if (values.size) return values;
  }
  return null;
}
