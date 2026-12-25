import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Plus } from 'lucide-react';

import { Command, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { filterDesignGroups, type SamplingDesignGroup } from '@/lib/samplingDesign';
import { cn } from '@/lib/utils';

interface SamplingDesignPickerProps {
  groups: SamplingDesignGroup[];
  /** Id request sampling, atau id Register untuk desain tanpa attempt. */
  value: string;
  disabled?: boolean;
  onSelect: (id: string) => void;
}

const rowClass = 'cursor-pointer gap-2 rounded-md px-2 max-md:min-h-11';

/** Produk dulu, workcode sample di dalamnya; satu produk terbuka dalam satu waktu. */
export function SamplingDesignPicker({ groups, value, disabled, onSelect }: SamplingDesignPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string[]>([]);

  const current = groups.find(group => value && (group.registerId === value || group.attempts.some(attempt => attempt.id === value)));
  const currentCode = current?.attempts.find(attempt => attempt.id === value)?.sampleCode ?? current?.code;
  const visible = filterDesignGroups(groups, query);
  const sameName = (product: string) => groups.filter(group => group.product.toLowerCase() === product.toLowerCase()).length > 1;

  function changeOpen(next: boolean) {
    setOpen(next);
    if (next) { setQuery(''); setExpanded(current ? [current.code] : []); }
  }

  function changeQuery(next: string) {
    const found = filterDesignGroups(groups, next);
    setQuery(next);
    setExpanded(next.trim() ? found.filter(group => group.byCode || found.length === 1).map(group => group.code) : current ? [current.code] : []);
  }

  function toggle(code: string) {
    setExpanded(codes => codes.includes(code) ? codes.filter(item => item !== code) : query.trim() ? [...codes, code] : [code]);
  }

  function pick(id: string) {
    onSelect(id);
    setOpen(false);
  }

  return <Popover open={open} onOpenChange={changeOpen} modal>
    <PopoverTrigger asChild>
      <button
        type="button"
        role="combobox"
        aria-label="Desain sebelumnya"
        aria-expanded={open}
        disabled={disabled}
        className="flex h-10 w-full items-center justify-between gap-2 rounded-xl border border-input bg-transparent px-3 py-2 text-left text-[13px] shadow-sm ring-offset-background focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 max-md:h-11"
      >
        <span className={cn('min-w-0 truncate', !current && 'text-muted-foreground')} title={current ? `${current.product} · ${currentCode}` : undefined}>
          {current ? `${current.product} · ${currentCode}` : 'Pilih desain sebelumnya'}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 opacity-50" />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" collisionPadding={12} className="w-[var(--radix-popover-trigger-width)] min-w-[min(320px,calc(100vw-24px))] rounded-xl p-0">
      <Command shouldFilter={false} defaultValue={value || undefined} className="rounded-xl [&_[data-slot=command-input-wrapper]]:h-11 [&_[data-slot=command-input-wrapper]]:shrink-0">
        <CommandInput className="outline-none focus-visible:outline-none" placeholder="Cari produk atau kode…" value={query} onValueChange={changeQuery} />
        <CommandList className="max-h-[min(360px,calc(var(--radix-popover-content-available-height)-3rem))] overscroll-contain">
          {!query.trim() && <>
            <CommandGroup>
              <CommandItem value="new" onSelect={() => pick('new')} className={cn(rowClass, 'h-9')}>
                <Plus aria-hidden="true" className="size-4" />Desain baru
              </CommandItem>
            </CommandGroup>
            <CommandSeparator className="mx-0" />
          </>}
          {visible.length === 0 ? <p role="status" className="px-3 py-6 text-center text-sm text-muted-foreground">Desain tidak ditemukan</p> : <CommandGroup>
            {visible.map(group => {
              const expandable = group.attempts.length > 0;
              const isOpen = expandable && expanded.includes(group.code);
              const total = groups.find(item => item.code === group.code)?.attempts.length ?? 0;
              return <div key={group.code} role="presentation">
                <CommandItem
                  value={`produk ${group.code}`}
                  data-design-group={group.code}
                  data-state={expandable ? (isOpen ? 'open' : 'closed') : undefined}
                  aria-label={expandable ? `${group.product}, ${total} attempt, ${isOpen ? 'terbuka' : 'tertutup'}` : `${group.product}, dari Register`}
                  onSelect={() => expandable ? toggle(group.code) : pick(group.registerId!)}
                  className={cn(rowClass, 'h-9')}
                >
                  {expandable
                    ? <ChevronRight aria-hidden="true" className={cn('size-4 transition-transform duration-150 motion-reduce:transition-none', isOpen && 'rotate-90')} />
                    : <span aria-hidden="true" className="size-4 shrink-0" />}
                  <span className="min-w-0 flex-1 truncate font-medium" title={group.product}>
                    {group.product}{sameName(group.product) && <span className="ml-1.5 font-normal text-muted-foreground">{group.code}</span>}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{expandable ? `${total} attempt` : 'Register'}</span>
                </CommandItem>
                {isOpen && group.attempts.map(attempt => <CommandItem
                  key={attempt.id}
                  value={attempt.id}
                  data-design-attempt={attempt.sampleCode}
                  onSelect={() => pick(attempt.id)}
                  className={cn(rowClass, 'h-8 pl-8 tabular-nums')}
                >
                  <span className="min-w-0 flex-1 truncate" title={attempt.sampleCode}>{attempt.sampleCode}</span>
                  {attempt.id === value && <Check aria-hidden="true" className="size-4 text-foreground" />}
                </CommandItem>)}
              </div>;
            })}
          </CommandGroup>}
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>;
}
