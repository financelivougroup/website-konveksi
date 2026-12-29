import { useState } from 'react';
import { Plus } from 'lucide-react';
import { LoadError } from '@/components/LoadError';
import { PageHeader } from '@/components/Layout/PageHeader';
import { PillTabs } from '@/components/Production/PillTabs';
import { TableSkeleton } from '@/components/Table/TableSkeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { formatMonthYearFromYm } from '@/lib/monthYear';
import { currentPeriod, monthRows, walletBalance, topupColumns, topupStages } from '@/lib/pettyCash';
import { cn } from '@/lib/utils';
import { cashOverview, type CashTopup } from '@/services/pettyCash';
import { CashForm, Movements, Proof, TopupDetail } from './finance/CashDialogs';
import { Grid, Refresh, SearchField } from './finance/DeskControls';
import { ROW_BUTTON, rp, stamp, useRead, valueOfResult } from './finance/desk';

const load = () => valueOfResult(cashOverview());
const monthColumns = {
  Bulan: 122,
  'Saldo awal': 132,
  'Top up': 132,
  Terpakai: 168,
  'Menurut data': 140,
  Dicatat: 132,
  Selisih: 140,
  Bukti: 105,
  PIC: 113,
  Catatan: 94,
};
const editColumns = { ...monthColumns, Aksi: 74 };
const topupListColumns = {
  Tanggal: 134,
  Nomor: 114,
  Dompet: 110,
  Bulan: 122,
  Nominal: 132,
  Pengaju: 120,
  Status: 150,
  Catatan: 200,
  Diskusi: 76,
};
export function PettyCashPage({ access }: { access: AccessLevel }) {
  const { profile } = useAuth();
  if (access === 'none' || !['finance', 'owner'].includes(profile.role)) return null;
  return <CashDesk edit={access !== 'view'} />;
}
function CashDesk({ edit }: { edit: boolean }) {
  const query = useRead(load);
  const { data } = query;
  const [account, setAccount] = useState('');
  const [tab, setTab] = useState('months');
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<{ kind: 'close' | 'topup' | 'spent'; period: string }>();
  const [detail, setDetail] = useState<CashTopup>();
  const [changed, setChanged] = useState(false);
  const wallets = data?.accounts.map((wallet) => ({ wallet, rows: monthRows(data, wallet.id) })) ?? [];
  const active = wallets.find((x) => x.wallet.id === account) ?? wallets[0];
  const wallet = active?.wallet;
  const name = (row: CashTopup) => data?.accounts.find((a) => a.id === row.accountId)?.name ?? row.accountId;
  const requests = (data?.topups ?? [])
    .filter((x) =>
      [
        x.requestNo,
        name(x),
        x.note,
        formatMonthYearFromYm(x.period),
        x.amount,
        rp(x.amount),
        x.submittedBy,
        topupStages[x.status].label,
      ]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
  function close() {
    setDialog(undefined);
    setDetail(undefined);
    if (changed) query.reload();
    setChanged(false);
  }
  function done() {
    setDialog(undefined);
    setDetail(undefined);
    setChanged(false);
    query.reload();
  }
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 text-xs max-sm:overflow-y-auto">
      <PageHeader title="Kas Kecil">
        <Refresh {...query} />
        {edit && wallet && (
          <>
            <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'close', period: currentPeriod() })}>
              Tutup bulan
            </Button>
            <Button size="sm" onClick={() => setDialog({ kind: 'topup', period: currentPeriod() })}>
              <Plus />
              Ajukan top up
            </Button>
          </>
        )}
      </PageHeader>
      {query.error && <LoadError error={query.error} onRetry={query.reload} />}
      {query.loading && <TableSkeleton columns={9} />}
      {data && !wallet && <p>Belum ada dompet aktif.</p>}
      {wallet && data && (
        <>
          <div className="grid shrink-0 gap-2 sm:grid-cols-3">
            {wallets.map(({ wallet: w, rows }) => (
              <Button
                key={w.id}
                variant="outline"
                aria-pressed={w.id === wallet.id}
                className="h-auto flex-wrap justify-between gap-1 px-3 py-3 text-xs aria-pressed:border-foreground aria-pressed:bg-muted"
                onClick={() => setAccount(w.id)}
              >
                {w.name}
                <strong className="text-sm tabular-nums">{rp(walletBalance(rows))}</strong>
              </Button>
            ))}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <PillTabs
              aria-label="Tampilan Kas Kecil"
              active={tab}
              onChange={setTab}
              items={[
                { id: 'months', label: 'Saldo bulanan' },
                { id: 'board', label: 'Kanban' },
                { id: 'list', label: 'Table List' },
              ]}
            />
            {tab === 'months' ? (
              <strong>{wallet.name}</strong>
            ) : (
              <SearchField placeholder="Cari top up semua dompet" value={search} onChange={setSearch} />
            )}
          </div>
          {tab === 'months' ? (
            <Grid
              key="months"
              unit="bulan"
              resetKey={wallet.id}
              columns={edit ? editColumns : monthColumns}
              rows={active.rows}
              cells={(x) => [
                x.label,
                rp(x.opening),
                rp(x.topup),
                <Button
                  variant="link"
                  className="h-auto p-0 text-xs font-normal tabular-nums pointer-coarse:after:-inset-y-2.5"
                  onClick={() => setDialog({ kind: 'spent', period: x.period })}
                >
                  {rp(x.spent)} ({x.count})
                </Button>,
                rp(x.expected),
                rp(x.recorded),
                <span className={cn('tabular-nums', x.difference && 'text-destructive')}>{rp(x.difference)}</span>,
                x.balance?.hasProof ? <Proof id={x.balance.id} className={ROW_BUTTON} /> : '—',
                x.balance?.recordedBy ?? '—',
                x.balance?.note || '—',
                ...(edit
                  ? [
                      x.period <= currentPeriod() && (
                        <Button
                          variant="outline"
                          size="sm"
                          className={ROW_BUTTON}
                          onClick={() => setDialog({ kind: 'close', period: x.period })}
                        >
                          {x.balance ? 'Ubah' : 'Tutup'}
                        </Button>
                      ),
                    ]
                  : []),
              ]}
            />
          ) : tab === 'list' ? (
            <Grid
              key="list"
              unit="top up"
              resetKey={search}
              columns={topupListColumns}
              rows={requests}
              cells={(x) => [
                stamp(x.submittedAt),
                <Button
                  variant="link"
                  className="h-auto p-0 text-xs pointer-coarse:after:-inset-y-2.5"
                  onClick={() => setDetail(x)}
                >
                  {x.requestNo}
                </Button>,
                name(x),
                formatMonthYearFromYm(x.period),
                rp(x.amount),
                x.submittedBy,
                topupStages[x.status].label,
                x.note || '—',
                x.commentCount,
              ]}
            />
          ) : (
            <div className="flex gap-3 max-sm:flex-col sm:min-h-0 sm:flex-1 sm:overflow-x-auto">
              {[...topupColumns, ...(requests.some((x) => x.status === 'REJECTED') ? ['REJECTED' as const] : [])].map(
                (status) => {
                  const items = requests.filter((x) => x.status === status);
                  return (
                    <section
                      key={status}
                      className="flex min-h-0 flex-col rounded-xl border bg-muted/40 sm:min-w-[210px] sm:flex-1"
                    >
                      <h2 className="flex items-center gap-2 p-3 text-sm font-medium">
                        {topupStages[status].label}
                        <Badge variant="secondary" className="ml-auto">
                          {items.length}
                        </Badge>
                      </h2>
                      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 pt-0">
                        {items.map((x) => (
                          <Button
                            key={x.id}
                            variant="outline"
                            className="grid h-auto w-full min-w-0 grid-cols-1 justify-items-start gap-1 rounded-xl bg-card p-3 text-left text-[13px] font-normal"
                            onClick={() => setDetail(x)}
                          >
                            <span className="w-full truncate font-semibold tabular-nums">{x.requestNo}</span>
                            <span className="w-full truncate">{name(x)}</span>
                            <span>{formatMonthYearFromYm(x.period)}</span>
                            <strong className="tabular-nums">{rp(x.amount)}</strong>
                            <span className="w-full truncate text-[11px] text-muted-foreground">
                              {x.submittedBy} · {stamp(x.submittedAt)}
                            </span>
                          </Button>
                        ))}
                      </div>
                    </section>
                  );
                },
              )}
            </div>
          )}
          {dialog &&
            (dialog.kind === 'spent' ? (
              <Movements wallet={wallet} period={dialog.period} close={close} />
            ) : (
              <CashForm
                wallet={wallet}
                initial={dialog.period}
                balances={data.balances}
                topup={dialog.kind === 'topup'}
                close={close}
                done={done}
              />
            ))}
          {detail && (
            <TopupDetail
              row={detail}
              wallet={name(detail)}
              edit={edit}
              balance={data.balances.find((x) => x.id === detail.balanceId)}
              close={close}
              done={done}
              commented={() => setChanged(true)}
            />
          )}
        </>
      )}
    </main>
  );
}
