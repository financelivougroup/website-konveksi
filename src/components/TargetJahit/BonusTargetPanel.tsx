import { useMemo, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { monthKey } from '@/lib/monthYear';
import { cn, formatCurrency } from '@/lib/utils';
import {
  bonusLedger,
  bonusPaymentRef,
  bonusTotals,
  filterBonusStaff,
  formatBonusDate,
  formatBonusMonth,
} from './bonusTarget';
import type { BonusEntry, BonusPayment, BonusStatus, BonusTotals } from './bonusTarget';

export interface BonusTargetPanelProps {
  entries: readonly BonusEntry[];
  payments: readonly BonusPayment[];
}

function initials(name: string): string {
  const letters = name.trim().split(/\s+/).slice(0, 2).map(word => word[0] ?? '').join('').toUpperCase();
  return letters || '?';
}

const moneyTone = {
  earned: '',
  paid: 'text-emerald-700 dark:text-emerald-400',
  left: 'text-amber-700 dark:text-amber-400',
} as const;

function SummaryMetrics({
  values,
  periods,
  compact = false,
  stackOnMobile = false,
}: {
  values: Pick<BonusTotals, 'earned' | 'paid' | 'left'>;
  periods: BonusTotals['periods'];
  compact?: boolean;
  stackOnMobile?: boolean;
}) {
  const metrics = [
    { key: 'earned' as const, label: 'Bonus Akumulasi' },
    { key: 'paid' as const, label: 'Paid Amount' },
    { key: 'left' as const, label: 'Sisa Bonus' },
  ];
  return (
    <Card
      className={cn(
        'grid overflow-hidden rounded-xl border-slate-200 shadow-none',
        stackOnMobile
          ? 'grid-cols-1 divide-y divide-slate-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0'
          : 'grid-cols-3 divide-x divide-slate-200',
        compact ? 'mb-0' : 'mb-4',
      )}
    >
      {metrics.map(({ key, label }) => (
        <div key={key} className={cn('min-w-0', compact ? 'px-2.5 py-2.5 sm:px-3.5' : 'px-3 py-3 sm:px-4')}>
          <div className="truncate text-[11px] text-muted-foreground sm:text-xs">{label}</div>
          <strong
            className={cn(
              'mt-1 block truncate font-semibold tracking-tight tabular-nums',
              compact ? 'text-sm sm:text-base' : 'text-base sm:text-xl',
              moneyTone[key],
            )}
          >
            {formatCurrency(values[key])}
          </strong>
          <small className="mt-0.5 block truncate text-[10px] font-normal text-muted-foreground sm:text-[11px]">
            {periods[key]}
          </small>
        </div>
      ))}
    </Card>
  );
}

/**
 * Panel Bonus Target: ringkasan bonus per penjahit, pembayaran dialokasikan ke
 * bulan bonus tertua yang belum lunas. Semua angka dihitung ulang dari props;
 * tidak ada state yang menyimpan salinan data atau menulis balik ke input.
 */
export function BonusTargetPanel({ entries, payments }: BonusTargetPanelProps) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<BonusStatus>('all');
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [detailStaffId, setDetailStaffId] = useState<number | null>(null);

  const monthOptions = useMemo(() => {
    const months = new Set<string>();
    for (const entry of entries) {
      const month = monthKey(entry.month);
      if (month) months.add(month);
    }
    return [...months].sort();
  }, [entries]);

  const latestMonth = monthOptions[monthOptions.length - 1] ?? '';
  const effectiveMonth = selectedMonth && monthOptions.includes(selectedMonth)
    ? selectedMonth
    : latestMonth;

  const ledger = useMemo(
    () => bonusLedger(entries, payments, effectiveMonth || undefined),
    [entries, payments, effectiveMonth],
  );

  const visible = useMemo(
    () => filterBonusStaff(ledger, { query, status }),
    [ledger, query, status],
  );

  const totals = useMemo(() => bonusTotals(visible), [visible]);

  const detail = detailStaffId == null
    ? null
    : ledger.find(person => person.staffId === detailStaffId) ?? null;

  return (
    <section aria-label="Bonus Target" className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[156px] flex-1 sm:max-w-[300px]">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari nama penjahit"
            aria-label="Cari nama penjahit"
            className="h-9 pl-9 text-xs"
          />
        </div>
        <Select value={status} onValueChange={(value) => setStatus(value as BonusStatus)}>
          <SelectTrigger className="h-9 w-[132px] text-xs" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua status</SelectItem>
            <SelectItem value="unpaid">Belum lunas</SelectItem>
            <SelectItem value="paid">Lunas</SelectItem>
          </SelectContent>
        </Select>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          Sampai dengan
          <Select
            value={effectiveMonth || undefined}
            onValueChange={(value) => setSelectedMonth(value)}
            disabled={!monthOptions.length}
          >
            <SelectTrigger className="h-9 w-[132px] text-xs" aria-label="Sampai dengan">
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              {monthOptions.map(month => (
                <SelectItem key={month} value={month}>
                  {formatBonusMonth(month)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </div>

      <SummaryMetrics values={totals} periods={totals.periods} />

      {ledger.length > 0 && totals.earned === 0 && (
        <p className="mb-3 rounded-md bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
          {ledger.length} penjahit di roster tercatat, belum ada bonus pada periode ini.
        </p>
      )}

      <Card className="overflow-hidden rounded-xl border-slate-200 shadow-none">
        <div className="hidden grid-cols-[1.25fr_1fr_1fr_1fr_.95fr_18px] items-center gap-2.5 bg-slate-50 px-4 py-2.5 text-[11px] font-medium text-slate-500 sm:grid">
          <span>Nama Penjahit</span>
          <span className="text-right">Bonus Akumulasi</span>
          <span className="text-right">Paid Amount</span>
          <span className="text-right">Sisa Bonus</span>
          <span className="text-center">Terakhir Dibayar</span>
          <span />
        </div>

        {visible.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground">
            {ledger.length === 0 ? 'Belum ada roster penjahit.' : 'Tidak ada penjahit yang cocok dengan filter.'}
          </div>
        ) : (
          <div>
            {visible.map((person) => (
              <button
                key={person.staffId}
                type="button"
                onClick={() => setDetailStaffId(person.staffId)}
                aria-label={`Detail bonus ${person.name}`}
                className="grid w-full grid-cols-3 items-center gap-x-1.5 gap-y-3 border-t border-slate-200 px-3 py-3.5 text-left text-xs first:border-t-0 hover:bg-slate-50 sm:grid-cols-[1.25fr_1fr_1fr_1fr_.95fr_18px] sm:gap-2.5 sm:px-4"
              >
                <span className="col-span-2 flex min-w-0 items-center gap-2 sm:col-span-1">
                  <Avatar className="size-8 shrink-0">
                    <AvatarFallback className="bg-slate-100 text-[11px] font-medium text-slate-600">
                      {initials(person.name)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="truncate font-semibold">{person.name}</span>
                </span>

                <span className="text-left tabular-nums sm:text-right">
                  <span className="mb-1 block text-[10px] text-muted-foreground sm:hidden">Bonus Akumulasi</span>
                  {formatCurrency(person.earned)}
                  <small className="mt-1 block text-[10px] font-normal text-muted-foreground sm:text-[11px]">
                    {person.periods.earned}
                  </small>
                </span>

                <span className={cn('text-left tabular-nums sm:text-right', moneyTone.paid)}>
                  <span className="mb-1 block text-[10px] text-muted-foreground sm:hidden">Paid Amount</span>
                  {formatCurrency(person.paid)}
                  <small className="mt-1 block text-[10px] font-normal text-muted-foreground sm:text-[11px]">
                    {person.periods.paid}
                  </small>
                </span>

                <span className={cn('text-left tabular-nums sm:text-right', moneyTone.left)}>
                  <span className="mb-1 block text-[10px] text-muted-foreground sm:hidden">Sisa Bonus</span>
                  {formatCurrency(person.left)}
                  <small className="mt-1 block text-[10px] font-normal text-muted-foreground sm:text-[11px]">
                    {person.periods.left}
                  </small>
                </span>

                <span className="col-start-3 row-start-1 text-right tabular-nums sm:col-start-auto sm:row-start-auto">
                  <span className="mb-1 block text-[10px] text-muted-foreground sm:hidden">Terakhir dibayar</span>
                  {person.latest}
                  <small className="mt-1 block text-[10px] font-normal text-muted-foreground sm:text-[11px]">
                    {person.payments.length ? `${person.payments.length} transaksi` : 'Belum dibayar'} ›
                  </small>
                </span>

                <ChevronRight aria-hidden className="hidden size-4 justify-self-end text-slate-400 sm:block" />
              </button>
            ))}
          </div>
        )}
      </Card>

      <div className="flex items-center justify-between px-0.5 py-3 text-xs text-muted-foreground">
        <span>{visible.length} penjahit</span>
        <span>‹ 1 / 1 ›</span>
      </div>

      <Dialog
        open={detail !== null}
        onOpenChange={(open) => {
          if (!open) setDetailStaffId(null);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="max-h-[91dvh] w-[min(680px,96vw)] max-w-[680px] gap-0 overflow-y-auto rounded-2xl p-0 sm:max-w-[680px]"
        >
          {detail && (
            <>
              <DialogHeader className="sticky top-0 z-10 flex flex-row items-start justify-between gap-2 space-y-0 border-b bg-background px-4 py-3.5 text-left sm:px-5">
                <div className="min-w-0">
                  <DialogTitle className="truncate text-base sm:text-lg">{detail.name}</DialogTitle>
                  <DialogDescription className="mt-1 text-xs">
                    Bonus Target · s.d. {formatBonusMonth(effectiveMonth)}
                  </DialogDescription>
                </div>
                <DialogClose asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0 text-xl font-normal leading-none"
                    aria-label="Tutup"
                  >
                    ×
                  </Button>
                </DialogClose>
              </DialogHeader>

              <div className="px-4 py-4 sm:px-5">
                <SummaryMetrics
                  values={detail}
                  periods={detail.periods}
                  compact
                  stackOnMobile
                />

                {detail.overpaid > 0 && (
                  <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                    Kelebihan bayar tidak dialokasikan: {formatCurrency(detail.overpaid)}
                  </p>
                )}

                <h2 className="mb-2 mt-5 text-sm font-semibold">Rincian per bulan</h2>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <Table aria-label={`Rincian bonus ${detail.name}`} className="text-xs tabular-nums">
                    <TableHeader>
                      <TableRow className="bg-slate-50 hover:bg-slate-50">
                        <TableHead className="h-9">Bulan bonus</TableHead>
                        <TableHead className="h-9 text-right">Bonus</TableHead>
                        <TableHead className="h-9 text-right">Dibayar</TableHead>
                        <TableHead className="h-9 text-right">Sisa</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[...detail.months].reverse().map(row => (
                        <TableRow key={row.month}>
                          <TableCell className="py-2">{formatBonusMonth(row.month)}</TableCell>
                          <TableCell className="py-2 text-right">{formatCurrency(row.amount)}</TableCell>
                          <TableCell className="py-2 text-right text-emerald-700 dark:text-emerald-400">
                            {formatCurrency(row.paid)}
                          </TableCell>
                          <TableCell
                            className={cn(
                              'py-2 text-right',
                              row.left > 0 && 'text-amber-700 dark:text-amber-400',
                            )}
                          >
                            {formatCurrency(row.left)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <div className="mb-2 mt-5 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">Riwayat pembayaran</h2>
                  <span className="rounded-md bg-slate-100 px-2 py-1 text-[10px] text-slate-600">
                    Expense · Manpower / Bonus
                  </span>
                </div>

                {detail.payments.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-muted-foreground">Belum dibayar</div>
                ) : detail.payments.map((payment, index) => (
                  <div
                    key={`${payment.date}-${payment.ref}-${index}`}
                    className="flex items-start gap-3 border-t border-slate-200 py-3 text-xs first:border-t-0"
                  >
                    <div className="min-w-0 flex-1">
                      <b>{formatBonusDate(payment.date)}</b>
                      <small className="mt-1 block text-[11px] text-muted-foreground">
                        {bonusPaymentRef(payment.ref)} · Posted
                      </small>
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="block text-muted-foreground">Periode bonus</span>
                      <small className="mt-1 block text-[11px]">
                        {payment.parts.length === 0 ? (
                          <span className="text-amber-700 dark:text-amber-400">Tidak teralokasi</span>
                        ) : payment.parts.map(part => (
                          <span key={part.month} className="block">
                            {formatBonusMonth(part.month)} · {formatCurrency(part.amount)}
                          </span>
                        ))}
                      </small>
                    </div>
                    <div className="shrink-0 text-right">
                      <b className="text-emerald-700 dark:text-emerald-400">
                        {formatCurrency(payment.amount)}
                      </b>
                      {payment.unallocated > 0 && (
                        <small className="mt-1 block text-[10px] text-amber-700 dark:text-amber-400">
                          Kelebihan {formatCurrency(payment.unallocated)}
                        </small>
                      )}
                    </div>
                  </div>
                ))}

                <p className="mt-3 text-[11px] text-muted-foreground">
                  Simulasi: pembayaran dialokasikan ke bulan bonus tertua yang belum lunas.
                </p>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
