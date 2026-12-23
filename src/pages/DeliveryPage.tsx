import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { ProductionListGrid as Grid } from '@/components/Table/ProductionListGrid';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DeliveryDialog, type Task } from '@/components/Delivery/DeliveryDialog';
import { deliveryView, rights, shipmentReceipt, total, type ShipmentView } from '@/components/Delivery/model';
import { TrackingPanel } from '@/components/Delivery/TrackingPanel';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { formatDisplayDate } from '@/lib/typedDate';
import { LogisticsBill } from '@/components/Delivery/LogisticsBill';
import { readDelivery, type Shipment, type DeliverySnapshot } from '@/services/delivery';

type PageTask = Task;

function shipmentBadge(shipment: ShipmentView) {
  if (!shipment.dispatchedDate) return { label: 'Menunggu Pengiriman', className: 'bg-amber-50 text-amber-800' };
  const receipt = shipmentReceipt(shipment);
  if (receipt.status === 'full') return { label: 'Diterima Lengkap', className: 'bg-emerald-50 text-emerald-700' };
  if (receipt.status === 'partial') return { label: 'Diterima Sebagian', className: 'bg-sky-50 text-sky-700' };
  return { label: 'Terkirim', className: 'bg-emerald-50 text-emerald-700' };
}

export function DeliveryPage({ access, orderId }: { access: AccessLevel; orderId?: string }) {
  const { profile } = useAuth();
  if (access === 'none' || !['owner', 'inventory', 'finance'].includes(profile.role)) {
    return <p role="alert" className="p-4 text-sm">Akses Delivery tidak tersedia.</p>;
  }
  return <Workspace key={`${profile.id}:${profile.role}:${access}:${orderId}`} orderId={orderId} permissions={rights(profile.role, access)} />;
}

function Workspace({ orderId, permissions }: { orderId?: string; permissions: ReturnType<typeof rights> }) {
  const [snapshot, setSnapshot] = useState<DeliverySnapshot | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [openNumber, setOpenNumber] = useState('');
  const [notice, setNotice] = useState('');
  const [bill, setBill] = useState<Shipment | null>(null);
  const [task, setTask] = useState<PageTask | null>(null);
  const [tab, setTab] = useState<'sj' | 'tracking'>('sj');
  const view = useMemo(() => snapshot && deliveryView(snapshot, orderId), [snapshot, orderId]);
  useEffect(() => {
    let active = true;
    void readDelivery().then(data => { if (!active) return;
      setSnapshot(data);
      const created = openNumber && data.shipments.find(s => s.number === openNumber);
      if (created) setTask({ type: 'detail', shipment: { ...created, partialView: false } }); }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [revision, openNumber]);

  function reload(message = '', number = '') {
    setOpenNumber(number);
    setNotice(message);
    setBill(null);
    setTask(null);
    setSnapshot(null);
    setError('');
    setRevision(v => v + 1);
  }
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3">
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="mr-auto text-lg font-semibold"><MobilePageTitle>Outbound · Surat Jalan</MobilePageTitle></h1>
      <Button variant="outline" size="icon" className="size-8" aria-label="Muat ulang Delivery" disabled={!view && !error} onClick={() => reload()}><RefreshCw /></Button>
      {permissions.write && <Button size="sm" disabled={!view?.available.length} onClick={() => setTask({ type: 'create' })}><Plus />Buat Surat Jalan</Button>}
      <ActivityLogButton />
    </div>
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : !view || !snapshot ? <p role="status">Memuat…</p> :
      <Tabs className="flex min-h-0 flex-1 flex-col" value={tab} onValueChange={next => setTab(next === 'tracking' ? 'tracking' : 'sj')}>
        <div className="shrink-0 overflow-x-auto">
          <TabsList aria-label="Delivery" className="h-8 p-0.5">
            <TabsTrigger value="sj" className="h-7 px-2.5 text-xs">Surat Jalan</TabsTrigger>
            <TabsTrigger value="tracking" className="h-7 px-2.5 text-xs">Tracking PO</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="sj" className="mt-2 flex min-h-0 flex-1 flex-col">
          <Grid rows={view.shipments} headers={['Surat Jalan', 'Status', 'Tanggal SJ', 'Client', 'Kode Produksi Konveksi', 'Qty', 'Pemesanan', 'Kurir / Pengambil', 'Resi', 'Tanggal Kirim', 'Tagihan Logistik', 'Ongkir', 'Penerima', 'Tanggal Terima', ...(permissions.write ? ['Aksi'] : [])]} unit="surat jalan" cells={s => {
            const badge = shipmentBadge(s);
            const cells: ReactNode[] = [
              <Button key="detail" variant="link" className="h-auto p-0 text-xs" onClick={() => setTask({ type: 'detail', shipment: s })}>{s.number}</Button>,
              <Badge key="status" variant="secondary" className={badge.className}>{badge.label}</Badge>,
              formatDisplayDate(s.date), s.client, [...new Set(s.lines.map(l => l.code))].join(', '), total(s),
              s.bookedBy === 'KONVEKSI' ? 'Konveksi' : s.bookedBy === 'CLIENT' ? 'Client' : '—', s.carrier, s.tracking,
              s.dispatchedDate ? formatDisplayDate(s.dispatchedDate) : '—',
              s.partialView || s.bookedBy !== 'KONVEKSI' || !s.dispatchedDate ? '—' :
                s.logistics || permissions.write ? <Button key="bill" variant="link" className="h-auto p-0 text-xs" onClick={() => setBill(s)}>{s.logistics?.number ?? 'Tambah invoice'}</Button> : 'Belum ada',
              !s.partialView && s.logistics ? `Rp ${s.logistics.amount.toLocaleString('id-ID')}` : '—',
              s.receiver, s.receivedDate ? formatDisplayDate(s.receivedDate) : '—',
            ];
            if (permissions.write) cells.push(s.dispatchedDate && shipmentReceipt(s).status !== 'full'
              ? <Button key="receive" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setTask({ type: 'receivePartial', shipment: s })}>Terima</Button>
              : '—');
            return cells;
          }} />
        </TabsContent>
        <TabsContent value="tracking" className="mt-2 flex min-h-0 flex-1 flex-col">
          <TrackingPanel data={snapshot} orderId={orderId} />
        </TabsContent>
      </Tabs>}
    {bill && <LogisticsBill shipment={bill} write={permissions.write} dismiss={() => setBill(null)} saved={reload} />}
    {permissions.close && view?.orders.filter(o => o.canClose).map(o =>
      <div key={o.orderId} className="flex items-center justify-end gap-2 text-xs">
        <span>{o.code}</span><Button size="sm" variant="outline" onClick={() => setTask({ type: 'close', order: o })}>Tutup Order</Button>
      </div>)}
    {task && view && <DeliveryDialog task={task} available={view.available} write={permissions.write} dismiss={() => setTask(null)} saved={reload} />}
  </div>;
}
