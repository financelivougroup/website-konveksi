import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { format, isValid, startOfDay, subDays } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import { CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import {
  MONTH_LABELS_ID,
  MONTH_LABELS_SHORT_ID,
  formatDisplayDate,
  parseTypedDate,
} from '@/lib/typedDate';

export { parseTypedDate } from '@/lib/typedDate';
export type { ParseTypedDateResult } from '@/lib/typedDate';

export interface AppDatePickerProps {
  id?: string;
  /** 'YYYY-MM-DD' (atau '' bila kosong). Boleh dihilangkan untuk pemakaian tak-terkontrol. */
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Batas atas tanggal yang boleh dipilih (inklusif). */
  maxDate?: Date;
  /** Batas bawah tanggal yang boleh dipilih (inklusif). */
  minDate?: Date;
  disabled?: boolean;
  required?: boolean;
  'aria-label'?: string;
  className?: string;
  popoverClassName?: string;
  /** Tampilkan preset 'Hari ini'/'Kemarin' di sidebar popover (default true). */
  showPresets?: boolean;
  /** Nilai awal untuk pemakaian tak-terkontrol (mis. FormData DetailPanel). */
  defaultValue?: string;
  /** Nama field untuk FormData(); nilai yang dikirim selalu 'YYYY-MM-DD'. */
  name?: string;
}

const ERROR_MESSAGE = 'Tanggal tidak valid (dd/MM/yyyy)';

/** Date lokal dari komponen 'YYYY-MM-DD' — tanpa geseran zona waktu. */
function isoToLocalDate(iso: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return isValid(date) ? date : undefined;
}

function monthLabel(date: Date): string {
  return MONTH_LABELS_ID[date.getMonth()] ?? format(date, 'MMMM', { locale: localeId });
}

/**
 * Pemilih tanggal bersama: field teks dd/MM/yyyy yang bisa diketik, plus
 * popover kalender (hanya dibuka lewat tombol ikon / Alt+ArrowDown).
 *
 * - Ketikan 8 digit yang membentuk tanggal valid langsung memanggil
 *   onChange dengan 'YYYY-MM-DD' lokal. Ketikan mustahil menampilkan
 *   aria-invalid + pesan error; meninggalkan field dengan teks parsial/
 *   invalid mengembalikan tampilan ke nilai valid terakhir.
 * - Klik judul bulan/tahun pada caption membuka grid 12 bulan; panah
 *   kiri/kanan lalu menggeser tahun, judulnya tinggal tahun. Klik bulan
 *   kembali ke kalender hari pada bulan itu.
 * - Kalender selalu 6 baris minggu (fixedWeeks) dan grid bulan memakai
 *   area setinggi yang sama, jadi ukuran popover tidak pernah berubah.
 */
export function AppDatePicker({
  id,
  value,
  onChange,
  placeholder = 'dd/MM/yyyy',
  maxDate,
  minDate,
  disabled = false,
  required = false,
  'aria-label': ariaLabel,
  className,
  popoverClassName,
  showPresets = true,
  defaultValue,
  name,
}: AppDatePickerProps) {
  const reactId = useId();
  const fieldId = id ?? reactId;
  const errorId = `${fieldId}-error`;
  const inputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'day' | 'month'>('day');
  const [draft, setDraft] = useState<string | null>(null);
  const [uncontrolled, setUncontrolled] = useState<string | null>(null);
  const effectiveValue = value ?? uncontrolled ?? defaultValue ?? '';
  const [month, setMonth] = useState<Date>(() => isoToLocalDate(effectiveValue) ?? new Date());

  const selected = useMemo(() => isoToLocalDate(effectiveValue), [effectiveValue]);

  // Teks yang ditampilkan: ketikan pengguna saat field fokus, selain itu
  // selalu turunan dari nilai valid terakhir (atau kosong).
  const displayText = draft ?? formatDisplayDate(effectiveValue);

  useEffect(() => {
    if (open) {
      setMonth(selected ?? new Date());
      setView('day');
    }
  }, [open, selected]);

  const isDisabledDate = (date: Date) => {
    const day = startOfDay(date);
    if (minDate && day < startOfDay(minDate)) return true;
    if (maxDate && day > startOfDay(maxDate)) return true;
    return false;
  };

  const parsedDraft = draft === null ? null : parseTypedDate(draft);
  const showError = parsedDraft?.status === 'invalid';
  // Ketikan 8 digit yang valid tapi di luar min/max juga dianggap error.
  const outOfRange =
    parsedDraft?.status === 'valid' &&
    isDisabledDate(isoToLocalDate(parsedDraft.iso) ?? new Date());
  const invalid = showError || outOfRange;

  const commit = (date: Date) => {
    if (isDisabledDate(date)) return;
    // Tanggal kalender lokal; konversi UTC bisa menggeser hari.
    onChange(format(date, 'yyyy-MM-dd'));
    if (value === undefined) setUncontrolled(format(date, 'yyyy-MM-dd'));
    setDraft(null);
  };

  const selectDate = (date: Date | undefined) => {
    if (!date) return;
    commit(date);
    setOpen(false);
  };

  const handleTextChange = (text: string) => {
    setDraft(text);
    const parsed = parseTypedDate(text);
    if (parsed.status !== 'valid') return;
    const date = isoToLocalDate(parsed.iso);
    if (!date || isDisabledDate(date)) return;
    // Format lokal dari komponen tanggal — tidak pernah lewat UTC.
    onChange(format(date, 'yyyy-MM-dd'));
    if (value === undefined) setUncontrolled(parsed.iso);
    // Ternormalisasi ke dd/MM/yyyy begitu lengkap & valid.
    setDraft(format(date, 'dd/MM/yyyy'));
  };

  const revertDraft = () => setDraft(null);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey && event.key === 'ArrowDown' && !disabled) {
      event.preventDefault();
      setOpen(true);
    }
  };

  const shiftPeriod = (delta: number) => {
    setMonth((current) => {
      const next = new Date(current.getFullYear(), current.getMonth(), 1);
      if (view === 'month') next.setFullYear(next.getFullYear() + delta);
      else next.setMonth(next.getMonth() + delta);
      return next;
    });
  };

  const pickMonth = (monthIndex: number) => {
    setMonth(new Date(month.getFullYear(), monthIndex, 1));
    setView('day');
  };

  const monthDisabled = (monthIndex: number) => {
    const first = new Date(month.getFullYear(), monthIndex, 1);
    const last = new Date(month.getFullYear(), monthIndex + 1, 0);
    if (minDate && last < startOfDay(minDate)) return true;
    if (maxDate && first > startOfDay(maxDate)) return true;
    return false;
  };

  const captionTitle = view === 'month' ? String(month.getFullYear()) : `${monthLabel(month)} ${month.getFullYear()}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn('flex w-full items-stretch gap-1', className)}>
        <Input
          ref={inputRef}
          id={fieldId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={displayText}
          placeholder={placeholder}
          disabled={disabled}
          required={required}
          aria-label={ariaLabel}
          aria-required={required || undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => handleTextChange(event.target.value)}
          onBlur={revertDraft}
          onKeyDown={handleKeyDown}
          className={cn(
            'min-w-0 flex-1 text-[12px]',
            invalid && 'border-destructive text-destructive focus-visible:ring-destructive/40',
          )}
        />
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={disabled}
            aria-label="Buka kalender"
            title="Buka kalender (Alt+ArrowDown)"
            className="h-9 w-9 shrink-0"
          >
            <CalendarIcon className="h-4 w-4 text-muted-foreground" />
          </Button>
        </PopoverTrigger>
      </div>
      {name && <input type="hidden" name={name} value={effectiveValue} readOnly />}
      {invalid && (
        <p id={errorId} role="alert" className="mt-1 text-[11px] text-destructive">
          {ERROR_MESSAGE}
        </p>
      )}
      <PopoverContent
        align="start"
        collisionPadding={12}
        className={cn(
          'h-[348px] w-auto max-w-[calc(100vw-1.5rem)] overflow-y-auto p-0 sm:h-[340px]',
          popoverClassName,
        )}
        aria-label="Pilih tanggal"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <Card className="border-0 p-0 shadow-none">
          <CardContent className="p-0">
            <div className="flex flex-col sm:flex-row">
              {showPresets && (
              <div className="order-1 border-t px-2 py-3 sm:order-none sm:w-28 sm:border-r sm:border-t-0 sm:py-4">
                <div className="flex gap-1 sm:flex-col">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="flex-1 justify-start sm:w-full"
                    disabled={disabled || isDisabledDate(new Date())}
                    onClick={() => selectDate(new Date())}
                  >
                    Hari ini
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="flex-1 justify-start sm:w-full"
                    disabled={disabled || isDisabledDate(subDays(new Date(), 1))}
                    onClick={() => selectDate(subDays(new Date(), 1))}
                  >
                    Kemarin
                  </Button>
                </div>
              </div>
              )}
              <div className="p-3 [--cell-size:2rem]">
                {/* Header tetap: panah menggeser bulan (mode hari) atau tahun (mode bulan). */}
                <div className="mb-2 flex h-8 items-center justify-between gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    aria-label={view === 'month' ? 'Tahun sebelumnya' : 'Bulan sebelumnya'}
                    onClick={() => shiftPeriod(-1)}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <button
                    type="button"
                    onClick={() => setView((current) => (current === 'day' ? 'month' : 'day'))}
                    aria-label={view === 'day' ? 'Pilih bulan' : 'Tampilkan kalender hari'}
                    title={view === 'day' ? 'Pilih bulan' : captionTitle}
                    className="min-w-0 flex-1 truncate rounded-md px-2 text-center text-sm font-medium hover:bg-accent"
                  >
                    {captionTitle}
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    aria-label={view === 'month' ? 'Tahun berikutnya' : 'Bulan berikutnya'}
                    onClick={() => shiftPeriod(1)}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>

                {view === 'day' ? (
                  <div className="h-[264px] sm:h-[256px]">
                    <Calendar
                      mode="single"
                      fixedWeeks
                      disableNavigation
                      captionLayout="label"
                      locale={localeId}
                      month={month}
                      onMonthChange={setMonth}
                      selected={selected}
                      onSelect={selectDate}
                      disabled={isDisabledDate}
                      className="border-0 bg-transparent p-0 shadow-none"
                      classNames={{
                        root: 'w-fit',
                        month_caption: 'hidden',
                        month_grid: 'w-full border-collapse',
                        weekdays: 'flex h-8 items-center',
                        weekday: 'flex-1 text-center text-[0.8rem] font-normal text-muted-foreground select-none',
                        week: 'mt-2 flex w-full',
                        day: 'relative aspect-square h-full w-full select-none p-0 text-center text-[13px]',
                        range_start: 'bg-accent rounded-l-md',
                        range_middle: 'rounded-none',
                        range_end: 'bg-accent rounded-r-md',
                        today: 'bg-accent text-accent-foreground rounded-md',
                        outside: 'text-muted-foreground',
                        disabled: 'text-muted-foreground opacity-50',
                      }}
                    />
                  </div>
                ) : (
                  <div className="grid h-[264px] grid-cols-3 gap-2 sm:h-[256px]" aria-label={`Pilih bulan ${month.getFullYear()}`}>
                    {MONTH_LABELS_SHORT_ID.map((label, index) => (
                      <Button
                        key={label}
                        type="button"
                        variant={index === month.getMonth() && selected?.getFullYear() === month.getFullYear() ? 'default' : 'outline'}
                        disabled={disabled || monthDisabled(index)}
                        aria-label={`${MONTH_LABELS_ID[index]} ${month.getFullYear()}`}
                        aria-pressed={index === month.getMonth()}
                        onClick={() => pickMonth(index)}
                        className="h-full min-h-0 w-full text-sm"
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </PopoverContent>
    </Popover>
  );
}
