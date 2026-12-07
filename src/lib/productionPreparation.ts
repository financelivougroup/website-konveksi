import { isSamplingProductionEligible } from './sampling.ts';
import type { SamplingProductionSelection, SamplingRequest } from '../types/sampling';
import type { PreparationReadinessItem, PreparationStep, ProductionBomSnapshot, ProductionPreparationReadiness, VariationPlannedQuantity } from '../types/productionPreparation';

/** Pure handoff candidate; persistence must recheck eligibility and atomically save with the order. */
export function createProductionBomSnapshot(
  productionOrderId: string, request: SamplingRequest, selection: SamplingProductionSelection,
): ProductionBomSnapshot {
  if (!productionOrderId.trim()) throw new Error('Production order identity is required');
  if (!isSamplingProductionEligible(request, selection)) throw new Error('Eligible confirmed sampling revision is required');
  const attempt = request.attempts.find(item => item.id === selection.attemptId)!;
  const bom = attempt.bomRevisions.at(-1)!;
  return {
    productionOrderId,
    materialSource: bom.materialSource ?? null,
    source: { ...selection, sampleCode: request.sampleCode, requestRevision: request.revision },
    lines: bom.lines.map(line => ({ ...line })),
    confirmation: { ...bom.confirmation! },
  };
}

function validateQuantity(quantity: number): void {
  if (!Number.isSafeInteger(quantity) || quantity < 0) throw new Error('Quantity must be a nonnegative safe integer');
}

/** Missing is unknown, not zero. This does not validate the positive-cut submission policy. */
export function plannedActualDelta(
  planned: number | null | undefined, actual: number | null | undefined,
): number | null {
  if (planned != null) validateQuantity(planned);
  if (actual != null) validateQuantity(actual);
  return planned == null || actual == null ? null : actual - planned;
}

/** Partial/empty draft plans are allowed; every supplied row must reference one known variation. */
export function copyVariationPlans(
  plans: readonly VariationPlannedQuantity[], knownVariationIds: readonly string[],
): readonly VariationPlannedQuantity[] {
  const known = new Set(knownVariationIds);
  if (known.size !== knownVariationIds.length || knownVariationIds.some(id => !id.trim())) {
    throw new Error('Invalid or duplicate known variation identity');
  }
  const seen = new Set<string>();
  return plans.map(plan => {
    if (!plan.variationId.trim() || !known.has(plan.variationId) || seen.has(plan.variationId)) {
      throw new Error('Unknown or duplicate planned variation identity');
    }
    seen.add(plan.variationId);
    validateQuantity(plan.plannedQuantity);
    return { variationId: plan.variationId, plannedQuantity: plan.plannedQuantity };
  });
}

function validReadyItem(item: PreparationReadinessItem): boolean {
  if (item.ready !== true || !item.picId?.trim() || !item.evidenceRef?.trim() ||
    !item.date || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return false;
  const time = Date.parse(item.date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === item.date;
}

/** Manual substep only: not cutting authorization, actual output, or terminal board status. */
export function derivePreparationStep(readiness: ProductionPreparationReadiness): PreparationStep {
  return [readiness.fabric, readiness.material, readiness.marker].every(validReadyItem)
    ? 'CUTTING' : 'PREPARATION';
}
