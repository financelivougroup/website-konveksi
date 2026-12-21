import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { AppSelect } from '@/components/AppSelect';
import { ProductionListGrid as Grid } from '@/components/Table/ProductionListGrid';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { StockDialog, type StockTask } from '@/components/MaterialInventory/StockDialog';
import { clientInventory, isMovement, loadInventory, movementLabels, permissions, qty } from '@/components/MaterialInventory/inventory';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { read, type MaterialBalance, type MaterialInventory } from '@/services/materialInventory';

const tabs = ['Stok', 'Mutasi', 'Stok opname', 'Pemakaian'];
const statuses = { PENDING: 'Menunggu', APPROVED: 'Disetujui', REJECTED: 'Ditolak' };
const when = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'medium' });
const historyLabels: Record<string, string> = { RECEIVE: 'Penerimaan', ADJUST_IN: 'Koreksi masuk', ADJUST_OUT: 'Koreksi keluar' };

export function MaterialInventoryPage({ access, initialCount }: { access: AccessLevel; initialCount?: string }) {
  const { profile } = useAuth();
  if (access === 'none') return <p role="alert" className="p-4 text-sm">Akses stok material tidak tersedia.</p>;
  return <Inventory initialCount={initialCount} key={`${profile.id}:${profile.role}:${access}`} rights={permissions(profile.role, access)} />;
}

function Inventory({ rights, initialCount }: { initialCount?:string; rights: ReturnType<typeof permissions> }) {
  const [tab, setTab] = useState(initialCount ? 'Stok opname' : tabs[0]);
  const [focus, setFocus] = useState(initialCount);
  const [client, setClient] = useState('');
  const [task, setTask] = useState<StockTask | null>(null);
  const [data, setData] = useState<MaterialInventory | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);
  const history = tab === 'Mutasi';
  const loading = !failed && !data;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void loadInventory(read, history, signal).then(result => {
      if (!signal.aborted) setData(result);
    }, () => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [revision, history]);

  function reload(notice = '') {
    setFocus(undefined);
    setTask(null);
    setMessage(notice);
    setFailed(false);
    setData(null);
    setRevision(value => value + 1);
  }
  const clients = [...new Set(data?.balances.map(lot => lot.owner))].sort();
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-3 py-4">
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="mr-auto text-lg font-semibold">Stok Material</h1>
      {focus && <Button size="sm" variant="outline" onClick={() => setFocus(undefined)}>Semua opname</Button>}
      <AppSelect bare id="stock-client" key={client} placeholder="Semua Client" triggerClassName="h-8 w-40 text-xs"
        value={client} disabled={loading} onValueChange={setClient} options={clients.map(value => ({ value, label: value }))} />
      <Button variant="outline" size="icon" className="size-8" aria-label="Muat ulang stok" disabled={loading} onClick={() => reload()}>
        <RefreshCw className="size-4" />
      </Button>
      <ActivityLogButton />
    </div>
    <Tabs className="flex min-h-0 flex-1 flex-col" value={tab} onValueChange={next => {
      if ((next === 'Mutasi') !== history) reload();
      else setMessage('');
      setFocus(undefined);
      setTab(next);
    }}>
      <div className="shrink-0 overflow-x-auto"><TabsList aria-label="Inventaris material">
        {tabs.map(name => <TabsTrigger key={name} value={name} className="text-xs">{name}</TabsTrigger>)}
      </TabsList></div>
      {message && <p role="status" className="mt-2 text-sm">{message}</p>}
      {failed && <p role="alert" className="mt-2 text-sm text-destructive">Data stok gagal dimuat. Muat ulang stok.</p>}
      {loading && <p role="status" className="mt-2 text-sm">Memuat stok…</p>}
      {data && <TabsContent value={tab} className="flex min-h-0 flex-1 flex-col">
        <InventoryTable key={JSON.stringify([tab, client])} data={focus ? {...data,counts:data.counts.filter(c=>c.id===focus)} : data} tab={tab} client={client} rights={rights} open={setTask} />
      </TabsContent>}
    </Tabs>
    {task && rights.write && (task.mode !== 'decision' || rights.decide(task.count)) &&
      <StockDialog task={task} close={() => setTask(null)} saved={reload} />}
  </div>;
}

interface TableProps {
  data: MaterialInventory;
  tab: string;
  client: string;
  rights: ReturnType<typeof permissions>;
  open: (task: StockTask) => void;
}

function InventoryTable({ data, tab, client, rights, open }: TableProps) {
  const { lots, orders, balances, counts, movements, requirements } = useMemo(() => clientInventory(data, client), [data, client]);
  const showDecision = counts.some(rights.decide);
  const identity = ['Client', 'Order', 'Material', 'Lot', 'Satuan'];
  const describe = (lot?: MaterialBalance, order = lot?.orderId) => [lot?.owner, order, lot?.material, lot?.lot, lot?.unit];
  if (tab === 'Mutasi') return <Grid rows={movements} headers={['Waktu', 'Mutasi', ...identity, 'Jumlah', 'Catatan']}
    cells={m => [when.format(new Date(m.at)), isMovement(m.kind) ? movementLabels[m.kind] : historyLabels[m.kind] ?? 'Lainnya',
      ...describe(lots.get(m.lotId), m.orderId), qty(m.quantity), m.kind === 'RECEIVE' ? null : m.note]} />;
  if (tab === 'Pemakaian') return <Grid rows={requirements}
    headers={['Client', 'Order', 'Material', 'Satuan', 'Kebutuhan', 'Aktual', 'Aktual − kebutuhan', 'Limbah']}
    cells={r => [orders.get(r.orderId), r.orderId, r.material, r.unit, qty(r.required), qty(r.actual),
      qty(r.required === null ? null : r.actual - r.required), qty(r.waste)]} />;
  if (tab === 'Stok opname') return <Grid rows={counts}
    headers={[...identity, 'Sistem', 'Fisik', 'Selisih', 'Alasan', 'Status', ...(showDecision ? ['Keputusan'] : [])]}
    cells={c => {
      const lot = lots.get(c.lotId);
      const cells: ReactNode[] = [...describe(lot), qty(c.expected), qty(c.actual), qty(c.actual - c.expected), c.reason, statuses[c.status]];
      if (showDecision) cells.push(lot && rights.decide(c) && <div className="flex gap-1">
        <Button size="sm" className="h-7 text-xs" onClick={() => open({ mode: 'decision', lot, count: c, approve: true })}>Setujui</Button>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => open({ mode: 'decision', lot, count: c, approve: false })}>Tolak</Button>
      </div>);
      return cells;
    }} />;
  return <Grid rows={balances} headers={[...identity, 'Stok gudang', 'Reservasi', 'Tersedia', 'Dalam produksi', 'Terpakai', 'Limbah', ...(rights.write ? ['Aksi'] : [])]}
    cells={lot => [...describe(lot), qty(lot.onHand), qty(lot.reserved), qty(lot.available), qty(lot.wip), qty(lot.consumed), qty(lot.waste),
      ...(rights.write ? [<div className="flex gap-1">
        <Button size="sm" className="h-7 text-xs" onClick={() => open({ mode: 'move', lot })}>Catat mutasi</Button>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => open({ mode: 'count', lot })}>Stok opname</Button>
      </div>] : [])]} />;
}