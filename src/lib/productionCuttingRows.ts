import type { WorkOrder, CuttingRecord } from '../types/pipeline';
import type { ProductionPreparation } from '../services/productionPreparation';

// Draft orders have plans before the first pull. Never manufacture a WO for display.
export function cuttingRows(
  plans: ProductionPreparation['plans'],
  workOrders: Pick<WorkOrder, 'id' | 'sourceVariationId' | 'warna' | 'size'>[],
  records: Pick<CuttingRecord, 'workOrderId' | 'totalCutting'>[],
) {
  const source = plans.length ? plans : workOrders.map(wo => ({
    variationId: wo.sourceVariationId ?? wo.id, color: wo.warna, size: wo.size, plannedQuantity: null,
  }));
  return source.map(({ variationId, color, size, plannedQuantity }) => {
    const wo = workOrders.find(item => (item.sourceVariationId ?? item.id) === variationId);
    return {
      id: variationId, workOrderId: wo?.id,
      variation: `${color || '—'} / ${size || '—'}`,
      plan: plannedQuantity ?? '—', planValue: plannedQuantity,
      actualValue: wo ? records.find(item => item.workOrderId === wo.id)?.totalCutting ?? null : null,
    };
  });
}

export function cuttingDifference(plan: number | null, stored: number | null, draft?: string) {
  const actual = draft === undefined ? stored : Number(draft);
  return plan != null && actual != null && Number.isSafeInteger(actual) && actual > 0 ? plan - actual : null;
}
