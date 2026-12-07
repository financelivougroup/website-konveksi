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
    const selected = props.lifecycleSelected && canViewProductionLifecycleStep(props.lifecycleCurrent, props.lifecycleSelected)
      ? props.lifecycleSelected : props.lifecycleCurrent;
    return <StepperSteps steps={productionLifecycleSteps} current={props.lifecycleCurrent} selected={selected}
      canView={canViewProductionLifecycleStep} onSelect={props.onLifecycleSelect} busy={props.busy} />;
  }
  return <StepperSteps steps={lifecycleSteps} current={props.current} selected={props.selected}
    canView={canViewLifecycleStep} onSelect={props.onSelect} busy={props.busy} />;
}

function StepperSteps<Stage extends string>({ steps, current, selected, canView, onSelect, busy = false }: {
  steps: ReadonlyArray<{ status: Stage; label: string }>;
  current: Stage;
  selected: Stage;
  canView: (current: string, target: string) => boolean;
  onSelect?: (stage: Stage) => void;
  busy?: boolean;
}) {
  return <nav aria-label="Tahap order" aria-busy={busy || undefined} className="mx-auto flex w-full max-w-xl items-start">
    {steps.map((step, index) => {
      const available = EDIT_ANY_STAGE || canView(current, step.status);
      const active = selected === step.status;
      const passed = step.status !== current && available;
      return <div key={step.status} className="relative flex min-w-0 flex-1 flex-col items-center gap-1">
        {index > 0 && <span aria-hidden className={cn('absolute right-1/2 top-4 h-px w-full bg-border', available && 'bg-foreground')} />}
        <Button variant={active ? 'default' : 'outline'} size="icon" disabled={!available || busy}
          onClick={() => { if (available && !busy) onSelect?.(step.status); }}
          aria-label={step.label} aria-current={active ? 'step' : undefined}
          title={!available ? 'Tahap ini belum tersedia' : step.label}
          className={cn('relative z-10 h-8 w-8 rounded-full bg-background text-foreground', active && 'bg-foreground text-background ring-2 ring-foreground ring-offset-2', !active && passed && 'border-foreground')}>
          {!available ? <LockKeyhole className="h-3 w-3" /> : passed ? <Check className="h-4 w-4" /> : <span>{index + 1}</span>}
        </Button>
        <span className={cn('text-[11px] text-muted-foreground', active && 'font-semibold text-foreground')}>{step.label}</span>
      </div>;
    })}
  </nav>;
}
