import { Check, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface TrailStep<Id extends string> {
  id: Id;
  label: string;
  /** `done` sudah lewat, `open` sedang atau bisa dibuka, `locked` belum tersedia. */
  state: 'done' | 'open' | 'locked';
}

interface StepTrailProps<Id extends string> {
  steps: readonly TrailStep<Id>[];
  active: Id | null;
  /** Tanpa `onSelect` langkahnya hanya penanda, tidak bisa diklik. */
  onSelect?: (id: Id) => void;
  busy?: boolean;
  'aria-label': string;
}

/** Di HP barisnya digeser; langkah yang aktif selalu dibawa ke layar. */
function reveal(node: HTMLElement | null) {
  node?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
}

/**
 * Penanda langkah bersama untuk detail produksi, Sampling, dan Expense:
 * bulatan dengan label di sampingnya, garis di antaranya, langkah aktif
 * dibungkus latar lembut. Di HP hanya langkah aktif yang berlabel
 * (`kanban-mobile.css`), jadi semuanya muat tanpa digeser.
 */
export function StepTrail<Id extends string>({ steps, active, onSelect, busy = false, 'aria-label': ariaLabel }: StepTrailProps<Id>) {
  return (
    <nav data-step-trail="" aria-label={ariaLabel} aria-busy={busy || undefined} className="flex w-full min-w-0 flex-1 items-center overflow-x-auto p-1">
      {steps.map((step, index) => {
        const current = step.id === active;
        const locked = step.state === 'locked';
        const mark = locked ? <LockKeyhole className="h-3 w-3" /> : step.state === 'done' ? <Check className="h-3.5 w-3.5" /> : <span>{index + 1}</span>;
        const dot = cn(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border p-0 text-[11px] font-semibold',
          step.state === 'done'
            ? 'border-foreground bg-foreground text-background hover:bg-foreground hover:text-background'
            : 'border-border bg-background text-muted-foreground hover:bg-muted',
          current && 'ring-2 ring-foreground/25 ring-offset-1 ring-offset-background',
        );
        return (
          <div key={step.id} ref={current ? reveal : undefined} data-step={step.id} data-step-state={step.state} className="flex min-w-max flex-1 items-center last:flex-none">
            <div className={cn('flex min-w-0 items-center gap-1 rounded-full px-1 py-1', current && 'bg-muted')}>
              {onSelect ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={locked || busy}
                  onClick={() => { if (!locked && !busy) onSelect(step.id); }}
                  aria-label={step.label}
                  aria-current={current ? 'step' : undefined}
                  title={locked ? 'Tahap ini belum tersedia' : step.label}
                  className={dot}
                >
                  {mark}
                </Button>
              ) : <span data-step-dot="" aria-current={current ? 'step' : undefined} className={dot}>{mark}</span>}
              <span className={cn(
                'min-w-0 truncate pr-1 text-[12px] leading-5 text-muted-foreground',
                (step.state === 'done' || current) && 'text-foreground',
                current && 'font-medium',
              )}>{step.label}</span>
            </div>
            {index < steps.length - 1 && (
              <span aria-hidden className={cn('mx-0.5 h-px min-w-1 flex-1', step.state === 'done' ? 'bg-foreground/60' : 'bg-border')} />
            )}
          </div>
        );
      })}
    </nav>
  );
}
