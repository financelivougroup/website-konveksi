import type { ComponentType, KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

/**
 * Tab dan penukar tampilan bersama. Gayanya sama dengan `ui/tabs` (baki abu-abu,
 * pilihan aktif putih) supaya tidak tertukar dengan tombol utama yang hitam.
 * Kalau tidak muat, barisnya digeser, bukan patah ke baris kedua.
 */
export interface PillTabItem<T extends string> {
  id: T;
  label: string;
  icon?: ComponentType<{ className?: string }>;
}

interface Props<T extends string> {
  items: PillTabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  /** Kelas tambahan pada kontainer — mis. `ml-auto` saat tab dipasangkan toggle. */
  className?: string;
  /** `sm` = jarak dalam lebih rapat untuk penukar tampilan di toolbar. */
  size?: 'sm';
  'aria-label'?: string;
}

export function PillTabs<T extends string>({
  items,
  active,
  onChange,
  className,
  size,
  'aria-label': ariaLabel,
}: Props<T>) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = items.findIndex((item) => item.id === active);
    const next = event.key === 'ArrowRight' ? index + 1
      : event.key === 'ArrowLeft' ? index - 1
        : event.key === 'Home' ? 0
          : event.key === 'End' ? items.length - 1
            : null;
    if (next === null) return;
    event.preventDefault();
    const target = (next + items.length) % items.length;
    onChange(items[target].id);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn('inline-flex h-8 w-fit max-w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5 [scrollbar-width:none] pointer-coarse:h-10 [&::-webkit-scrollbar]:hidden', className)}
    >
      {items.map((item) => {
        const isActive = item.id === active;
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(item.id)}
            className={cn(
              'inline-flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md text-[12px] font-medium outline-none transition-[color,background-color,box-shadow,scale] duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              size === 'sm' ? 'px-2.5' : 'px-3',
              isActive ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {Icon && <Icon className="size-3.5 shrink-0" />}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
