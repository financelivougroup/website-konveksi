import type { ProductionStatus } from '@/types/pipeline';

export const lifecycleSteps: ReadonlyArray<{ status: ProductionStatus; label: string }> = [
  { status: 'NEW', label: 'New' },
  { status: 'PROGRESS', label: 'Progress' },
  { status: 'FINISHED', label: 'Completed' },
  { status: 'INVOICED', label: 'Invoiced' },
];

/** Discard stale navigation when another card opens or its actual status changes. */
export function resolveLifecycleStage(current: ProductionStatus, selection: { stage: ProductionStatus; current: ProductionStatus } | null): ProductionStatus {
  return selection?.current === current && canViewLifecycleStep(current, selection.stage) ? selection.stage : current;
}

/** Viewing history never transitions production. Unknown statuses fail closed. */
export function canViewLifecycleStep(current: string, target: string): boolean {
  const currentIndex = lifecycleSteps.findIndex(step => step.status === current);
  const targetIndex = lifecycleSteps.findIndex(step => step.status === target);
  return targetIndex >= 0 && currentIndex >= targetIndex;
}
