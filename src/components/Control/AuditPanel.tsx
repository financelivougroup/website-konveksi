import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Loader2, Lock, RefreshCw, ScrollText } from 'lucide-react';
import { changePeriod, readAudit, readPeriods, type AuditRow, type PeriodRow } from '@/services/control';
import { AppDatePicker } from '@/components/AppDatePicker';
import { AppSelect } from '@/components/AppSelect';
import { PillTabs, type PillTabItem } from '@/components/Production/PillTabs';
import { DataTable } from '@/components/Table/DataTable';
import { PageFooter } from '@/components/Table/PageFooter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { LOG_PAGE_SIZES } from '@/lib/pagination';

// Panel kontrol: Log Aktivitas (audit server, terbaru dulu) dan Kunci
// Transaksi per bulan (khusus owner). Kedua tabel memakai template grid
// Production List yang sama dengan Delivery/Material agar permukaan, ukuran
// teks, dan paginasi tidak berbeda dari layar operasional lain.

type Tab = 'log' | 'lock';

const ACTION_OPTIONS = [
  { value: 'CREATE', label: 'Buat' },
  { value: 'UPDATE', label: 'Ubah' },
  { value: 'DELETE', label: 'Hapus' },
  { value: 'APPROVE', label: 'Setujui' },
  { value: 'REJECT', label: 'Tolak' },
  { value: 'SEND_BACK', label: 'Kembalikan' },
  { value: 'CANCEL', label: 'Batalkan' },
  { value: 'CLOSE', label: 'Tutup' },
  { value: 'REOPEN', label: 'Buka kembali' },
];
const ACTION_LABEL: Record<string, string> = Object.fromEntries(ACTION_OPTIONS.map(option => [option.value, option.label]));
const EMPTY_AUDIT = { total: 0, rows: [] as AuditRow[] };

const GRID_SURFACE = 'rounded-lg border-0 bg-white dark:bg-card shadow-none';
const GRID_BODY = 'text-[12px] font-normal text-neutral-950 dark:text-foreground';
const GRID_HEADER = '[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground';

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('id-ID', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function changedFields(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

function displayValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

export function AuditPanel({ owner }: { owner: boolean }) {
  const [tab, setTab] = useState<Tab>('log');

  // Log Aktivitas
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [query, setQuery] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<number>(LOG_PAGE_SIZES[0]);
  const [reloadKey, setReloadKey] = useState(0);
  // `loading`/`error` DITURUNKAN dari kunci permintaan yang sudah mendarat,
  // bukan di-set sinkron di badan effect (aturan set-state-in-effect).
  const [auditState, setAuditState] = useState<{ key: string; total: number; rows: AuditRow[]; error: string } | null>(null);
  const [selected, setSelected] = useState<AuditRow | null>(null);

  // Kunci Transaksi
  const [periodState, setPeriodState] = useState<{ key: number; rows: PeriodRow[]; error: string } | null>(null);
  const [periodReloadKey, setPeriodReloadKey] = useState(0);
  const [month, setMonth] = useState('');
  const [reason, setReason] = useState('');
  const [lockError, setLockError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState<{ month: string; closed: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  const requestKey = `${from}|${to}|${query.trim()}|${action}|${page}|${size}|${reloadKey}`;
  const landedAudit = auditState?.key === requestKey ? auditState : null;
  // Keep the previous result visible while a new search/page request runs so
  // typing and clearing never flashes a loading placeholder or empties the
  // table (focus and pagination stay on the same rendered tree).
  const audit = landedAudit ?? auditState ?? EMPTY_AUDIT;
  const loading = landedAudit === null;
  const initialLoading = loading && auditState === null;
  const searching = loading && auditState !== null;
  const error = landedAudit?.error ?? '';

  const landedPeriods = periodState?.key === periodReloadKey ? periodState : null;
  const periods = landedPeriods?.rows ?? [];
  const periodsLoading = landedPeriods === null;
  const periodsError = landedPeriods?.error ?? '';

  useEffect(() => {
    if (tab !== 'log') return;
    let cancelled = false;
    readAudit({ from, to, query: query.trim(), action, page, size })
      .then(result => {
        if (cancelled) return;
        setAuditState({ key: requestKey, total: result.total, rows: result.rows, error: '' });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setAuditState({ key: requestKey, total: 0, rows: [], error: errorMessage(cause) || 'Gagal memuat log aktivitas.' });
      });
    return () => { cancelled = true; };
  }, [tab, from, to, query, action, page, size, reloadKey, requestKey]);

  useEffect(() => {
    if (!owner || tab !== 'lock') return;
    let cancelled = false;
    readPeriods()
      .then(rows => {
        if (cancelled) return;
        setPeriodState({ key: periodReloadKey, rows, error: '' });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setPeriodState({ key: periodReloadKey, rows: [], error: errorMessage(cause) || 'Gagal memuat periode.' });
      });
    return () => { cancelled = true; };
  }, [owner, tab, periodReloadKey]);

  const currentPeriod = periods.find(period => period.month === month.trim());
  const targetClosed = currentPeriod ? !currentPeriod.closed : true;

  const reloadAudit = () => setReloadKey(value => value + 1);

  const askPeriodChange = () => {
    setNotice('');
    const targetMonth = month.trim();
    if (!/^\d{4}-\d{2}$/.test(targetMonth)) {
      setLockError('Pilih bulan periode (YYYY-MM).');
      return;
    }
    if (!reason.trim()) {
      setLockError('Alasan wajib diisi.');
      return;
    }
    setLockError('');
    setConfirm({ month: targetMonth, closed: targetClosed });
  };

  const submitPeriodChange = () => {
    if (!confirm || saving) return;
    const { month: targetMonth, closed } = confirm;
    setSaving(true);
    setLockError('');
    changePeriod(targetMonth, closed, reason.trim())
      .then(() => {
        setSaving(false);
        setConfirm(null);
        setReason('');
        setNotice(closed ? `Periode ${targetMonth} ditutup.` : `Periode ${targetMonth} dibuka kembali.`);
        setPeriodReloadKey(value => value + 1);
      })
      .catch((cause: unknown) => {
        setSaving(false);
        setConfirm(null);
        setLockError(errorMessage(cause) || 'Gagal mengubah status periode.');
      });
  };

  const auditColumns: ComponentProps<typeof DataTable>['columns'] = [
    { key: 'col0', label: 'Waktu', width: '148px', render: (row: Record<string, unknown>) => String(row.col0) },
    { key: 'col1', label: 'Pengguna', width: '150px', render: (row: Record<string, unknown>) => String(row.col1) },
    { key: 'col2', label: 'Peran', width: '112px', render: (row: Record<string, unknown>) => String(row.col2) },
    { key: 'col3', label: 'Aksi', width: '118px', render: (row: Record<string, unknown>) => String(row.col3) },
    { key: 'col4', label: 'Entitas', width: '150px', render: (row: Record<string, unknown>) => String(row.col4) },
    { key: 'col5', label: 'Referensi', width: '150px', render: (row: Record<string, unknown>) => String(row.col5) },
    { key: 'col6', label: 'Detail', width: '92px', render: (row: Record<string, unknown>) => row.col6 as ReactNode },
  ];
  const auditRows = audit.rows.map(row => ({
    id: row.id,
    col0: formatWhen(row.at),
    col1: row.actor,
    col2: row.role,
    col3: ACTION_LABEL[row.action] ?? row.action,
    col4: row.entity,
    col5: row.ref,
    col6: (
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2 text-[11px]"
        aria-label={`Lihat detail ${row.id}`}
        onClick={() => setSelected(row)}
      >
        Lihat
      </Button>
    ),
  }));

  const periodColumns: ComponentProps<typeof DataTable>['columns'] = [
    { key: 'col0', label: 'Bulan', width: '110px', render: (row: Record<string, unknown>) => String(row.col0) },
    { key: 'col1', label: 'Status', width: '130px', render: (row: Record<string, unknown>) => row.col1 as ReactNode },
    { key: 'col2', label: 'Alasan', width: '212px', render: (row: Record<string, unknown>) => String(row.col2) },
    { key: 'col3', label: 'Oleh', width: '150px', render: (row: Record<string, unknown>) => String(row.col3) },
    { key: 'col4', label: 'Waktu', width: '148px', render: (row: Record<string, unknown>) => String(row.col4) },
  ];
  const periodRows = periods.map(period => ({
    id: period.month,
    col0: period.month,
    col1: (
      <span className={period.closed ? 'font-medium text-slate-900' : 'text-slate-500'}>
        {period.closed ? 'Tertutup' : 'Terbuka'}
      </span>
    ),
    col2: period.reason,
    col3: period.actor,
    col4: formatWhen(period.at),
  }));

  const diffKeys = selected ? changedFields(selected.before ?? {}, selected.after ?? {}) : [];

  const tabs: PillTabItem<Tab>[] = owner
    ? [
        { id: 'log' as const, label: 'Log Aktivitas', icon: ScrollText },
        { id: 'lock' as const, label: 'Kunci Transaksi', icon: Lock },
      ]
    : [{ id: 'log' as const, label: 'Log Aktivitas', icon: ScrollText }];

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <PillTabs items={tabs} active={tab} onChange={setTab} aria-label="Panel kontrol" />
        {tab === 'log' ? (
          <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={reloadAudit}>
            <RefreshCw className="h-3.5 w-3.5" /> Muat ulang
          </Button>
        ) : (
          <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setPeriodReloadKey(value => value + 1)}>
            <RefreshCw className="h-3.5 w-3.5" /> Muat ulang
          </Button>
        )}
      </div>

      {tab === 'log' ? (
        <>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <div className="w-[142px]">
              <AppDatePicker id="audit-from" value={from} onChange={value => { setFrom(value); setPage(1); }} placeholder="Dari tanggal" />
            </div>
            <div className="w-[142px]">
              <AppDatePicker id="audit-to" value={to} onChange={value => { setTo(value); setPage(1); }} placeholder="Sampai tanggal" />
            </div>
            <div className="relative w-[220px]">
              <Input
                id="audit-query"
                type="search"
                value={query}
                onChange={event => { setQuery(event.target.value); setPage(1); }}
                placeholder="Cari pengguna, entitas, referensi…"
                className="h-7 w-full pr-7 text-[11px]"
                aria-label="Cari log aktivitas"
              />
              {searching && (
                <Loader2
                  aria-hidden="true"
                  data-search-pending="true"
                  className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 animate-spin text-muted-foreground"
                />
              )}
            </div>
            <div className="w-[142px]">
              <AppSelect
                bare
                id="audit-action"
                value={action}
                onValueChange={value => { setAction(value); setPage(1); }}
                options={ACTION_OPTIONS}
                placeholder="Semua aksi"
              />
            </div>
          </div>

          {error && (
            <div role="alert" className="shrink-0 rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-[11px] text-destructive">
              {error}
            </div>
          )}

          {selected && (
            <div className="shrink-0 rounded-lg border border-border bg-card p-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 text-[11px] text-slate-600">
                  <p className="text-[12px] font-semibold text-slate-900">
                    Detail audit · {ACTION_LABEL[selected.action] ?? selected.action} {selected.entity}
                  </p>
                  <p className="mt-0.5">
                    {formatWhen(selected.at)} · {selected.actor} ({selected.role}) · {selected.ref || '—'}
                  </p>
                </div>
                <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setSelected(null)}>
                  Tutup detail
                </Button>
              </div>
              <div className="mt-2 overflow-x-auto rounded-md border border-border">
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-[#F2F4F7] text-left text-[10px] font-medium uppercase tracking-wide text-[#101828]">
                      <th className="px-2 py-1.5">Bidang</th>
                      <th className="px-2 py-1.5">Sebelum</th>
                      <th className="px-2 py-1.5">Sesudah</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diffKeys.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-2 py-2 text-slate-500">Tidak ada perubahan bidang.</td>
                      </tr>
                    ) : diffKeys.map(key => (
                      <tr key={key} className="border-t border-[#F0F0F0] align-top">
                        <td className="px-2 py-1 font-medium text-slate-700">{key}</td>
                        <td className="px-2 py-1 text-slate-500 line-through decoration-slate-300">
                          {displayValue(selected.before?.[key])}
                        </td>
                        <td className="px-2 py-1 text-slate-900">
                          {displayValue(selected.after?.[key])}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
            <DataTable
              variant="plain"
              fillTemplate
              fillHeight
              rowHeight="relaxed"
              bodyTextClass={GRID_BODY}
              surfaceClassName={GRID_SURFACE}
              headerRowClassName={GRID_HEADER}
              columns={auditColumns}
              data={auditRows}
              emptyMessage={<div className="py-10 text-center text-[13px] text-gray-400">{initialLoading ? 'Memuat…' : 'Tidak ada data'}</div>}
            />
          </div>
          <PageFooter
            total={audit.total}
            loaded={audit.rows.length}
            unit="log"
            page={page}
            pageSize={size}
            pageSizes={LOG_PAGE_SIZES}
            onPageChange={setPage}
            onPageSizeChange={nextSize => { setSize(nextSize); setPage(1); }}
          />
        </>
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap items-end gap-2 rounded-lg border border-border bg-card p-2">
            <div className="w-[142px]">
              <label htmlFor="control-lock-month" className="mb-1 block text-[11px] font-medium text-slate-600">Bulan</label>
              <Input
                id="control-lock-month"
                type="month"
                value={month}
                onChange={event => { setMonth(event.target.value); setLockError(''); setNotice(''); }}
                className="h-8 text-[12px]"
              />
            </div>
            <div className="min-w-[220px] flex-1">
              <label htmlFor="control-lock-reason" className="mb-1 block text-[11px] font-medium text-slate-600">Alasan</label>
              <Input
                id="control-lock-reason"
                value={reason}
                onChange={event => { setReason(event.target.value); setLockError(''); }}
                placeholder="Wajib diisi"
                className="h-8 text-[12px]"
              />
            </div>
            <Button size="sm" className="h-8 text-[11px]" disabled={saving} onClick={askPeriodChange}>
              {targetClosed ? 'Tutup Periode' : 'Buka Periode'}
            </Button>
            {currentPeriod && (
              <p className="w-full text-[11px] text-slate-500">
                Periode {currentPeriod.month} sedang {currentPeriod.closed ? 'tertutup' : 'terbuka'}.
              </p>
            )}
          </div>

          {(lockError || periodsError) && (
            <div role="alert" className="shrink-0 rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-[11px] text-destructive">
              {lockError || periodsError}
            </div>
          )}
          {notice && (
            <div role="status" className="shrink-0 rounded-md border border-border bg-card px-2 py-1.5 text-[11px] text-slate-600">
              {notice}
            </div>
          )}

          <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
            <DataTable
              variant="plain"
              fillTemplate
              fillHeight
              rowHeight="relaxed"
              bodyTextClass={GRID_BODY}
              surfaceClassName={GRID_SURFACE}
              headerRowClassName={GRID_HEADER}
              columns={periodColumns}
              data={periodRows}
              emptyMessage={<div className="py-10 text-center text-[13px] text-gray-400">{periodsLoading ? 'Memuat…' : 'Belum ada periode'}</div>}
            />
          </div>
          <PageFooter
            total={periods.length}
            loaded={periodRows.length}
            unit="periode"
            page={1}
            pageSize={Math.max(1, periodRows.length || LOG_PAGE_SIZES[0])}
            pageSizes={LOG_PAGE_SIZES}
            onPageChange={() => {}}
          />
        </>
      )}

      <AlertDialog open={confirm !== null} onOpenChange={open => { if (!open && !saving) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.closed ? `Tutup periode ${confirm?.month}?` : `Buka kembali periode ${confirm?.month}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.closed
                ? 'Transaksi pada periode ini akan dikunci untuk semua pengguna. Alasan tercatat di log audit.'
                : 'Transaksi pada periode ini akan diizinkan kembali. Alasan tercatat di log audit.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Batal</AlertDialogCancel>
            <AlertDialogAction disabled={saving} onClick={event => { event?.preventDefault?.(); submitPeriodChange(); }}>
              Ya, {confirm?.closed ? 'tutup' : 'buka'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
