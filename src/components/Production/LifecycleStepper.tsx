import { StepTrail } from '@/components/StepTrail';
import { canViewLifecycleStep, lifecycleSteps } from '@/lib/kanbanLifecycle';
import { canViewProductionLifecycleStep, productionLifecycleSteps } from '@/lib/productionLifecycle';
import { EDIT_ANY_STAGE } from '@/lib/stageEditing';
import type { ProductionLifecycleStage } from '@/lib/productionLifecycle';
import type { ProductionStatus } from '@/types/pipeline';

type LegacyProps = {
  current: ProductionStatus;
  selected: ProductionStatus;
  onSelect: (status: ProductionStatus) => void;
};

type LifecycleStepperProps = { busy?: boolean } & (
  | (LegacyProps & { lifecycleCurrent?: undefined; lifecycleSelected?: never; onLifecycleSelect?: never })
  | (Partial<LegacyProps> & {
    lifecycleCurrent: ProductionLifecycleStage;
    lifecycleSelected?: ProductionLifecycleStage;
    onLifecycleSelect?: (stage: ProductionLifecycleStage) => void;
  })
);

/** Explicit physical lifecycle takes precedence; legacy callers keep their existing status API. */
export function LifecycleStepper(props: LifecycleStepperProps) {
  if (props.lifecycleCurrent !== undefined) {
    // Match the mounted stage when the board permits previewing later steps.
    const canPreview = EDIT_ANY_STAGE && props.onLifecycleSelect !== undefined;
    const selected = props.lifecycleSelected && (canPreview || canViewProductionLifecycleStep(props.lifecycleCurrent, props.lifecycleSelected))
      ? props.lifecycleSelected : props.lifecycleCurrent;
    return <StepperSteps steps={productionLifecycleSteps} current={props.lifecycleCurrent} selected={selected}
      canView={canViewProductionLifecycleStep} onSelect={props.onLifecycleSelect} busy={props.busy} />;
  }
  return <StepperSteps steps={lifecycleSteps} current={props.current} selected={props.selected}
    canView={canViewLifecycleStep} onSelect={props.onSelect} busy={props.busy} />;
}

function StepperSteps<Stage extends string>({ steps, current, selected, canView, onSelect, busy }: {
  steps: ReadonlyArray<{ status: Stage; label: string }>;
  current: Stage;
  selected: Stage;
  canView: (current: string, target: string) => boolean;
  onSelect?: (stage: Stage) => void;
  busy?: boolean;
}) {
  const currentIndex = steps.findIndex((step) => step.status === current);
  return <StepTrail
    aria-label="Tahap order"
    busy={busy}
    active={selected}
    onSelect={(stage) => onSelect?.(stage)}
    steps={steps.map((step, index) => ({
      id: step.status,
      label: step.label,
      state: !(EDIT_ANY_STAGE || canView(current, step.status)) ? 'locked' : index < currentIndex ? 'done' : 'open',
    }))}
  />;
}
