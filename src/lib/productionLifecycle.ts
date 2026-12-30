import { EDIT_ANY_STAGE } from './stageEditing.ts';

/** Physical Production Order stages; invoice state is a separate financial axis. */
export type ProductionLifecycleStage =
  | 'REQUEST'
  | 'COSTING'
  | 'RECEIVE'
  | 'PREPARE'
  | 'CUTTING'
  | 'PROGRESS'
  | 'DELIVERY'
  | 'COMPLETED';

export const productionLifecycleSteps: ReadonlyArray<{ status: ProductionLifecycleStage; label: string }> = [
  { status: 'REQUEST', label: 'Request' },
  { status: 'COSTING', label: 'Costing' },
  { status: 'RECEIVE', label: 'Receive' },
  { status: 'PREPARE', label: 'Prepare' },
  { status: 'CUTTING', label: 'Cutting' },
  { status: 'PROGRESS', label: 'Progress' },
  { status: 'DELIVERY', label: 'Delivery' },
  { status: 'COMPLETED', label: 'Completed' },
];

/** Viewing history is not a production transition. Unknown stages fail closed. */
export function canViewProductionLifecycleStep(current: string, target: string): boolean {
  // Viewing an SJ never advances production. DeliveryPage still enforces access.
  if (current === 'PROGRESS' && target === 'DELIVERY') return true;
  const currentIndex = productionLifecycleSteps.findIndex(step => step.status === current);
  const targetIndex = productionLifecycleSteps.findIndex(step => step.status === target);
  return targetIndex >= 0 && currentIndex >= targetIndex;
}

/** Reset local selection when the authoritative current stage changes.
 * Owners must clear selection when switching orders, even at the same stage.
 */
export function resolveProductionLifecycleStage(
  current: ProductionLifecycleStage,
  selection: { stage: ProductionLifecycleStage; current: ProductionLifecycleStage } | null,
): ProductionLifecycleStage {
  if (!selection || (selection.current !== 'COMPLETED' && current === 'COMPLETED')) return current;
  if (selection.current === 'RECEIVE' && selection.stage === 'RECEIVE' && current === 'PREPARE') return current;
  if (EDIT_ANY_STAGE) return selection.stage;
  return selection.current === current && canViewProductionLifecycleStep(current, selection.stage) ? selection.stage : current;
}