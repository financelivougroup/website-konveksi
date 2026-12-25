import { useState, type ComponentType, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { T_TOOLBAR_BTN, T_TOOLBAR_BTN_ACTIVE, T_TOOLBAR_BTN_IDLE } from '@/lib/tableStyles';
import { cn } from '@/lib/utils';

interface ToolPopoverProps {
  icon: ComponentType<{ className?: string }>;
  /** Tulisan di tombol. */
  label: string;
  title: string;
  active: boolean;
  /** Tombol kecil di kanan judul, mis. Reset. */
  action?: { label: string; onClick: () => void } | null;
  align?: 'start' | 'end';
  className?: string;
  children: ReactNode;
}

/** Panel Filter, Sort, dan Kolom: muncul dari tombolnya, Esc atau klik di luar menutup, selalu muat di layar. */
export function ToolPopover({ icon: Icon, label, title, active, action, align = 'start', className, children }: ToolPopoverProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={cn(T_TOOLBAR_BTN, active ? T_TOOLBAR_BTN_ACTIVE : T_TOOLBAR_BTN_IDLE)}>
        <Icon className="size-3.5" /> {label}
      </PopoverTrigger>
      <PopoverContent
        align={align}
        sideOffset={6}
        collisionPadding={12}
        aria-label={title}
        className={cn('flex max-h-[var(--radix-popover-content-available-height)] w-[min(380px,calc(100vw-24px))] flex-col p-0', className)}
      >
        <div className="flex h-11 shrink-0 items-center gap-1 pl-3 pr-1.5">
          <p className="mr-auto text-[13px] font-semibold text-foreground">{title}</p>
          {action && (
            <button type="button" onClick={action.onClick} className="h-8 rounded-md px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
              {action.label}
            </button>
          )}
          <button type="button" aria-label="Tutup" onClick={() => setOpen(false)} className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        {children}
      </PopoverContent>
    </Popover>
  );
}
