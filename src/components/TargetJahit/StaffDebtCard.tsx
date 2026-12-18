import { ChevronDown } from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import type { EnrichedTargetRow, PersonAccumTotal } from '@/lib/targetCompute';
import { cn, formatCurrency } from '@/lib/utils';
import type { StaffSettlement } from '@/services/staffSettlement';
import { debtHistory } from './debtHistory';

export interface StaffDebtRow {
  nama: string;
  start?: string;
  person?: StaffSettlement;
  accum?: PersonAccumTotal;
  targets: EnrichedTargetRow[];
}

const number = (n: number | null) => n == null ? '—' : n.toLocaleString('id-ID');
const money = (n?: number | null) => n == null ? '—' : formatCurrency(n);
const left = 'sticky left-0 bg-card text-foreground text-left pl-0 pr-2 font-medium';
const right = 'sticky right-0 bg-slate-100 dark:bg-slate-800 font-semibold text-center';

function Difference({ value, rupiah = false }: { value: number | null; rupiah?: boolean }) {
  if (value == null) return <>—</>;
  return <span className={cn('font-semibold', value < 0 && 'text-red-600 dark:text-red-400', value > 0 && 'text-emerald-600 dark:text-emerald-400')}>
    {value > 0 ? '+' : value < 0 ? '-' : ''}{rupiah && 'Rp'}{number(Math.abs(value))}
  </span>;
}

function MonthLabel({ month, start }: { month: string; start?: string }) {
  const [label, year] = formatMonthYearFromYm(month).split(' ');
  if (!year) return <>{month}</>;
  const day = start?.slice(0, 7) === month ? Number(start.slice(8)) : 0;
  return <>{label.slice(0, 3)}<span className="block text-xs font-normal text-muted-foreground">
    {day > 1 ? `${day}–${new Date(Number(year), Number(month.slice(5)), 0).getDate()}` : year}
  </span></>;
}

export function StaffDebtCard({ row, onDetail }: { row: StaffDebtRow; onDetail: (id: number) => void }) {
  const { nama, start, person, accum, targets } = row;
  const { months, total } = debtHistory(person?.months ?? [], targets);
  const completeCount = months.filter(m => m.difference != null).length;
  const partial = completeCount < months.length ? ` · ${completeCount}/${months.length} bulan lengkap` : '';
  const initials = nama.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const metrics = [
    { label: 'Gaji', render: (m: typeof total) => number(m.salary) },
    { label: 'Pendapatan', render: (m: typeof total) => <>{number(m.earnings)}<span className="block text-[11px] font-normal text-muted-foreground sm:text-xs">{number(m.pcs)} pcs</span></> },
    { label: 'Selisih', render: (m: typeof total) => <Difference value={m.difference} /> },
  ];
  return (
    <Card className="min-w-0 overflow-hidden rounded-2xl p-2.5 shadow-none sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Avatar aria-hidden className="size-9 sm:size-11"><AvatarFallback className="bg-blue-100 text-sm font-semibold text-blue-800">{initials}</AvatarFallback></Avatar>
          <div className="min-w-0">
            <h2 className="break-words text-base font-semibold sm:text-lg">{nama}</h2>
            <p className="text-xs text-muted-foreground sm:text-sm">Mulai {start ? new Date(`${start}T00:00:00`).toLocaleDateString('id-ID', { dateStyle: 'long' }) : '—'}</p>
          </div>
        </div>
        <div className="ml-auto text-right text-base tabular-nums sm:text-xl">
          <p className="text-xs text-muted-foreground sm:text-sm">Selisih akumulasi{partial}</p>
          <Difference value={total.difference} rupiah />
        </div>
      </div>
      <Table aria-label={`Riwayat bulanan ${nama}`} className="border-separate border-spacing-0 whitespace-nowrap text-center text-[11px] tabular-nums sm:text-sm [&_td]:border-t [&_th]:text-inherit">
        <TableHeader>
          <TableRow>
            <TableHead className={left}><span className="sr-only">Rincian</span></TableHead>
            {months.map(m => <TableHead key={m.month} scope="col" className="h-12 min-w-20 text-center font-semibold sm:min-w-24">
              <MonthLabel month={m.month} start={start} />
            </TableHead>)}
            <TableHead scope="col" className={cn(right, 'rounded-t-lg')}>Akumulasi</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {metrics.map(({ label, render }) => (
            <TableRow key={label}>
              <TableHead scope="row" className={cn(left, 'border-t')}>{label}</TableHead>
              {months.map(m => <TableCell key={m.month} className="px-1.5 py-2.5">{render(m)}</TableCell>)}
              <TableCell className={cn(right, 'px-2 py-2.5', label === 'Selisih' && 'rounded-b-lg')}>{render(total)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Collapsible className="mt-2 text-xs tabular-nums">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="h-7 px-1 text-xs [&[data-state=open]>svg]:rotate-180">
              Sisa utang <span className="text-rose-600">{money(person?.debt)}</span><ChevronDown className="size-3" />
            </Button>
          </CollapsibleTrigger>
          {person && <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => onDetail(person.staffId)} aria-label={`Detail ${nama}`}>Detail</Button>}
        </div>
        <CollapsibleContent className="flex flex-wrap gap-x-5 gap-y-2 px-1 pt-2">
          <span>Utang sebelum benefit: {money(person?.debtBeforeBenefit)}</span>
          <span>Benefit untuk potong utang: {money(person?.benefitOffset)}</span>
          {accum && <>
            <span>Posisi: {accum.posisi}</span>
            <span>Target Akumulasi: {number(accum.totalTarget)} pcs</span>
            <span>Realisasi Akumulasi: {number(accum.totalRealisasi)} pcs</span>
            <span>Selisih Akumulasi: {number(accum.selisih)} pcs</span>
            <span>Progress Akumulasi: {(accum.progress * 100).toFixed(1)}%</span>
            <span>Status Final | Akumulasi: {accum.statusFinalAkumulasi}</span>
            <span>Realisasi Cost / Posisi: {money(targets.reduce((sum, item) => sum + item.realisasiCostPosisi, 0))}</span>
          </>}
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
