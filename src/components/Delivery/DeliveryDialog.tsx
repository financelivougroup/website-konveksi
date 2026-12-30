import { type ReactNode, useEffect, useRef, useState } from 'react';
import { parseISO } from 'date-fns';
import { Printer } from 'lucide-react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { AppSelect } from '@/components/AppSelect';
import { FileField } from '@/components/Upload/FileField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DataTable } from '@/components/Table/DataTable';
import { randomUuid } from '@/lib/utils';
import { closeDelivery, createDelivery, receiveDelivery, readDeliveryDetails, type DeliveryDetails, type DeliveryLine } from '@/services/delivery';
import { DispatchPanel } from './DispatchPanel';
import { imageTypes, shipmentLines, validImage, type Order, type ShipmentView } from './model';
import { ReceiptForm, ReceiptHistory } from './ReceiptForm';
import { DeliveryDocument, ShipmentDetail } from './ShipmentDetail';

// TanStack renders cell functions as components. Keep their identities stable while typing.
const createColumns = [
  { key: 'code', label: 'Kode Produksi Konveksi', width: '244px' },
  { key: 'product', label: 'Produk', width: '140px' },
  { key: 'variation', label: 'Variasi', width: '130px' },
  { key: 'available', label: 'Siap Kirim', width: '100px' },
  { key: 'quantity', label: 'Qty Kirim', width: '132px', render: (row: Record<string, unknown>) => row.quantity as ReactNode },
  { key: 'note', label: 'Keterangan', width: '174px', render: (row: Record<string, unknown>) => row.note as ReactNode },
];

const closeColumns = [
  { key: 'variation', label: 'Variasi', width: '160px' },
  { key: 'plan', label: 'Planning', width: '100px' },
  { key: 'delivered', label: 'Terkirim', width: '100px' },
  { key: 'difference', label: 'Selisih (Terkirim − Planning)', width: '220px' },
];

export type Task = { type: 'create' } | { type: 'detail'; shipment: ShipmentView } | { type: 'receivePartial'; shipment: ShipmentView } | { type: 'close'; order: Order };
interface Props {
  task: Task;
  available: DeliveryLine[];
  write: boolean;
  dismiss: () => void;
  saved: (message: string, number?: string) => void;
}

export function DeliveryDialog({ task, available, write, dismiss, saved }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const attempt = useRef<{ payload: string; id: string } | null>(null);
  const [receiving, setReceiving] = useState(false);
  const [person, setPerson] = useState('');
  const [date, setDate] = useState(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date()));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [signature, setSignature] = useState<File | null>(null);
  const [bookedBy, setBookedBy] = useState<'' | 'KONVEKSI' | 'CLIENT'>('');
  const clients = [...new Set(available.map(l => l.client))].sort();
  const [client, setClient] = useState(clients.length === 1 ? clients[0] : '');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const selected = shipmentLines(available, client, quantities);
  const shipment = task.type === 'detail' ? task.shipment : null;
  const partial = task.type === 'receivePartial' ? task.shipment : null;
  const shown = shipment ?? partial;
  const order = task.type === 'close' ? task.order : null;
  const canReceive = write && shipment && !shipment.partialView && !shipment.receipts?.length && !!shipment.dispatchedDate && !shipment.receivedDate && !shipment.receiver;
  const title = order ? `Tutup Order · ${order.code}` : partial ? `Terima Sebagian · ${partial.number}` : shipment ? `Surat Jalan · ${shipment.number}` : 'Buat Surat Jalan';
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());
  const earliest = shipment?.dispatchedDate ?? shipment?.date ?? '';
  const validDate = date && date <= today && (!shipment || date >= earliest);
  const address = available.find(l => l.client === client)?.address ?? '';
  const chosen = (selected ?? []).map(({woId,qty}) => ({woId,qty,note: notes[woId]?.trim() ?? ''}));
  const preview: ShipmentView | null = task.type === 'create' && chosen.length ? {
    id: '', number: '—', date: date || today, client, address, sender: 'Konveksi Livou', receiver: null, receivedDate: null,
    bookedBy: bookedBy || null, dispatchedDate: null, carrier: null, tracking: null, logistics: null, partialView: false,
    lines: chosen.map(item => ({...available.find(l => l.woId === item.woId)!, ...item})),
  } : null;
  const documentShipment = shown ?? preview;
  const documentClient = documentShipment?.client ?? '';
  const orderIds = JSON.stringify([...new Set(documentShipment?.lines.map(line => line.orderId))].sort());
  const [loaded, setLoaded] = useState<{ client: string; ids: string; details: DeliveryDetails } | null>(null);
  const details = loaded?.client === documentClient && loaded.ids === orderIds ? loaded.details : undefined;
  useEffect(() => {
    if (!documentClient || orderIds === '[]') return;
    let active = true;
    void readDeliveryDetails(documentClient, JSON.parse(orderIds)).then(details => {
      if (active) setLoaded({ client: documentClient, ids: orderIds, details });
    });
    return () => { active = false; };
  }, [documentClient, orderIds]);

  const ready = order ? order.canClose && (!order.needsReason || reason.trim()) :
    validDate && (shipment ? person.trim() && canReceive && receiving && validImage(photo) && validImage(signature) : write && !!bookedBy && selected && selected.length <= 500);

  async function submit() {
    if (!ready || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      if (order) {
        await closeDelivery({ orderId: order.orderId, reason: reason.trim() || null });
        saved(`Order ${order.code} ditutup.`);
      } else if (shipment && photo && signature) {
        await receiveDelivery({ id: shipment.id, receiver: person.trim(), date, photo, signature });
        saved(`${shipment.number} diterima.`);
      } else if (!shipment && selected && bookedBy) {
        const input = { date, address: address.trim(), bookedBy, lines: chosen };
        const payload = JSON.stringify(input);
        if (attempt.current?.payload !== payload) attempt.current = { payload, id: randomUuid() };
        const number = await createDelivery({ ...input, id: attempt.current.id });
        saved(`Surat jalan ${number} dibuat.`, number);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Transaksi gagal.');
      locked.current = false;
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !locked.current) dismiss(); }}>
    <DialogContent aria-describedby={undefined} showCloseButton={!busy} className="flex max-h-[92dvh] min-h-0 flex-col gap-3 overflow-hidden p-4 text-sm sm:max-w-5xl">
      <DialogHeader className="shrink-0 pr-6"><DialogTitle className="break-words">{title}</DialogTitle></DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <fieldset disabled={busy} className="min-w-0 space-y-3 p-1">
        {order && <>
          <p>{order.client} · {order.product}</p>
          <p>Planning: {order.plan} · Terkirim: {order.delivered} · Diterima: {order.received}</p>
          <DataTable variant="plain" fillTemplate
            surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"
            headerRowClassName="[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground"
            columns={closeColumns}
            data={order.lines.map(l => ({
              id: l.woId, variation: `${l.color} / ${l.size}`, plan: l.plan,
              delivered: l.delivered, difference: l.delivered - l.plan,
            }))}
          />
          <Label htmlFor="delivery-reason">Alasan selisih{order.needsReason ? ' *' : ' (opsional)'}</Label>
          <Input id="delivery-reason" maxLength={1000} value={reason} required={order.needsReason} onChange={e => setReason(e.target.value)} />
        </>}
        {/* Isian di atas dokumen: di bawah kertas A4 tidak ada yang tahu isian itu ada. */}
        {partial && <ReceiptForm shipment={partial} saved={saved} />}
        {shipment && !shipment.partialView && <DispatchPanel shipment={shipment} write={write} saved={saved} />}
        {(task.type === 'create' || receiving) && <div className="grid items-end gap-3 sm:grid-cols-2">
          {!shipment && <AppSelect id="delivery-client" label="Client" placeholder="Pilih Client" value={client} required disabled={busy}
            options={clients.map(value => ({ value, label: value }))} onValueChange={next => {
              if (next !== client) { setClient(next); setNotes({}); setQuantities({}); setQuery(''); }
            }} />}
          <div className="grid gap-2"><Label htmlFor="delivery-date">Tanggal {shipment ? 'Terima' : 'SJ'}</Label>
            <AppDatePicker id="delivery-date" value={date} onChange={setDate} required disabled={busy} maxDate={parseISO(today)} minDate={earliest ? parseISO(earliest) : undefined} /></div>
          {shipment && <div className="grid gap-2"><Label htmlFor="delivery-person">Nama Penerima</Label>
            <Input id="delivery-person" autoFocus maxLength={160} value={person} required onChange={e => setPerson(e.target.value)} /></div>}
          {!shipment && <div className="grid gap-2 sm:col-span-2">
            <AppSelect id="delivery-booked-by" label="Dipesan oleh" placeholder="Pilih pemesan pengiriman" value={bookedBy} required disabled={busy}
              options={[
                { value: 'KONVEKSI', label: 'Konveksi (invoice pengiriman)' },
                { value: 'CLIENT', label: 'Client (tanpa biaya)' },
              ]} onValueChange={next => setBookedBy(next === 'KONVEKSI' || next === 'CLIENT' ? next : '')} />
          </div>}
        </div>}
        {receiving && <div className="grid gap-3 sm:grid-cols-2">
          <Proof id="photo" label="Foto penerimaan" file={photo} change={setPhoto} />
          <Proof id="signature" label="Tanda tangan penerima" file={signature} change={setSignature} />
        </div>}
        {shown && <ReceiptHistory shipment={shown} />}
        {shown && <ShipmentDetail shipment={shown} details={details} />}
        {task.type === 'create' && client && <>
          <Input type="search" placeholder="Cari kode, produk, warna, size…" aria-label="Cari variasi" value={query} onChange={e => setQuery(e.target.value)} />
          <DataTable variant="plain" fillTemplate
            surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"
            headerRowClassName="[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground"
            columns={createColumns}
            data={available.filter(l => l.client === client &&
              [l.code, l.product, l.color, l.size].join(' ').toLowerCase().includes(query.trim().toLowerCase())).map(l => {
              const value = quantities[l.woId] ?? '';
              const label = `${l.code} ${l.color} ${l.size}`;
              return {
                id: l.woId, code: l.code, product: l.product, variation: `${l.color} / ${l.size}`, available: l.available,
                note: <Input aria-label={`Keterangan ${label}`} className="h-8 w-full" maxLength={300} value={notes[l.woId] ?? ''}
                  onChange={e => { const value = e.target.value; setNotes(prev => ({...prev, [l.woId]: value})); }} />,
                quantity: <Input aria-label={`Qty Kirim ${label}`} className="h-8 w-24" inputMode="numeric" value={value} placeholder="—"
                  aria-invalid={!!value && !shipmentLines([l], client, { [l.woId]: value })}
                  onChange={e => {
                    const next = e.target.value;
                    setQuantities(prev => ({ ...prev, [l.woId]: next }));
                  }} />,
              };
            })}
          />
        </>}
        {preview && <DeliveryDocument shipment={preview} details={details} />}
      </fieldset>
      </div>
      {task.type === 'create' && selected && <p className="shrink-0 text-xs font-medium">{selected.length} variasi · {selected.reduce((n, l) => n + l.qty, 0)} pcs</p>}
      {task.type === 'create' && !selected && Object.values(quantities).some(Boolean) && <p role="alert" className="shrink-0">Isi Qty Kirim dari 1 sampai jumlah siap kirim, atau kosongkan.</p>}
      {selected && selected.length > 500 && <p role="alert" className="shrink-0">Maksimal 500 variasi per surat jalan.</p>}
      {error && <p role="alert" className="shrink-0 text-destructive">{error}</p>}
      {!partial && <DialogFooter className="shrink-0">
        {shipment && !shipment.partialView && !receiving && <Button variant="outline" size="sm" disabled={!!documentClient && !details} onClick={() => window.print()}><Printer />Cetak / PDF</Button>}
        {canReceive && !receiving && <Button size="sm" onClick={() => setReceiving(true)}>Konfirmasi Penerimaan</Button>}
        {(!shipment || receiving) && <>
          <Button variant="outline" size="sm" disabled={busy} onClick={dismiss}>Batal</Button>
          <Button size="sm" disabled={busy || !ready} onClick={() => void submit()}>{busy ? 'Menyimpan…' : order ? 'Tutup Order' : shipment ? 'Simpan Penerimaan' : 'Simpan Surat Jalan'}</Button>
        </>}
      </DialogFooter>}
    </DialogContent>
  </Dialog>;
}

function Proof({ id, label, file, change }: { id: string; label: string; file: File | null; change: (file: File | null) => void }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!validImage(file) || !image.current) return;
    const url = URL.createObjectURL(file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <div className="grid min-w-0 content-start gap-2">
    <Label htmlFor={id}>{label}</Label>
    <FileField id={id} file={file} onChange={change} accept={imageTypes.join(',')} maxMb={3} required />
    {validImage(file) ? <img ref={image} className="h-auto max-h-44 max-w-full object-contain" alt={label} /> : file && <p role="alert">Gunakan JPG, PNG atau WebP maksimal 3 MB.</p>}
  </div>;
}