import { useRef, useState } from 'react';
import { parseISO } from 'date-fns';
import { AppDatePicker } from '@/components/AppDatePicker';
import { AppSelect } from '@/components/AppSelect';
import { RupiahInput } from '@/components/RupiahInput';
import { FileField } from '@/components/Upload/FileField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatDisplayDate } from '@/lib/typedDate';
import { formatCurrency } from '@/lib/utils';
import { compressPhoto } from '@/components/TailorDesign/photos';
import { deliveryEvidence, dispatchDelivery, handoverDelivery } from '@/services/delivery';
import { HandoverPhotoField } from './HandoverPhotoField';
import type { ShipmentView } from './model';

type BookedBy = 'KONVEKSI' | 'CLIENT';

const bookingOptions = [
  { value: 'KONVEKSI', label: 'Konveksi (invoice pengiriman)' },
  { value: 'CLIENT', label: 'Client (tanpa biaya)' },
];
const invoiceTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const invoiceErrorText = 'Gunakan PDF, JPG, PNG, atau WebP maksimal 3 MB.';

function validInvoice(file: File | null): file is File {
  return !!file && file.size > 0 && file.size <= 3 * 1024 * 1024 && invoiceTypes.includes(file.type);
}

function bookingLabel(value: BookedBy) {
  return value === 'KONVEKSI' ? 'Konveksi' : 'Client';
}

export function DispatchPanel({ shipment, write, saved, warehouse = false, onBusy, beforeSave }: {
  warehouse?: boolean;
  onBusy?: (busy: boolean) => void;
  beforeSave?: () => Promise<void>;
  shipment: ShipmentView;
  write: boolean;
  saved: (message: string, number?: string) => void;
}) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());
  const [booking, setBooking] = useState<BookedBy | ''>(shipment.bookedBy ?? '');
  const [date, setDate] = useState(today);
  const [carrier, setCarrier] = useState('');
  const [tracking, setTracking] = useState('');
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState('');
  const [invoice, setInvoice] = useState<File | null>(null);
  const [handover, setHandover] = useState<{ name: string; source: string } | null>(null);
  const [proof, setProof] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);

  const dispatched = !!shipment.dispatchedDate;
  const client = booking === 'CLIENT';
  const photo = handover?.source ?? '';
  const processing = !!handover && !photo;
  const validDate = !!date && date <= today;
  const wholeAmount = /^[1-9]\d{0,14}$/.test(amount.trim()) && Number.isSafeInteger(Number(amount)) ? Number(amount) : null;
  const wantsInvoice = !warehouse && booking === 'KONVEKSI' && (!!reference.trim() || !!amount.trim() || !!invoice);
  let invoiceError = '';
  if (wantsInvoice) {
    if (invoice && !validInvoice(invoice)) invoiceError = invoiceErrorText;
    else if (!reference.trim() || !amount.trim()) invoiceError = 'Lengkapi nomor referensi dan nominal invoice.';
    else if (wholeAmount === null) invoiceError = 'Nominal invoice harus bilangan bulat lebih dari 0.';
    else if (!invoice) invoiceError = 'Pilih file invoice.';
  }
  const ready = write && !!booking && validDate && !!carrier.trim() && !invoiceError && (!client || !!photo);

  async function pickPhoto(file: File | null) {
    setError('');
    setHandover(file ? { name: file.name, source: '' } : null);
    if (!file) return;
    try {
      const source = await compressPhoto(file);
      setHandover({ name: file.name, source });
    } catch (e) {
      setHandover(null);
      setError(e instanceof Error ? e.message : 'Foto tidak terbaca.');
    }
  }

  async function openProof() {
    if (busy || proof) return;
    setBusy(true);
    setError('');
    try {
      setProof(await deliveryEvidence(shipment.id, 'handover'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bukti tidak tersedia.');
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!ready || locked.current || !booking) return;
    locked.current = true;
    onBusy?.(true);
    setBusy(true);
    setError('');
    try {
      if (beforeSave) await beforeSave();
      if (booking === 'CLIENT') {
        await handoverDelivery({ id: shipment.id, date, carrier: carrier.trim(), photo });
        saved(`Penyerahan ${shipment.number} disimpan.`, shipment.number);
        return;
      }
      await dispatchDelivery({
        id: shipment.id,
        bookedBy: booking,
        date,
        carrier: carrier.trim(),
        tracking: tracking.trim(),
        ...(wantsInvoice && invoice && wholeAmount !== null
          ? { invoice: { reference: reference.trim(), amount: wholeAmount, file: invoice } }
          : {}),
      });
      saved(`Pengiriman ${shipment.number} dikonfirmasi.`, shipment.number);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Konfirmasi pengiriman gagal.');
      locked.current = false;
      onBusy?.(false);
      setBusy(false);
    }
  }

  if (dispatched) {
    return <div className="grid gap-1 rounded-lg border p-3 text-xs">
      <p><span className="text-muted-foreground">Dipesan oleh:</span> {shipment.bookedBy ? bookingLabel(shipment.bookedBy) : '—'}</p>
      <p><span className="text-muted-foreground">Tanggal kirim:</span> {formatDisplayDate(shipment.dispatchedDate!)}</p>
      {shipment.carrier && <p><span className="text-muted-foreground">Kurir / pengambil:</span> {shipment.carrier}</p>}
      {shipment.tracking && <p><span className="text-muted-foreground">Resi:</span> {shipment.tracking}</p>}
      {!warehouse && shipment.logistics && <p><span className="text-muted-foreground">Invoice pengiriman:</span> {shipment.logistics.number} · {formatCurrency(shipment.logistics.amount)}</p>}
      {shipment.hasHandover && <>
        <Button type="button" variant="link" size="sm" className="h-auto w-fit p-0 text-xs" disabled={busy}
          onClick={() => void openProof()}>{busy ? 'Memuat…' : 'Bukti penyerahan'}</Button>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        {proof && <img className="h-auto max-h-[70vh] max-w-full object-contain" src={proof} alt="Bukti penyerahan" />}
      </>}
    </div>;
  }

  if (!write) return <p className="text-xs">Pengiriman fisik belum dikonfirmasi.</p>;

  return <div className="grid gap-3 rounded-lg border p-3">
    <p className="text-xs font-medium">{client ? 'Penyerahan barang' : 'Konfirmasi pengiriman fisik'}</p>
    <div className={client ? 'grid items-start gap-3 sm:grid-cols-2' : 'grid items-end gap-3 sm:grid-cols-2'}>
      {shipment.bookedBy
        ? <div className="grid gap-2"><span className="text-xs text-muted-foreground">Dipesan oleh</span>
          <p className="flex h-9 items-center text-sm font-medium">{bookingLabel(shipment.bookedBy)}</p></div>
        : <AppSelect id="dispatch-booked-by" label="Dipesan oleh" placeholder="Pilih pemesan pengiriman" value={booking} required disabled={busy || processing}
          options={warehouse ? bookingOptions.map(({ value }) => ({ value, label: bookingLabel(value as BookedBy) })) : bookingOptions} onValueChange={next => {
            setBooking(next === 'KONVEKSI' || next === 'CLIENT' ? next : '');
            setHandover(null);
            setError('');
          }} />}
      <div className="grid gap-2"><Label htmlFor="dispatch-date">Tanggal Kirim</Label>
        <AppDatePicker id="dispatch-date" value={date} onChange={setDate} required disabled={busy} maxDate={parseISO(today)} /></div>
      <div className="grid gap-2"><Label htmlFor="dispatch-carrier">{client ? 'Kurir / Nama Pengambil' : 'Kurir / Ekspedisi atau Nama Pengambil'}</Label>
        <Input id="dispatch-carrier" maxLength={160} value={carrier} required disabled={busy} onChange={e => setCarrier(e.target.value)} /></div>
      {client ? <div className="grid min-w-0 gap-2">
        <Label htmlFor="dispatch-handover">Bukti Penyerahan Barang</Label>
        <HandoverPhotoField id="dispatch-handover" selected={!!photo} required disabled={busy || processing}
          onChange={file => void pickPhoto(file)} />
        {photo && <img className="h-auto max-h-44 max-w-full rounded-md object-contain" src={photo} alt="Pratinjau bukti penyerahan" />}
      </div> : <div className="grid gap-2"><Label htmlFor="dispatch-tracking">Resi (opsional)</Label>
        <Input id="dispatch-tracking" maxLength={160} value={tracking} disabled={busy} onChange={e => setTracking(e.target.value)} /></div>}
    </div>
    {!warehouse && booking === 'KONVEKSI' && <>
      <p className="text-xs text-muted-foreground">Invoice pengiriman dapat ditambahkan sekarang atau nanti.</p>
      <div className="grid items-end gap-3 sm:grid-cols-3">
        <div className="grid gap-2"><Label htmlFor="dispatch-invoice-reference">Referensi Invoice</Label>
          <Input id="dispatch-invoice-reference" maxLength={150} value={reference} disabled={busy} onChange={e => setReference(e.target.value)} /></div>
        <div className="grid gap-2"><Label htmlFor="dispatch-invoice-amount">Nominal (Rp)</Label>
          <RupiahInput id="dispatch-invoice-amount" value={amount} disabled={busy} onValueChange={setAmount} /></div>
        <div className="grid gap-2"><Label htmlFor="dispatch-invoice-file">File Invoice</Label>
          <FileField id="dispatch-invoice-file" file={invoice} onChange={setInvoice} accept={invoiceTypes.join(',')} maxMb={3} disabled={busy} /></div>
      </div>
      {invoiceError && <p role="alert" className="text-xs text-destructive">{invoiceError}</p>}
    </>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    <div className="flex justify-end">
      <Button type="button" size="sm" disabled={busy || !ready} onClick={() => void submit()}>{busy ? 'Menyimpan…' : client ? 'Simpan Penyerahan' : 'Konfirmasi Pengiriman'}</Button>
    </div>
  </div>;
}