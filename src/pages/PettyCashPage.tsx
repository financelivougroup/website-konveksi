import { useState } from 'react';
import { PageHeader } from '@/components/Layout/PageHeader';
import { PillTabs } from '@/components/Production/PillTabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { currentPeriod, monthRows, walletBalance, topupColumns, topupStages } from '@/lib/pettyCash';
import { cashOverview, type CashTopup } from '@/services/pettyCash';
import { CashForm, Movements, Proof, TopupDetail } from './finance/CashDialogs';
import { Grid, Notice, Refresh } from './finance/DeskControls';
import { rp, stamp, useRead, valueOfResult } from './finance/desk';
const load = () => valueOfResult(cashOverview());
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
      [x.requestNo, name(x), x.note, x.period, x.submittedBy, topupStages[x.status].label]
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
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto p-3 text-xs">
      <PageHeader title="Kas Kecil">
        <Refresh {...query} />
        {edit && wallet && (
          <>
            <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'close', period: currentPeriod() })}>
              Tutup bulan
            </Button>
            <Button size="sm" onClick={() => setDialog({ kind: 'topup', period: currentPeriod() })}>
              Ajukan top up
            </Button>
          </>
        )}
      </PageHeader>
      <Notice {...query} />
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
              size="sm"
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
              <Input
                className="h-8 max-w-xs"
                placeholder="Cari top up semua dompet"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
          </div>
          {tab === 'months' ? (
            <Grid
              key={wallet.id}
              rows={active.rows}
              rowKey={(x) => x.period}
              headers={[
                'Bulan',
                'Saldo awal',
                'Top up',
                'Terpakai',
                'Menurut data',
                'Dicatat',
                'Selisih',
                'Bukti',
                'PIC',
                'Catatan',
                'Aksi',
              ]}
              cells={(x) => [
                x.label,
                rp(x.opening),
                rp(x.topup),
                <Button
                  size="sm"
                  variant="link"
                  className="h-7 px-0 text-xs"
                  onClick={() => setDialog({ kind: 'spent', period: x.period })}
                >
                  {rp(x.spent)} ({x.count})
                </Button>,
                rp(x.expected),
                rp(x.recorded),
                <span className={x.difference ? 'text-destructive' : ''}>{rp(x.difference)}</span>,
                x.balance?.hasProof ? <Proof id={x.balance.id} /> : '—',
                x.balance?.recordedBy ?? '—',
                x.balance?.note,
                edit && x.period <= currentPeriod() && (
                  <Button variant="outline" size="sm" onClick={() => setDialog({ kind: 'close', period: x.period })}>
                    {x.balance ? 'Ubah' : 'Tutup'}
                  </Button>
                ),
              ]}
            />
          ) : tab === 'list' ? (
            <Grid
              key={search}
              rows={requests}
              rowKey={(x) => x.id}
              headers={['Tanggal', 'Nomor', 'Dompet', 'Bulan', 'Nominal', 'Pengaju', 'Status', 'Catatan', 'Diskusi']}
              cells={(x) => [
                stamp(x.submittedAt),
                <Button size="sm" variant="link" className="px-0" onClick={() => setDetail(x)}>
                  {x.requestNo}
                </Button>,
                name(x),
                x.period,
                rp(x.amount),
                x.submittedBy,
                topupStages[x.status].label,
                x.note,
                x.commentCount,
              ]}
            />
          ) : (
            <div className="flex min-h-48 gap-2 overflow-auto max-sm:flex-col">
              {[...topupColumns, ...(requests.some((x) => x.status === 'REJECTED') ? ['REJECTED' as const] : [])].map(
                (status) => {
                  const items = requests.filter((x) => x.status === status);
                  return (
                    <section key={status} className="min-w-[210px] flex-1 space-y-2 rounded-lg bg-muted/60 p-2 max-sm:flex-none">
                      <h3 className="flex justify-between font-medium">
                        {topupStages[status].label}
                        <span>{items.length}</span>
                      </h3>
                      {items.map((x) => (
                        <Button
                          key={x.id}
                          variant="outline"
                          className="grid h-auto w-full justify-stretch gap-1 p-3 text-left text-xs"
                          onClick={() => setDetail(x)}
                        >
                          <span>
                            {x.requestNo} · {x.period}
                          </span>
                          <strong>
                            {name(x)} · {rp(x.amount)}
                          </strong>
                          <span className="truncate text-muted-foreground">
                            {x.submittedBy} · {stamp(x.submittedAt)}
                          </span>
                        </Button>
                      ))}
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
