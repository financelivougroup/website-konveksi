import { useEffect, useState } from 'react';
import { Loader2, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DispatchPanel } from '@/components/Delivery/DispatchPanel';
import { ReceiptForm, ReceiptHistory } from '@/components/Delivery/ReceiptForm';
import { ShipmentDetail } from '@/components/Delivery/ShipmentDetail';
import { deliveryView, shipmentReceipt, total, type ShipmentView } from '@/components/Delivery/model';
import { matchesShipment, shipmentStatus, statuses } from '@/lib/gudang';
import { notify } from '@/lib/notify';
import { readDelivery } from '@/services/delivery';
import { Modal, Queue, Row } from './Queue';
import { ReceiptEvidence } from './ReceiptEvidence';

const actions = ['Proses penyerahan', 'Konfirmasi penerimaan'];
function product(s: ShipmentView) { return [...new Set(s.lines.map(l => l.product))].join(', '); }
async function read() { return deliveryView(await readDelivery()).shipments; }

function Slip({ shipment, edit, close, saved }: {
  shipment: ShipmentView; edit: boolean; close: () => void; saved: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [processing, setProcessing] = useState(false);
  const status = shipmentStatus(shipment);
  const action = edit && status !== 2;
  async function beforeSave() {
    const latest = (await read()).find(s => s.id === shipment.id);
    if (!latest || latest.dispatchedDate !== shipment.dispatchedDate || latest.bookedBy !== shipment.bookedBy ||
      shipmentStatus(latest) !== status || JSON.stringify(latest.lines) !== JSON.stringify(shipment.lines)) {
      throw new Error('Surat jalan berubah. Tutup lalu buka kembali.');
    }
  }
  return <Modal title={action ? actions[status] : 'Detail surat jalan'} close={close} busy={busy || processing} wide={!action}>
    <div className="rounded-xl border p-3 text-sm">
      <strong>{shipment.number}</strong><p>{product(shipment)} · {shipment.client} · {total(shipment)} pcs</p>
      <p>{statuses[status]} · Diterima {shipmentReceipt(shipment).received} pcs</p>
    </div>
    {!action && <>
      <Button variant="outline" onClick={() => window.print()}><Printer />Cetak SJ</Button>
      <ShipmentDetail shipment={shipment} />
    </>}
    <DispatchPanel warehouse shipment={shipment} write={action && status === 0} saved={saved} onBusy={setBusy} beforeSave={beforeSave} />
    {action && status === 1 && <ReceiptForm shipment={shipment} saved={saved} onBusy={setBusy} beforeSave={beforeSave}
      processing={processing} warehouse={(change, sign, disabled) => <ReceiptEvidence change={change} sign={sign} busy={disabled} processing={setProcessing} />} />}
    <ReceiptHistory shipment={shipment} />
  </Modal>;
}

export function Outbound({ write }: { write: boolean }) {
  const [query, search] = useState('');
  const [tab, select] = useState<number>(0);
  const [rows, setRows] = useState<ShipmentView[]>();
  const [target, setTarget] = useState<{ id: string; edit: boolean }>();
  const [error, setError] = useState('');
  const [refresh, reload] = useState<{ savedId?: string }>({});
  useEffect(() => {
    let active = true;
    void read().then(data => {
      if (!active) return;
      setRows(data);
      const current = data.find(s => s.id === refresh.savedId);
      if (current) select(shipmentStatus(current));
      if (target && !data.some(s => s.id === target.id)) setError('Surat jalan tidak tersedia.');
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [refresh, target]);
  function load(next?: typeof target, savedId?: string) {
    setRows(undefined); setError(''); setTarget(next); reload({ savedId });
  }
  const current = rows?.find(s => s.id === target?.id);
  const matches = rows?.filter(s => matchesShipment(s, query)) ?? [];
  const filtered = matches.filter(s => shipmentStatus(s) === tab);
  return <Queue query={query} search={search} count={filtered.length} filters={
    <div className="statuses">{statuses.map((name, i) => <button key={name} aria-pressed={tab === i} onClick={() => select(i)}>
      <span>{name}</span><b>{matches.filter(s => shipmentStatus(s) === i).length}</b>
    </button>)}</div>}>
    {error ? <p role="alert">{error} <button onClick={() => load()}>Muat ulang</button></p> : !rows ? <Loader2 className="animate-spin" /> :
      filtered.length ? filtered.map(s => <Row key={s.id} name={product(s)} client={s.client} qty={`${total(s)} pcs`} number={s.number} date={s.date}
        detail={() => load({ id: s.id, edit: false })} action={write && tab !== 2 ? { label: actions[tab], open: () => load({ id: s.id, edit: true }) } : undefined} />)
        : <p>Tidak ada data yang cocok.</p>}
    {current && <Slip shipment={current} edit={!!target?.edit && write} close={() => load()} saved={msg => {
      notify.success(msg); load(undefined, current.id);
    }} />}
  </Queue>;
}
