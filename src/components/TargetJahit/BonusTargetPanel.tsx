import { useMemo, useState } from 'react';
import { ChevronRight, Search, X } from 'lucide-react';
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

/** Rentang bulan di bawah angka; tidak ditulis bila belum ada bulannya. */
function Period({ children }: { children: string }) {
  if (children === '—') return null;
  return <small className="mt-1 block text-[11px] font-normal text-muted-foreground">{children}</small>;
}

function SummaryMetrics({
  values,
  periods,
  compact = false,
}: {
  values: Pick<BonusTotals, 'earned' | 'paid' | 'left'>;
  periods: BonusTotals['periods'];
  compact?: boolean;
}) {
  const metrics = [
    { key: 'earned' as const, label: 'Bonus Akumulasi' },
    { key: 'paid' as const, label: 'Paid Amount' },
    { key: 'left' as const, label: 'Sisa Bonus' },
  ];
  // Di HP tiap angka mendapat barisnya sendiri supaya nominalnya tidak terpotong.
  return (
    <Card
      className={cn(
        'grid divide-y divide-slate-200 overflow-hidden rounded-xl border-slate-200 shadow-none sm:grid-cols-3 sm:divide-x sm:divide-y-0',
        !compact && 'mb-4',
      )}
    >
      {metrics.map(({ key, label }) => (
        <div key={key} className="flex min-w-0 items-baseline justify-between gap-3 px-3 py-2.5 sm:block sm:px-4 sm:py-3">
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className="text-right sm:text-left">
            <strong
              className={cn(
                'block text-base font-semibold tracking-tight tabular-nums sm:mt-1',
                !compact && 'sm:text-xl',
                moneyTone[key],
              )}
            >
              {formatCurrency(values[key])}
            </strong>
            <Period>{periods[key]}</Period>
          </div>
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
        <div className="relative w-full min-w-0 md:max-w-xs md:flex-1">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari nama penjahit"
            aria-label="Cari nama penjahit"
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Select value={status} onValueChange={(value) => setStatus(value as BonusStatus)}>
          <SelectTrigger className="h-8 w-[132px] text-xs" aria-label="Status">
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
            <SelectTrigger className="h-8 w-[132px] text-xs" aria-label="Sampai dengan">
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              {[...monthOptions].reverse().map(month => (
                <SelectItem key={month} value={month}>
                  {formatBonusMonth(month)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </div>

      <SummaryMetrics values={totals} periods={totals.periods} />

      <Card className="overflow-hidden rounded-xl border-slate-200 shadow-none">
        <div className="hidden grid-cols-[1.25fr_1fr_1fr_1fr_.95fr_18px] items-center gap-2.5 bg-slate-50 px-4 py-2.5 text-[11px] font-medium text-slate-500 sm:grid">
          <span>Nama Penjahit</span>
          <span className="text-right">Bonus Akumulasi</span>
          <span className="text-right">Paid Amount</span>
          <span className="text-right">Sisa Bonus</span>
          <span className="text-right">Terakhir Dibayar</span>
          <span />
        </div>

        {visible.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground">
            {ledger.length === 0 ? 'Belum ada penjahit' : 'Tidak ada yang cocok'}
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
                  <span className="mb-1 block text-[11px] text-muted-foreground sm:hidden">Bonus Akumulasi</span>
                  {formatCurrency(person.earned)}
                  <Period>{person.periods.earned}</Period>
                </span>

                <span className={cn('text-left tabular-nums sm:text-right', moneyTone.paid)}>
                  <span className="mb-1 block text-[11px] text-muted-foreground sm:hidden">Paid Amount</span>
                  {formatCurrency(person.paid)}
                  <Period>{person.periods.paid}</Period>
                </span>

                <span className={cn('text-left tabular-nums sm:text-right', moneyTone.left)}>
                  <span className="mb-1 block text-[11px] text-muted-foreground sm:hidden">Sisa Bonus</span>
                  {formatCurrency(person.left)}
                  <Period>{person.periods.left}</Period>
                </span>

                <span className="col-start-3 row-start-1 text-right tabular-nums sm:col-start-auto sm:row-start-auto">
                  <span className="mb-1 block text-[11px] text-muted-foreground sm:hidden">Terakhir dibayar</span>
                  {person.payments.length ? person.latest : <span className="text-muted-foreground">Belum dibayar</span>}
                  {person.payments.length > 0 && (
                    <small className="mt-1 block text-[11px] font-normal text-muted-foreground">{person.payments.length} transaksi</small>
                  )}
                </span>

                <ChevronRight aria-hidden className="hidden size-4 justify-self-end text-muted-foreground sm:block" />
              </button>
            ))}
          </div>
        )}
      </Card>

      <p className="py-3 text-xs tabular-nums text-muted-foreground">{visible.length} penjahit</p>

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
                  <DialogTitle className="truncate">{detail.name}</DialogTitle>
                  <DialogDescription className="mt-1 text-xs">
                    Bonus Target · s.d. {formatBonusMonth(effectiveMonth)}
                  </DialogDescription>
                </div>
                <DialogClose asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0 text-muted-foreground"
                    aria-label="Tutup"
                  >
                    <X />
                  </Button>
                </DialogClose>
              </DialogHeader>

              <div className="px-4 py-4 sm:px-5">
                <SummaryMetrics
                  values={detail}
                  periods={detail.periods}
                  compact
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
                  <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] text-slate-600">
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
                        <small className="mt-1 block text-[11px] text-amber-700 dark:text-amber-400">
                          Kelebihan {formatCurrency(payment.unallocated)}
                        </small>
                      )}
                    </div>
                  </div>
                ))}

              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
