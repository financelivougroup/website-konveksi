import { type ReactNode, useEffect, useRef, useState } from 'react';
import { parseISO } from 'date-fns';
import { AppDatePicker } from '@/components/AppDatePicker';
import { FileField } from '@/components/Upload/FileField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DataTable } from '@/components/Table/DataTable';
import { formatDisplayDate } from '@/lib/typedDate';
import { randomUuid } from '@/lib/utils';
import { receiptEvidence, receiveDeliveryPartial, type DeliveryReceipt } from '@/services/delivery';
import { imageTypes, validImage, type ShipmentView } from './model';
import { parseReceiptLines, receiptReceived, receiptRemaining } from './receipt';

const receiptColumns = [
  { key: 'variation', label: 'Variasi', width: '260px' },
  { key: 'sent', label: 'Dikirim', width: '90px' },
  { key: 'received', label: 'Diterima', width: '90px' },
  { key: 'remaining', label: 'Sisa', width: '90px' },
  { key: 'quantity', label: 'Qty Terima', width: '140px', render: (row: Record<string, unknown>) => row.quantity as ReactNode },
];

function todayJakarta() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

function ProofInput({ id, label, file, change }: { id: string; label: string; file: File | null; change: (file: File | null) => void }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!validImage(file) || !image.current) return;
    const url = URL.createObjectURL(file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <div className="grid min-w-0 content-start gap-2">
    <Label htmlFor={id}>{label}</Label>
    <FileField id={id} file={file} onChange={change} accept={imageTypes.join(',')} maxMb={3} />
    {validImage(file) ? <img ref={image} className="h-auto max-h-44 max-w-full object-contain" alt={label} /> : file && <p role="alert">Gunakan JPG, PNG atau WebP maksimal 3 MB.</p>}
  </div>;
}

export function ReceiptHistory({ shipment }: { shipment: ShipmentView }) {
  const [proof, setProof] = useState<{ key: string; source: string } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState('');
  const receipts = shipment.receipts ?? [];
  if (!receipts.length) return null;
  async function openProof(receipt: DeliveryReceipt, kind: 'photo' | 'signature') {
    const key = `${receipt.id}:${kind}`;
    if (loading) return;
    setLoading(key);
    setError('');
    try {
      setProof({ key, source: await receiptEvidence(receipt.id, kind) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bukti tidak tersedia.');
    } finally {
      setLoading('');
    }
  }
  const itemName = (woId: string) => {
    const line = shipment.lines.find(l => l.woId === woId);
    return line ? `${line.code} · ${line.product} (${line.color} / ${line.size})` : woId;
  };
  return <section className="grid gap-2 rounded-lg border p-3 text-xs" aria-label="Riwayat penerimaan">
    <h3 className="text-sm font-medium">Riwayat Penerimaan</h3>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {receipts.map(receipt => {
      const photoKey = `${receipt.id}:photo`;
      const signatureKey = `${receipt.id}:signature`;
      return <div key={receipt.id} className="grid gap-2 border-t pt-2 first:border-t-0 first:pt-0">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <span className="font-medium">{formatDisplayDate(receipt.date)}</span>
          <span>{receipt.receiver}</span>
        </div>
        <ul className="grid gap-1">
          {receipt.lines.map(line => <li key={line.woId}>{itemName(line.woId)}: {line.qty} pcs</li>)}
        </ul>
        {(receipt.hasPhoto || receipt.hasSignature) && <div className="flex flex-wrap gap-3">
          {receipt.hasPhoto && <Button type="button" variant="link" size="sm" className="h-auto w-fit p-0 text-xs" disabled={!!loading}
            onClick={() => void openProof(receipt, 'photo')}>{loading === photoKey ? 'Memuat…' : 'Foto penerimaan'}</Button>}
          {receipt.hasSignature && <Button type="button" variant="link" size="sm" className="h-auto w-fit p-0 text-xs" disabled={!!loading}
            onClick={() => void openProof(receipt, 'signature')}>{loading === signatureKey ? 'Memuat…' : 'Tanda tangan penerima'}</Button>}
        </div>}
        {proof && (proof.key === photoKey || proof.key === signatureKey) && <figure className="grid gap-1">
          <img className="h-auto max-h-44 max-w-full object-contain" src={proof.source}
            alt={`${proof.key === photoKey ? 'Foto penerimaan' : 'Tanda tangan penerima'} ${receipt.receiver}`} />
          <figcaption className="text-xs text-muted-foreground">{proof.key === photoKey ? 'Foto penerimaan' : 'Tanda tangan penerima'}</figcaption>
        </figure>}
      </div>;
    })}
  </section>;
}

export function ReceiptForm({ shipment, saved, warehouse, processing, onBusy, beforeSave }: {
  processing?: boolean;
  warehouse?: (setPhoto: (file: File | null) => void, setSignature: (file: File | null) => void, busy: boolean) => ReactNode;
  onBusy?: (value: boolean) => void;
  beforeSave?: () => Promise<void>;
  shipment: ShipmentView; saved: (message: string, number?: string) => void }) {
  const today = todayJakarta();
  const [date, setDate] = useState(today);
  const [receiver, setReceiver] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState<File | null>(null);
  const [signature, setSignature] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const attempt = useRef<{ payload: string; id: string } | null>(null);

  const earliest = shipment.dispatchedDate ?? shipment.date;
  const remainingTotal = shipment.lines.reduce((n, line) => n + receiptRemaining(shipment, line), 0);
  const lines = parseReceiptLines(shipment, quantities);
  const validDate = !!date && date <= today && date >= earliest;
  const photoOk = !photo || validImage(photo);
  const signatureOk = !signature || validImage(signature);
  const ready = !processing && !!shipment.dispatchedDate && remainingTotal > 0 && validDate && !!receiver.trim() && !!lines && photoOk && signatureOk && !busy;

  async function submit() {
    if (!ready || locked.current || !lines) return;
    locked.current = true;
    onBusy?.(true);
    setBusy(true);
    setError('');
    try {
      const trimmed = receiver.trim();
      const payload = JSON.stringify({
        id: shipment.id, date, receiver: trimmed, lines,
        photo: photo ? [photo.name, photo.size, photo.lastModified] : null,
        signature: signature ? [signature.name, signature.size, signature.lastModified] : null,
      });
      if (attempt.current?.payload !== payload) {
        if (beforeSave) await beforeSave();
        attempt.current = { payload, id: randomUuid() };
      }
      await receiveDeliveryPartial({ id: shipment.id, noteId: attempt.current.id, date, receiver: trimmed, lines, photo, signature });
      saved(warehouse ? `Penerimaan ${shipment.number} dicatat.` : `Penerimaan sebagian ${shipment.number} dicatat.`, shipment.number);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Penerimaan sebagian gagal.');
      locked.current = false;
      onBusy?.(false);
      setBusy(false);
    }
  }

  if (!shipment.dispatchedDate) return <p className="text-xs">Pengiriman fisik belum dikonfirmasi.</p>;
  if (remainingTotal === 0) return <p className="text-xs">Semua barang pada surat jalan ini sudah diterima.</p>;

  return <div className="grid min-w-0 gap-3 rounded-lg border p-3">
    <div>
      <p className="text-sm font-medium">{warehouse ? 'Penerimaan client' : 'Terima Sebagian'}</p>
      <p className="text-xs text-muted-foreground">Isi jumlah yang benar-benar diterima. Biarkan kosong untuk variasi yang belum diterima.</p>
    </div>
    {warehouse ? shipment.lines.map(line => {
      const value = quantities[line.woId] ?? '';
      const remaining = receiptRemaining(shipment, line);
      const invalid = !!value && !parseReceiptLines(shipment, { [line.woId]: value });
      return <label key={line.woId} className="grid gap-1 border-t pt-2 text-xs">
        <strong>{line.product} · {line.color} / {line.size}</strong>{line.code}
        <span>Dikirim {line.qty} · Diterima {receiptReceived(shipment, line)} · Sisa {remaining} pcs</span>
        <Input aria-label={`Qty Terima ${line.code} ${line.color} ${line.size}`} inputMode="numeric" value={value}
          placeholder="Qty terima" disabled={busy || !remaining} aria-invalid={invalid}
          onChange={e => setQuantities({ ...quantities, [line.woId]: e.target.value })} />
        {invalid && <span role="alert">Isi bilangan bulat dari 1 sampai {remaining}.</span>}
      </label>;
    }) : <DataTable variant="plain" fillTemplate
      surfaceClassName="rounded-lg border-0 bg-white dark:bg-card shadow-none"
      headerRowClassName="[&>th]:font-medium [&>th]:text-neutral-950 dark:[&>th]:text-foreground"
      columns={receiptColumns}
      data={shipment.lines.map(line => {
        const value = quantities[line.woId] ?? '';
        const label = `${line.code} ${line.color} ${line.size}`;
        const remaining = receiptRemaining(shipment, line);
        const invalid = !!value && parseReceiptLines(shipment, { [line.woId]: value }) === null;
        return {
          id: line.woId,
          variation: `${line.code} · ${line.product} / ${line.color} / ${line.size}`,
          sent: line.qty,
          received: receiptReceived(shipment, line),
          remaining,
          quantity: <Input aria-label={`Qty Terima ${label}`} className="h-8 w-24" inputMode="numeric" value={value}
            placeholder="—" disabled={busy || remaining === 0} aria-invalid={invalid}
            onChange={e => { const next = e.target.value; setQuantities(prev => ({ ...prev, [line.woId]: next })); }} />,
        };
      })}
    />}
    <div className="grid items-end gap-3 sm:grid-cols-2">
      <div className="grid gap-2"><Label htmlFor="receipt-date">Tanggal Terima</Label>
        <AppDatePicker id="receipt-date" value={date} onChange={setDate} required disabled={busy}
          maxDate={parseISO(today)} minDate={parseISO(earliest)} /></div>
      <div className="grid gap-2"><Label htmlFor="receipt-receiver">Nama Penerima</Label>
        <Input id="receipt-receiver" maxLength={160} value={receiver} required disabled={busy} onChange={e => setReceiver(e.target.value)} /></div>
    </div>
    {warehouse ? warehouse(setPhoto, setSignature, busy || !!processing) : <div className="grid gap-3 sm:grid-cols-2">
      <ProofInput id="receipt-photo" label="Foto penerimaan (opsional)" file={photo} change={setPhoto} />
      <ProofInput id="receipt-signature" label="Tanda tangan penerima (opsional)" file={signature} change={setSignature} />
    </div>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    <div className="flex justify-end">
      <Button type="button" size="sm" disabled={!ready} onClick={() => void submit()}>{busy ? 'Menyimpan…' : warehouse ? 'Simpan penerimaan' : 'Simpan Penerimaan Sebagian'}</Button>
    </div>
  </div>;
}