import { useCallback, useState } from 'react';
import { PageHeader } from '@/components/Layout/PageHeader';
import { PillTabs } from '@/components/Production/PillTabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import { matchTotal, summarize } from '@/lib/bankReconciliation';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { bankMutationList, type Mutation, type MutationImportResult } from '@/services/bankMutations';
import { ImportDialog, ReconcileDialog } from './finance/BankDialogs';
import { Grid, Notice, Refresh } from './finance/DeskControls';
import { day, rp, stamp, useRead, valueOfResult } from './finance/desk';
const statusLabels = { UNMATCHED: 'Belum cocok', RECONCILED: 'Cocok', IGNORED: 'Diabaikan' };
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
  const items = (query.data?.items ?? [])
    .filter((x) =>
      [x.bank, x.accountNo, x.description, x.importedBy, x.sourceFile, x.amount, x.direction]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || Date.parse(b.importedAt) - Date.parse(a.importedAt));
  const counts = summarize(items);
  const rows = items.filter((x) => status === 'all' || x.status === status);
  const totals = summarize(rows).total;
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto p-3 text-xs">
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
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Input
          className="h-8 max-w-xs text-xs"
          placeholder="Cari rekening, keterangan, nominal"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Input
          className="h-8 w-36 text-xs"
          aria-label="Dari tanggal"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        –
        <Input
          className="h-8 w-36 text-xs"
          aria-label="Sampai tanggal"
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
      </div>
      <Notice {...query} />
      {query.data && (
        <>
          {query.data.truncated && (
            <p role="alert">Hanya 5.000 mutasi terbaru ditampilkan. Persempit rentang tanggal.</p>
          )}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <PillTabs
              size="sm"
              className="max-sm:grid max-sm:h-auto max-sm:w-full max-sm:grid-cols-2 max-sm:[&>button]:h-9 max-sm:[&>button]:justify-center"
              active={status}
              onChange={setStatus}
              items={[
                { id: 'all', label: `Semua (${counts.total.count})` },
                { id: 'UNMATCHED', label: `Belum cocok (${counts.unmatched.count})` },
                { id: 'RECONCILED', label: `Cocok (${counts.reconciled.count})` },
                { id: 'IGNORED', label: `Diabaikan (${counts.ignored.count})` },
              ]}
            />
            <span className="tabular-nums">
              Keluar <strong>{rp(totals.debit)}</strong> · Masuk <strong>{rp(totals.credit)}</strong>
            </span>
          </div>
          <Grid
            key={JSON.stringify([status, search, from, to])}
            headers={[
              'Tanggal',
              'Bank',
              'Keterangan',
              'Keluar',
              'Masuk',
              'Status',
              ...(reconcile ? ['Pasangan', 'Selisih'] : ['Saldo', 'Cabang', 'Tanggal Import', 'PIC Import', 'Berkas']),
            ]}
            rows={rows}
            rowKey={(x) => x.id}
            cells={(x) => [
              day(x.date) + (x.pending ? ' · PEND' : ''),
              `${x.bank} ${x.accountNo}`,
              <div className="max-w-xs whitespace-normal break-words">{x.description}</div>,
              x.direction === 'DEBIT' ? rp(x.amount) : '—',
              x.direction === 'CREDIT' ? rp(x.amount) : '—',
              reconcile ? (
                <Button size="sm" variant="outline" onClick={() => setDetail(x)}>
                  {statusLabels[x.status]} →
                </Button>
              ) : (
                statusLabels[x.status]
              ),
              ...(reconcile
                ? [x.matches.length, rp(matchTotal(x.amount, x.matches).difference)]
                : [rp(x.balance), x.branch ?? '—', stamp(x.importedAt), x.importedBy, x.sourceFile]),
            ]}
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
