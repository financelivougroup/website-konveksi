import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import { cn } from '@/lib/utils';

const MONTHS = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'));

interface MonthFieldProps {
  id?: string;
  /** `YYYY-MM`, atau string kosong bila belum dipilih. */
  value: string;
  onChange: (value: string) => void;
  /** Bulan terakhir yang bisa dipilih, `YYYY-MM`. */
  max?: string;
  disabled?: boolean;
  className?: string;
}

function yearOf(value: string) {
  return Number(value.slice(0, 4)) || new Date().getFullYear();
}

/**
 * Pemilih bulan pengganti `<input type="month">`, yang tulisannya mengikuti
 * bahasa browser dan tampilannya berbeda di tiap perangkat.
 */
export function MonthField({ id, value, onChange, max, disabled, className }: MonthFieldProps) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => yearOf(value));

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setYear(yearOf(value));
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          className={cn('h-9 w-full justify-between px-3 text-[13px] font-normal shadow-none', !value && 'text-muted-foreground', className)}
        >
          {value ? formatMonthYearFromYm(value) || value : 'Pilih bulan'}
          <CalendarDays className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} className="w-60 p-2">
        <div className="mb-1 flex items-center justify-between">
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Tahun sebelumnya" onClick={() => setYear(year - 1)}><ChevronLeft /></Button>
          <span className="text-[13px] font-medium tabular-nums">{year}</span>
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Tahun berikutnya" onClick={() => setYear(year + 1)}><ChevronRight /></Button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {MONTHS.map((month) => {
            const ym = `${year}-${month}`;
            const selected = ym === value;
            const label = formatMonthYearFromYm(ym);
            return (
              <Button
                key={month}
                type="button"
                variant={selected ? 'default' : 'ghost'}
                aria-pressed={selected}
                aria-label={label}
                disabled={max !== undefined && ym > max}
                className="h-9 px-0 text-[12px] font-normal"
                onClick={() => { onChange(ym); setOpen(false); }}
              >
                {label.replace(/\s*\d{4}$/, '')}
              </Button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
