import { Check } from 'lucide-react';
import { StockCell, VariantLine } from '@/components/SewingRecommendation/VariantCells';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { isDone, longDay, type SewingPackage } from '@/lib/sewingRecommendation';
import { cn } from '@/lib/utils';

interface PackageDayProps {
  day: string;
  items: SewingPackage[];
  isToday: boolean;
  isMobile: boolean;
  canGive: boolean;
  /** Centang yang sedang disimpan, supaya langsung terlihat. */
  pending: ReadonlyMap<number, boolean>;
  onGive: (id: number, given: boolean) => void;
}

const HEAD = 'h-10 px-3 text-[12px] font-medium text-[#101828] dark:text-foreground';
const CELL = 'h-11 truncate px-3 py-0 text-[13px]';
const LAST = 'bg-[#fce8e8] hover:bg-[#f9dcdc] dark:bg-red-950/40 dark:hover:bg-red-950/60';

const amount = (item: SewingPackage) => (item.last ? `${item.qty} (last)` : String(item.qty));

function Rank({ no }: { no: number }) {
  return (
    <span className={cn('inline-grid size-6 shrink-0 place-items-center rounded-md text-[12px] font-semibold tabular-nums',
      no === 1 ? 'bg-primary text-primary-foreground' : 'bg-foreground/[0.06] text-foreground')}
    >
      {no}
    </span>
  );
}

function Progress({ item }: { item: SewingPackage }) {
  const done = isDone(item);
  return (
    <span className={cn('inline-flex items-center gap-1 tabular-nums', done ? 'font-medium text-emerald-700 dark:text-emerald-400' : item.sewn > 0 ? 'font-medium text-foreground' : 'text-muted-foreground')}>
      {done && <Check className="size-3.5" aria-hidden="true" />}
      {item.sewn}/{item.qty}
    </span>
  );
}

/** Paket satu hari: siapa dulu yang dijahit, mana yang sudah dibagikan, dan hasilnya. */
export function PackageDay({ day, items, isToday, isMobile, canGive, pending, onGive }: PackageDayProps) {
  const isGiven = (item: SewingPackage) => pending.get(item.id) ?? item.given;
  const tick = (item: SewingPackage, className?: string) => (
    <Checkbox
      className={cn('size-[18px] rounded-[5px] border-[1.5px] border-neutral-400 shadow-none data-[state=checked]:border-primary dark:border-neutral-500', className)}
      checked={isGiven(item)}
      // Yang jahitannya sudah tercatat pasti sudah dibagikan.
      disabled={!canGive || item.sewn > 0}
      onCheckedChange={(next) => { if (!pending.has(item.id)) onGive(item.id, next === true); }}
      aria-label={`Dibagikan: paket ${item.no}, ${item.product} ${item.color} ${item.size}`}
    />
  );
  return (
    <section aria-label={longDay(day)} data-package-day={day}>
      <header className="flex min-h-9 flex-wrap items-center gap-x-2 rounded-t-lg bg-[#dfeafc] px-3 py-1.5 text-[#1d3a63] dark:bg-blue-950/50 dark:text-blue-100">
        <h2 className="text-[13px] font-semibold">{longDay(day)}</h2>
        {isToday && <span className="rounded-md bg-[#1d3a63] px-1.5 text-[11px] font-medium leading-[18px] text-white">Hari ini</span>}
        {items.length > 0 && <p className="ml-auto text-[12px] font-medium tabular-nums">{items.filter(isGiven).length}/{items.length} dibagikan · {items.filter(isDone).length}/{items.length} selesai</p>}
      </header>
      {items.length === 0 ? <p className="border-b px-3 py-10 text-center text-[13px] text-muted-foreground">Tidak ada yang perlu dijahit</p>
        : isMobile ? (
          <ul>
            {items.map(item => (
              <li key={item.id} data-package={item.no} className={cn('border-b px-3 pt-3', item.last && LAST)}>
                <VariantLine item={item} lead={<Rank no={item.no} />} aside={<p className="shrink-0 text-[14px] font-semibold leading-5 tabular-nums">{item.qty} pcs{item.last && ' (last)'}</p>}>
                  <div className="flex min-h-11 items-center justify-between text-[13px]">
                    <label className="flex min-h-11 items-center gap-2.5 pr-4">{tick(item, 'size-5')}Dibagikan</label>
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">Selesai <Progress item={item} /></span>
                  </div>
                </VariantLine>
              </li>
            ))}
          </ul>
        ) : (
          <Table className="min-w-[820px] table-fixed">
            <colgroup>
              <col className="w-[72px]" /><col className="w-[13%]" /><col className="w-[17%]" /><col className="w-[18%]" /><col className="w-[9%]" />
              <col className="w-[13%]" /><col className="w-[10%]" /><col className="w-[104px]" /><col className="w-[124px]" />
            </colgroup>
            <TableHeader>
              <TableRow className="border-b-[#F0F0F0] bg-[#F2F4F7] hover:bg-[#F2F4F7] dark:border-border dark:bg-card">
                <TableHead className={HEAD}>Paket</TableHead><TableHead className={HEAD}>Batch</TableHead><TableHead className={HEAD}>Desain</TableHead>
                <TableHead className={HEAD}>Variasi</TableHead><TableHead className={HEAD}>Size</TableHead><TableHead className={HEAD}>Stok</TableHead>
                <TableHead className={cn(HEAD, 'text-right')}>Jumlah</TableHead><TableHead className={cn(HEAD, 'text-center')}>Dibagikan</TableHead>
                <TableHead className={cn(HEAD, 'text-right')}>Selesai Jahit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item, index) => (
                <TableRow key={item.id} data-package={item.no} className={cn('border-b-[#F0F0F0] hover:bg-[#F2F4F7] dark:border-border dark:hover:bg-muted/40', item.last ? LAST : index % 2 === 1 && 'bg-[#F9FAFA] dark:bg-muted/30')}>
                  <TableCell className={CELL}><Rank no={item.no} /></TableCell>
                  <TableCell className={CELL} title={item.batch}>{item.batch}</TableCell>
                  <TableCell className={cn(CELL, 'font-medium')} title={item.product}>{item.product}</TableCell>
                  <TableCell className={CELL} title={item.color}>{item.color}</TableCell>
                  <TableCell className={CELL}>{item.size}</TableCell>
                  <TableCell className={CELL}><StockCell item={item} /></TableCell>
                  <TableCell className={cn(CELL, 'text-right font-medium tabular-nums')}>{amount(item)}</TableCell>
                  <TableCell className={cn(CELL, 'overflow-visible text-center')}>
                    {/* Area sentuh setinggi baris. */}
                    <label className="mx-auto flex h-11 w-11 items-center justify-center">{tick(item)}</label>
                  </TableCell>
                  <TableCell className={cn(CELL, 'text-right')}><Progress item={item} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
    </section>
  );
}
