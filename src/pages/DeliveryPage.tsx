import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { PageHeader } from '@/components/Layout/PageHeader';
import { Plus } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { LoadError } from '@/components/LoadError';
import { TableSkeleton } from '@/components/Table/TableSkeleton';
import { notify } from '@/lib/notify';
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

  function openDispatch(id: string) {
    // Kartu Kanban hanya menampilkan baris order aktif. Kirim seluruh surat jalan.
    const shipment = snapshot?.shipments.find(item => item.id === id);
    if (shipment) setTask({ type: 'detail', shipment: { ...shipment, partialView: false } });
  }

  function reload(message = '', number = '') {
    setOpenNumber(number);
    if (message) notify.success(message);
    setBill(null);
    setTask(null);
    setSnapshot(null);
    setError('');
    setRevision(v => v + 1);
  }
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3">
    {!orderId && <PageHeader title="Outbound · Delivery" />}
    {/* Surat jalan dibuat dari order-nya, di Production Order. */}
    {orderId && permissions.write && <Button size="sm" className="self-end" disabled={!view?.available.length} onClick={() => setTask({ type: 'create' })}><Plus />Buat Surat Jalan</Button>}
    {error ? <LoadError error={error} onRetry={() => reload()} /> : !view || !snapshot ? <TableSkeleton columns={7} /> :
      <Tabs className="flex min-h-0 flex-1 flex-col" value={tab} onValueChange={next => setTab(next === 'tracking' ? 'tracking' : 'sj')}>
        {!orderId && <div className="shrink-0 overflow-x-auto">
          <TabsList aria-label="Delivery">
            <TabsTrigger value="sj">Surat Jalan</TabsTrigger>
            <TabsTrigger value="tracking">Tracking PO</TabsTrigger>
          </TabsList>
        </div>}
        <TabsContent value="sj" className="mt-2 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
          <Grid rows={view.shipments} headers={['Surat Jalan', 'Status', 'Tanggal SJ', 'Client', 'Kode Produksi Konveksi', 'Qty', 'Pemesanan', 'Kurir / Pengambil', 'Resi', 'Tanggal Kirim', 'Tagihan Logistik', 'Ongkir', 'Penerima', 'Tanggal Terima', ...(permissions.write ? ['Aksi'] : [])]} unit="surat jalan" cells={s => {
            const badge = shipmentBadge(s);
            const cells: ReactNode[] = [
              <Button key="detail" variant="link" className="h-auto p-0 text-xs pointer-coarse:after:-inset-y-2.5" onClick={() => setTask({ type: 'detail', shipment: s })}>{s.number}</Button>,
              <Badge key="status" variant="secondary" className={badge.className}>{badge.label}</Badge>,
              formatDisplayDate(s.date), s.client, [...new Set(s.lines.map(l => l.code))].join(', '), total(s),
              s.bookedBy === 'KONVEKSI' ? 'Konveksi' : s.bookedBy === 'CLIENT' ? 'Client' : '—', s.carrier, s.tracking,
              s.dispatchedDate ? formatDisplayDate(s.dispatchedDate) : '—',
              s.partialView || s.bookedBy !== 'KONVEKSI' || !s.dispatchedDate ? '—' :
                s.logistics || permissions.write ? <Button key="bill" variant="link" className="h-auto p-0 text-xs pointer-coarse:after:-inset-y-2.5" onClick={() => setBill(s)}>{s.logistics?.number ?? 'Tambah invoice'}</Button> : 'Belum ada',
              !s.partialView && s.logistics ? `Rp ${s.logistics.amount.toLocaleString('id-ID')}` : '—',
              s.receiver, s.receivedDate ? formatDisplayDate(s.receivedDate) : '—',
            ];
            if (permissions.write) {
              if (!s.dispatchedDate) {
                cells.push(<Button key="dispatch" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => openDispatch(s.id)}>
                  {s.bookedBy === 'CLIENT' ? 'Serahkan' : 'Kirim'}
                </Button>);
              } else {
                cells.push(shipmentReceipt(s).status !== 'full'
                  ? <Button key="receive" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setTask({ type: 'receivePartial', shipment: s })}>Terima</Button>
                  : '—');
              }
            }
            return cells;
          }} />
        </TabsContent>
        {!orderId && <TabsContent value="tracking" className="mt-2 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden">
          <TrackingPanel data={snapshot} orderId={orderId} />
        </TabsContent>}
      </Tabs>}
    {bill && <LogisticsBill shipment={bill} write={permissions.write} dismiss={() => setBill(null)} saved={reload} />}
    {permissions.close && view?.orders.filter(o => o.canClose).map(o =>
      <div key={o.orderId} className="flex items-center justify-end gap-2 text-xs">
        <span>{o.code}</span><Button size="sm" variant="outline" onClick={() => setTask({ type: 'close', order: o })}>Tutup Order</Button>
      </div>)}
    {task && view && <DeliveryDialog task={task} available={view.available} write={permissions.write} dismiss={() => setTask(null)} saved={reload} />}
  </div>;
}
