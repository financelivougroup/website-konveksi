import { useState } from 'react';
import { format, parseISO, startOfWeek, endOfWeek } from 'date-fns';
import { id } from 'date-fns/locale';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export function ReportDatePicker({ value, label, options, weekly, onChange, className }: {
  value: string; label: string; options: { value: string }[]; weekly: boolean; onChange: (value: string) => void; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(value.slice(0, 4)));
  const active = parseISO(weekly ? value : `${value}-01`);
  const keys = new Set(options.map(o => o.value));
  const monday = (d: Date) => format(startOfWeek(d, { weekStartsOn: 1 }), 'yyyy-MM-dd');
  const choose = (key: string) => {
    if (!keys.has(key)) return;
    onChange(key);
    setOpen(false);
  };
  const first = options.at(-1)?.value ?? value;
  const last = options[0]?.value ?? value;
  return <Popover open={open} onOpenChange={next => { setYear(active.getFullYear()); setOpen(next); }}>
    <PopoverTrigger asChild>
      <Button type="button" variant="outline" size="sm" className={cn('gap-2 px-3 text-[12px] font-medium shadow-none', className)} disabled={!options.length}>
        <CalendarDays className="size-4" />{label || 'Pilih tanggal'}
      </Button>
    </PopoverTrigger>
    <PopoverContent className="w-auto p-0" align="start" sideOffset={6}>
      {weekly ? <Calendar mode="range" locale={id} weekStartsOn={1} defaultMonth={active}
        startMonth={parseISO(first)} endMonth={endOfWeek(parseISO(last), { weekStartsOn: 1 })}
        selected={{from:active, to:endOfWeek(active, { weekStartsOn: 1 })}}
        disabled={date => !keys.has(monday(date))}
        onSelect={(_, date) => choose(monday(date))} /> : (
        <div className="w-64 p-3">
          <div className="flex items-center justify-between text-sm font-medium">
            <Button variant="ghost" size="icon" aria-label="Tahun sebelumnya" disabled={year <= Number(first.slice(0,4))} onClick={()=>setYear(year-1)}><ChevronLeft /></Button>
            {year}
            <Button variant="ghost" size="icon" aria-label="Tahun berikutnya" disabled={year >= Number(last.slice(0,4))} onClick={()=>setYear(year+1)}><ChevronRight /></Button>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1">
            {Array.from({length:12}, (_, i) => {
              const date = new Date(year, i, 1);
              const key = format(date, 'yyyy-MM');
              return <Button key={key} variant={key === value ? 'default' : 'ghost'} aria-pressed={key === value}
                aria-label={format(date, 'MMMM yyyy', { locale:id })} disabled={!keys.has(key)} onClick={() => choose(key)}>
                {format(date, 'MMM', {locale:id})}
              </Button>;
            })}
          </div>
        </div>
      )}
    </PopoverContent>
  </Popover>;
}
