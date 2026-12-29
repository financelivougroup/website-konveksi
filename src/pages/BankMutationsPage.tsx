import { useCallback, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { LoadError } from '@/components/LoadError';
import { PageHeader } from '@/components/Layout/PageHeader';
import { PillTabs } from '@/components/Production/PillTabs';
import { TableSkeleton } from '@/components/Table/TableSkeleton';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { matchTotal, summarize } from '@/lib/bankReconciliation';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { cn } from '@/lib/utils';
import { bankMutationList, type Mutation, type MutationImportResult } from '@/services/bankMutations';
import { ImportDialog, ReconcileDialog } from './finance/BankDialogs';
import { Grid, Refresh, SearchField } from './finance/DeskControls';
import { day, directionNames, ROW_BUTTON, rp, stamp, useRead, valueOfResult } from './finance/desk';

const statusLabels = { UNMATCHED: 'Belum cocok', RECONCILED: 'Cocok', IGNORED: 'Diabaikan' };
const mutationColumns = { Tanggal: 132, Bank: 150, Keterangan: 220, Keluar: 132, Masuk: 132, Status: 100 };
const importColumns = {
  ...mutationColumns,
  Saldo: 140,
  Cabang: 80,
  'Tanggal Import': 134,
  'PIC Import': 116,
  Berkas: 160,
};
const reconcileColumns = { ...mutationColumns, Keterangan: 376, Status: 132, Pasangan: 84, Selisih: 140 };
const DATE_FIELD = '[&>button]:size-8 [&>input]:h-8 [&>input]:px-2 [&>input]:text-[12px]';

export function BankMutationsPage({ access, reconcile }: { access: AccessLevel; reconcile: boolean }) {
  const { profile } = useAuth();
  if (access === 'none' || !['owner', 'finance'].includes(profile.role)) return null;
  return <BankDesk key={String(reconcile)} edit={access !== 'view'} reconcile={reconcile} />;
}
function BankDesk({ edit, reconcile }: { edit: boolean; reconcile: boolean }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [importing, setImporting] = useState(false);
  const [summary, setSummary] = useState<MutationImportResult>();
  const [detail, setDetail] = useState<Mutation>();
  const query = useRead(
    useCallback(async () => {
      if (from && to && from > to) throw new Error('Tanggal awal melewati tanggal akhir.');
      return valueOfResult(bankMutationList({ from: from || null, to: to || null }));
    }, [from, to]),
  );
  const { data } = query;
  const items = (data?.items ?? [])
    .filter((x) =>
      [
        x.bank,
        x.accountNo,
        x.description,
        x.importedBy,
        x.sourceFile,
        x.amount,
        rp(x.amount),
        directionNames[x.direction],
      ]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || Date.parse(b.importedAt) - Date.parse(a.importedAt));
  const counts = summarize(items);
  const rows = items.filter((x) => status === 'all' || x.status === status);
  const totals = summarize(rows).total;
  const tabLabel = (name: string, { count }: { count: number }) =>
    data ? `${name} (${count.toLocaleString('id-ID')})` : name;
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 text-xs max-sm:overflow-y-auto">
      <PageHeader title={reconcile ? 'Rekonsiliasi' : 'Import Mutasi Bank'}>
        <Refresh {...query} />
        {!reconcile && edit && (
          <Button
            size="sm"
            onClick={() => {
              setSummary(undefined);
              setImporting(true);
            }}
          >
            <Upload />
            Impor CSV
          </Button>
        )}
      </PageHeader>
      {summary && (
        <p role="status">
          {summary.total} baris · {summary.inserted} baru · {summary.duplicate} duplikat · {summary.settled} PEND
          dibukukan
        </p>
      )}
      <PillTabs
        aria-label="Status mutasi"
        className="max-sm:grid max-sm:h-auto max-sm:w-full max-sm:grid-cols-2 max-sm:[&>button]:h-9 max-sm:[&>button]:justify-center"
        active={status}
        onChange={setStatus}
        items={[
          { id: 'all', label: tabLabel('Semua', counts.total) },
          { id: 'UNMATCHED', label: tabLabel('Belum cocok', counts.unmatched) },
          { id: 'RECONCILED', label: tabLabel('Cocok', counts.reconciled) },
          { id: 'IGNORED', label: tabLabel('Diabaikan', counts.ignored) },
        ]}
      />
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <SearchField placeholder="Cari rekening, keterangan, nominal" value={search} onChange={setSearch} />
        <div className="w-[142px] max-sm:w-[calc(50%-4px)]">
          <AppDatePicker
            aria-label="Dari tanggal"
            placeholder="Dari tanggal"
            className={DATE_FIELD}
            value={from}
            onChange={setFrom}
          />
        </div>
        <div className="w-[142px] max-sm:w-[calc(50%-4px)]">
          <AppDatePicker
            aria-label="Sampai tanggal"
            placeholder="Sampai tanggal"
            className={DATE_FIELD}
            value={to}
            onChange={setTo}
          />
        </div>
        {(from || to) && (
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground max-sm:order-last max-sm:ml-auto"
            aria-label="Hapus filter tanggal"
            title="Hapus filter tanggal"
            onClick={() => {
              setFrom('');
              setTo('');
            }}
          >
            <X />
          </Button>
        )}
        {data && (
          <span className="ml-auto tabular-nums max-sm:ml-0">
            Keluar <strong>{rp(totals.debit)}</strong> · Masuk <strong>{rp(totals.credit)}</strong>
          </span>
        )}
      </div>
      {query.error && <LoadError error={query.error} onRetry={query.reload} />}
      {query.loading && <TableSkeleton columns={8} />}
      {data && (
        <>
          {data.truncated && <p role="alert">Hanya 5.000 mutasi terbaru ditampilkan. Persempit rentang tanggal.</p>}
          <Grid
            unit="mutasi"
            resetKey={JSON.stringify([status, search, from, to])}
            columns={reconcile ? reconcileColumns : importColumns}
            rows={rows}
            cells={(x) => {
              const { difference } = matchTotal(x.amount, x.matches);
              return [
                day(x.date) + (x.pending ? ' · PEND' : ''),
                `${x.bank} ${x.accountNo}`,
                x.description,
                x.direction === 'DEBIT' ? rp(x.amount) : '—',
                x.direction === 'CREDIT' ? rp(x.amount) : '—',
                ...(reconcile
                  ? [
                      <Button size="sm" variant="outline" className={ROW_BUTTON} onClick={() => setDetail(x)}>
                        {statusLabels[x.status]} →
                      </Button>,
                      x.matches.length,
                      x.matches.length ? (
                        <span className={cn('tabular-nums', difference && 'text-destructive')}>{rp(difference)}</span>
                      ) : (
                        '—'
                      ),
                    ]
                  : [
                      statusLabels[x.status],
                      rp(x.balance),
                      x.branch ?? '—',
                      stamp(x.importedAt),
                      x.importedBy,
                      x.sourceFile,
                    ]),
              ];
            }}
          />
        </>
      )}
      {importing && (
        <ImportDialog
          close={() => setImporting(false)}
          done={(result) => {
            setImporting(false);
            setSummary(result);
            query.reload();
          }}
        />
      )}
      {detail && (
        <ReconcileDialog
          row={detail}
          edit={edit}
          close={() => setDetail(undefined)}
          done={() => {
            setDetail(undefined);
            query.reload();
          }}
        />
      )}
    </main>
  );
}
