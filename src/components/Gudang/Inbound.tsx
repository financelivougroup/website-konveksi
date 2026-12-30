import { useEffect, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ReceiveProof } from '@/components/Production/ReceiveProof';
import PublicReceiveForm from '@/pages/PublicReceiveForm';
import { fetchReceiptHistory, fetchReceiveQueue, fetchReceiveStage, formatReceiveDate, type ReceiptHistoryLine, type ReceiveFormData } from '@/services/receiveForm';
import { notify } from '@/lib/notify';
import { Modal, Queue, Row } from './Queue';

function Intake({ close }: { close: () => void }) {
  const [orders, setOrders] = useState<ReceiveFormData[]>();
  const [entry, setEntry] = useState<ReceiveFormData>();
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void fetchReceiveQueue().then(rows => {
      if (active) setOrders(rows.filter(row => !row.final));
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    void fetchReceiveStage(selected).then(row => {
      if (active) setEntry(row);
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [selected]);
  return <Modal title="Penerimaan material" close={close} busy={busy}>
    {!error && (!orders || (selected && !entry)) && <Loader2 className="animate-spin" />}
    {orders && (orders.length ? <Select value={selected} disabled={busy} onValueChange={id => {
      setEntry(undefined); setError(''); select(id);
    }}>
      <SelectTrigger aria-label="Produk · Client" className="w-full min-w-0"><SelectValue placeholder="Produk · Client" /></SelectTrigger>
      <SelectContent className="max-w-[90vw]">{orders.map(({ order }) => <SelectItem key={order.id} value={order.id}>
        {order.product} · {order.brand} · {order.productionCode}
      </SelectItem>)}</SelectContent>
    </Select> : <p>Tidak ada order menunggu material.</p>)}
    {error && <p role="alert">{error}</p>}
    {entry && <div className="gudang-intake"><PublicReceiveForm key={entry.order.id} entry={entry} onBusy={setBusy}
      onSaved={complete => { notify.success(complete ? 'Material berhasil diterima lengkap.' : 'Penerimaan tersimpan.'); close(); }} /></div>}
  </Modal>;
}

export function Inbound({ write }: { write: boolean }) {
  const [rows, setRows] = useState<ReceiptHistoryLine[]>();
  const [query, search] = useState('');
  const [detail, open] = useState<ReceiptHistoryLine>();
  const [editing, edit] = useState(false);
  const [error, setError] = useState('');
  const [revision, reload] = useState(0);
  useEffect(() => {
    let active = true;
    void fetchReceiptHistory().then(data => { if (active) setRows(data); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [revision]);
  const matches = rows?.filter(r => [r.receiptNo, r.material, r.product, r.brand, r.productionCode].join(' ').toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  function refresh() { setRows(undefined); setError(''); reload(n => n + 1); }
  return <Queue inbound query={query} search={search} count={matches.length} action={write &&
    <button className="primary" onClick={() => edit(true)}><Plus />Terima material</button>}>
    {error ? <p role="alert">{error} <button onClick={refresh}>Muat ulang</button></p> : !rows ? <Loader2 className="animate-spin" /> :
      matches.length ? matches.map((r, i) => <Row inbound key={`${r.orderId}:${r.receiptNo}:${i}`} name={r.material} client={r.brand}
        number={r.receiptNo || '—'} date={r.date} qty={`${r.qty} ${r.unit}`} detail={() => open(r)} />) : <p>Tidak ada data yang cocok.</p>}
    {editing && write && <Intake close={() => { edit(false); search(''); refresh(); }} />}
    {detail && <Modal title="Detail penerimaan" close={() => open(undefined)}>
      <div>{detail.receiptNo || '—'} · {formatReceiveDate(detail.date)}<h3 className="font-semibold">{detail.material} · {detail.qty} {detail.unit}</h3></div>
      <p>{detail.product} · {detail.brand}<br />{detail.productionCode}</p>
      <p>Diterima oleh: {detail.picName || '—'}</p>
      {detail.photoPath ? <div>Bukti foto <ReceiveProof path={detail.photoPath} /></div> : <p>Foto tidak tersedia.</p>}
    </Modal>}
  </Queue>;
}
