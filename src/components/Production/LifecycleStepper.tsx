import { Check, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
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

/**
 * Stepper horizontal penuh: bulatan kecil dengan label di sampingnya, garis
 * penghubung di antara tahap, dan tahap terpilih dibungkus latar lembut.
 */
function StepperSteps<Stage extends string>({ steps, current, selected, canView, onSelect, busy = false }: {
  steps: ReadonlyArray<{ status: Stage; label: string }>;
  current: Stage;
  selected: Stage;
  canView: (current: string, target: string) => boolean;
  onSelect?: (stage: Stage) => void;
  busy?: boolean;
}) {
  const currentIndex = steps.findIndex((step) => step.status === current);

  return <nav aria-label="Tahap order" aria-busy={busy || undefined} className="flex w-full items-center overflow-x-auto py-1">
    {steps.map((step, index) => {
      const available = EDIT_ANY_STAGE || canView(current, step.status);
      const active = selected === step.status;
      const passed = available && currentIndex > -1 && index < currentIndex;
      const reachable = available && currentIndex > -1 && index <= currentIndex;
      return <div key={step.status} className="flex min-w-max flex-1 items-center last:flex-none">
        <div className={cn('flex min-w-0 items-center gap-2 rounded-full px-2.5 py-1', active && 'bg-muted')}>
          <Button
            variant="ghost"
            size="icon"
            disabled={!available || busy}
            onClick={() => { if (available && !busy) onSelect?.(step.status); }}
            aria-label={step.label}
            aria-current={active ? 'step' : undefined}
            title={!available ? 'Tahap ini belum tersedia' : step.label}
            className={cn(
              'h-6 w-6 shrink-0 rounded-full border p-0 text-[11px] font-semibold',
              passed && 'border-foreground bg-foreground text-background hover:bg-foreground hover:text-background',
              !passed && 'border-border bg-background text-muted-foreground hover:bg-muted',
              active && 'ring-2 ring-foreground/25 ring-offset-1 ring-offset-background',
            )}
          >
            {!available ? <LockKeyhole className="h-3 w-3" /> : passed ? <Check className="h-3.5 w-3.5" /> : <span>{index + 1}</span>}
          </Button>
          <span className={cn(
            'min-w-0 truncate text-[13px] leading-5 text-muted-foreground',
            (passed || active) && 'text-foreground',
            active && 'font-medium',
          )}>{step.label}</span>
        </div>
        {index < steps.length - 1 && (
          <span aria-hidden className={cn('mx-1 h-px min-w-4 flex-1', reachable && currentIndex > index ? 'bg-foreground/60' : 'bg-border')} />
        )}
      </div>;
    })}
  </nav>;
}
