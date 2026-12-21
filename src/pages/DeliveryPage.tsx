import { useEffect, useMemo, useState } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { ProductionListGrid as Grid } from '@/components/Table/ProductionListGrid';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { DeliveryDialog, type Task } from '@/components/Delivery/DeliveryDialog';
import { deliveryView, rights, total } from '@/components/Delivery/model';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { formatDisplayDate } from '@/lib/typedDate';
import { LogisticsBill } from '@/components/Delivery/LogisticsBill';
import { readDelivery, type Shipment, type DeliverySnapshot } from '@/services/delivery';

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
  const [task, setTask] = useState<Task | null>(null);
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
      <h1 className="mr-auto text-lg font-semibold">Outbound · Surat Jalan</h1>
      <Button variant="outline" size="icon" className="size-8" aria-label="Muat ulang Delivery" disabled={!view && !error} onClick={() => reload()}><RefreshCw /></Button>
      {permissions.write && <Button size="sm" disabled={!view?.available.length} onClick={() => setTask({ type: 'create' })}><Plus />Buat Surat Jalan</Button>}
      <ActivityLogButton />
    </div>
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : !view ? <p role="status">Memuat…</p> :
      <Grid rows={view.shipments} headers={['Surat Jalan', 'Status', 'Tanggal SJ', 'Client', 'Kode Produksi Konveksi', 'Qty', 'Pemesanan', 'Kurir / Pengambil', 'Resi', 'Tanggal Kirim', 'Tagihan Logistik', 'Ongkir', 'Penerima', 'Tanggal Terima']} unit="surat jalan" cells={s => [
        <Button key="detail" variant="link" className="h-auto p-0 text-xs" onClick={() => setTask({ type: 'detail', shipment: s })}>{s.number}</Button>,
        <Badge key="status" variant="secondary" className={s.dispatchedDate ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}>{s.dispatchedDate ? 'Terkirim' : 'Menunggu Pengiriman'}</Badge>,
        formatDisplayDate(s.date), s.client, [...new Set(s.lines.map(l => l.code))].join(', '), total(s),
        s.bookedBy === 'KONVEKSI' ? 'Konveksi' : s.bookedBy === 'CLIENT' ? 'Client' : '—', s.carrier, s.tracking,
        s.dispatchedDate ? formatDisplayDate(s.dispatchedDate) : '—',
        s.partialView || s.bookedBy !== 'KONVEKSI' || !s.dispatchedDate ? '—' :
          s.logistics || permissions.write ? <Button key="bill" variant="link" className="h-auto p-0 text-xs" onClick={() => setBill(s)}>{s.logistics?.number ?? 'Tambah invoice'}</Button> : 'Belum ada',
        !s.partialView && s.logistics ? `Rp ${s.logistics.amount.toLocaleString('id-ID')}` : '—',
        s.receiver, s.receivedDate ? formatDisplayDate(s.receivedDate) : '—',
      ]} />}
    {bill && <LogisticsBill shipment={bill} write={permissions.write} dismiss={() => setBill(null)} saved={reload} />}
    {permissions.close && view?.orders.filter(o => o.canClose).map(o =>
      <div key={o.orderId} className="flex items-center justify-end gap-2 text-xs">
        <span>{o.code}</span><Button size="sm" variant="outline" onClick={() => setTask({ type: 'close', order: o })}>Tutup Order</Button>
      </div>)}
    {task && view && <DeliveryDialog task={task} available={view.available} write={permissions.write} dismiss={() => setTask(null)} saved={reload} />}
  </div>;
}