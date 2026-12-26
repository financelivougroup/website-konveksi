import { useEffect, useRef, useState } from 'react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BOM_TABLE, BOM_TABLE_CARD, BOM_TABLE_CONTENT } from '@/lib/tableStyles';
import { useProductPhotoUrl } from '@/hooks/useProductPhotoUrl';
import { uploadProductPhoto } from '@/services/productPhotos';
import * as service from '@/services/productionOrders';
import type { ProductionMaterialReceipt } from '@/services/productionOrders';
import { draftRows, receiptLines, type DraftRow } from '@/lib/materialReceiptDraft';
import { notify } from '@/lib/notify';
import { ReceiveProof } from './ReceiveProof';
import { fetchReceiveProgress, watchReceipts, formatReceiveDate, type ReceiveFormData } from '@/services/receiveForm';

interface Props {
  orderId: string;
  /** The panel is writable only while the order sits in Receive. */
  stage: string;
  /** Sum of planned quantities; null when plans are still incomplete. */
  totalPlannedQty: number | null;
  /** Karyawan/penerima yang bisa dipilih sebagai PIC penerimaan. */
  people?: ReadonlyArray<{ id: string; name: string }>;
  onSaved?: (receipt: ProductionMaterialReceipt) => void;
}

const BOM_TABLE_EMBEDDED_WRAPPER = BOM_TABLE_CARD;

const materialKey = (material: string) => material.trim().toLowerCase();

export function ReceivePanel({ orderId, stage, totalPlannedQty, people = [], onSaved }: Props) {
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [picId, setPicId] = useState<string | null>(null);
  const [receivedDate, setReceivedDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});
  const readOnly = stage !== 'RECEIVE';

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void Promise.all([service.fetchMaterialSourcing(orderId), service.fetchMaterialReceipt(orderId)])
      .then(([sourcing, receipt]) => {
        if (!active) return;
        if (sourcing.error || !sourcing.data) {
          setError(sourcing.error?.message ?? 'Sumber material belum tersedia.');
          setRows([]);
          return;
        }
        if (receipt.error) setError(receipt.error.message);
        setRows(draftRows(sourcing.data.rows, receipt.data));
        setPhotoPath(receipt.data?.photoPath ?? null);
        setPhotos(photosFromReceipt(receipt.data));
        setPicId(receipt.data?.picId ?? null);
        setReceivedDate(receipt.data?.date ?? null);
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [orderId, totalPlannedQty]);

  /** Foto level receipt lama tetap dipakai sebagai fallback baris tanpa foto. */
  const savedPhotoUrl = useProductPhotoUrl(photoPath);

  async function save() {
    if (readOnly || inFlight.current) return;
    const parsed = receiptLines(rows);
    if (parsed.error) { setError(parsed.error); return; }
    // `receiptLines` hanya memvalidasi material/qty/satuan; path foto milik
    // baris ditempel di sini supaya payload membawa bukti per material.
    parsed.lines = parsed.lines.map((line) => {
      const path = photos[materialKey(line.material)];
      return path ? { ...line, photoPath: path } : line;
    });
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await service.saveMaterialReceipt({ orderId, lines: parsed.lines, photoPath, picId, date: receivedDate });
      if (result.error || !result.data) {
        setError(result.error?.message ?? 'Penerimaan material tidak dikembalikan server');
        return;
      }
      setPhotoPath(result.data.photoPath);
      setPhotos(photosFromReceipt(result.data));
      setPicId(result.data.picId);
      setReceivedDate(result.data.date);
      notify.success('Penerimaan material tersimpan.');
      onSaved?.(result.data);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Penerimaan material gagal disimpan');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function uploadRowPhoto(row: DraftRow, file: File) {
    if (readOnly || busy) return;
    setUploadingKey(row.key);
    setError(null);
    try {
      const upload = await uploadProductPhoto({ orderId, file });
      if (upload.error) throw upload.error;
      setPhotos(current => ({ ...current, [materialKey(row.material)]: upload.filePath }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Upload bukti penerimaan gagal');
    } finally {
      setUploadingKey(null);
    }
  }

  function removeRowPhoto(row: DraftRow) {
    setPhotos(current => {
      const next = { ...current };
      delete next[materialKey(row.material)];
      return next;
    });
  }

  if (loading) return <ListSkeleton rows={4} />;

  return <section aria-label="Penerimaan material" className="space-y-3">
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

    <Card className={BOM_TABLE_CARD}><CardContent className={BOM_TABLE_CONTENT}>
      <Table className={BOM_TABLE}>
        <TableHeader><TableRow>
          <TableHead>Material</TableHead>
          <TableHead className="w-28 !text-right">Qty diterima</TableHead>
          <TableHead className="w-20">Satuan</TableHead>
          <TableHead className="w-32">Bukti</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {rows.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-[12px] text-slate-500">
            Belum ada material client pada order ini.
          </TableCell></TableRow>}
          {rows.map((row, index) => {
            const rowPhoto = photos[materialKey(row.material)] ?? null;
            const fallbackUrl = !rowPhoto ? savedPhotoUrl : null;
            return <TableRow key={row.key}>
              <TableCell>{row.material || '—'}</TableCell>
              <TableCell className="text-right">
                {readOnly
                  ? (row.qty || '—')
                  : <Input aria-label={`Qty diterima material ${index + 1}`} type="number" min={0} step="any" value={row.qty} disabled={busy}
                      placeholder="0" className="ml-auto h-8 w-24 text-right text-[13px] tabular-nums"
                      onChange={event => setRows(current => current.map(item => item.key === row.key ? { ...item, qty: event.target.value } : item))} />}
              </TableCell>
              <TableCell><span className="text-[12px] text-slate-600">{row.unit || '—'}</span></TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  {rowPhoto
                    ? <RowThumb path={rowPhoto} alt={`Bukti material ${row.material || index + 1}`} />
                    : fallbackUrl
                      ? <img src={fallbackUrl} alt="Bukti penerimaan material client" className="h-9 w-9 rounded border object-cover" loading="lazy" />
                      : <span className="text-[11px] text-muted-foreground">Belum ada</span>}
                  {!readOnly && <>
                    <input
                      ref={element => { fileInputs.current[row.key] = element; }}
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      aria-label={`Pilih foto material ${index + 1}`}
                      disabled={busy}
                      onChange={event => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) void uploadRowPhoto(row, file);
                      }}
                    />
                    <Button type="button" variant="outline" size="icon" className="h-7 w-7"
                      aria-label={rowPhoto ? `Ganti foto material ${index + 1}` : `Unggah foto material ${index + 1}`}
                      disabled={busy}
                      onClick={() => fileInputs.current[row.key]?.click()}>
                      {uploadingKey === row.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
                    </Button>
                    {rowPhoto && <Button type="button" variant="ghost" size="icon"
                      className="h-7 w-7 text-red-600 hover:bg-red-50 hover:text-red-700"
                      aria-label={`Hapus foto material ${index + 1}`}
                      disabled={busy}
                      onClick={() => removeRowPhoto(row)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>}
                  </>}
                </div>
              </TableCell>
            </TableRow>;
          })}
        </TableBody>
      </Table>
    </CardContent></Card>

    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="material-receipt-pic">PIC Penerima</Label>
        {readOnly
          ? <div className="flex h-10 w-full items-center rounded-md border bg-background px-3 text-sm">{people.find(person => person.id === picId)?.name ?? (picId || '—')}</div>
          : <Select value={picId ?? ''} onValueChange={value => setPicId(value || null)} disabled={busy}>
              <SelectTrigger id="material-receipt-pic" aria-label="PIC Penerima">
                <SelectValue placeholder="Pilih penerima" />
              </SelectTrigger>
              <SelectContent>
                {people.map(person => <SelectItem key={person.id} value={String(person.id)}>{person.name}</SelectItem>)}
                {picId && !people.some(person => String(person.id) === picId) && <SelectItem value={String(picId)}>{picId} (tersimpan)</SelectItem>}
              </SelectContent>
            </Select>}
      </div>
      <div className="space-y-2">
        <Label htmlFor="material-receipt-date">Tanggal Diterima</Label>
        {readOnly
          ? <div className="flex h-10 w-full items-center rounded-md border bg-background px-3 text-sm">{receivedDate ?? '—'}</div>
          : <AppDatePicker id="material-receipt-date" aria-label="Tanggal Diterima" value={receivedDate ?? ''} disabled={busy}
              onChange={value => setReceivedDate(value || null)} />}
      </div>
    </div>

    {!readOnly && <div className="flex flex-wrap items-center gap-2">
      <p className="text-[11px] text-muted-foreground">Foto bukti diunggah per baris material.</p>
      <Button type="button" size="sm" className="h-8 text-[12px]" disabled={busy} onClick={() => void save()}>
        {busy ? 'Menyimpan…' : 'Simpan penerimaan'}
      </Button>
    </div>}
  </section>;
}

function photosFromReceipt(receipt: ProductionMaterialReceipt | null): Record<string, string> {
  const photos: Record<string, string> = {};
  for (const line of receipt?.lines ?? []) {
    if (line.photoPath) photos[materialKey(line.material)] = line.photoPath;
  }
  return photos;
}

/** Thumbnail di dalam sel tabel; bukan komponen UI baru, hanya render foto. */
function RowThumb({ path, alt }: { path: string; alt: string }) {
  const url = useProductPhotoUrl(path);
  if (!url) return <span className="text-[11px] text-muted-foreground">Tanpa URL</span>;
  return <img src={url} alt={alt} className="h-9 w-9 rounded border object-cover" loading="lazy" />;
}

/**
 * Ringkasan baca-saja untuk step Receive di kartu order.
 *
 * Pencatatan dilakukan tim gudang di halaman "Receive Barang"; step ini hanya
 * menampilkan bukti yang sudah tersimpan supaya stepper tidak menduplikasi
 * form penerimaan.
 */
export function ReceiveSummary({ orderId, clientName, onOpen, onReconcile }: {
  orderId: string;
  clientName?: string | null;
  onOpen?: (orderId: string) => void;
  onReconcile?: () => Promise<void>;
}) {
  const [state, setState] = useState<{
    orderId: string | null;
    data: ReceiveFormData | null;
    error: string | null;
  }>({ orderId: null, data: null, error: null });

  useEffect(() => {
    let active = true;
    let pending = false;
    let queued = false;
    const refresh = async () => {
      if (!active) return;
      if (pending) { queued = true; return; }
      pending = true;
      try {
        const data = await fetchReceiveProgress(orderId);
        if (!active) return;
        setState({ orderId, data, error: null });
        // A saved line can still be short. Only the lifecycle map moves the card.
        if (data.complete || data.order.stage === 'PREPARE') await onReconcile?.();
      } catch (failure) {
        if (active) setState(previous => previous.orderId === orderId && previous.data ? previous : {
          orderId, data: null, error: failure instanceof Error ? failure.message : 'Material client tidak dapat dimuat.',
        });
      } finally {
        pending = false;
        if (active && queued && !document.hidden) { queued = false; void refresh(); }
      }
    };
    const stop = onReconcile ? watchReceipts(id => id === orderId, refresh, 10000) : undefined;
    void refresh();
    return () => { active = false; stop?.(); };
  }, [orderId, onReconcile]);

  if (state.orderId !== orderId) {
    return <ListSkeleton rows={4} />;
  }
  if (state.error) return <Alert variant="destructive"><AlertDescription>{state.error}</AlertDescription></Alert>;

  const progress = state.data;
  // Kebutuhan, Qty Kirim dan Satuan Kirim berasal dari manifest client yang sama dengan RPC penerimaan.
  const clientRows = progress?.materials ?? [];
  const receivedCount = clientRows.filter(row => row.received > 0).length;

  if (clientRows.length === 0) {
    return <section aria-label="Material client" className="space-y-3">
      <p className="text-sm text-muted-foreground">Tidak ada material yang disediakan client untuk order ini. Material yang dibeli konveksi tidak dicatat di Receive.</p>
    </section>;
  }

  return <section aria-label={`Material client${clientName ? ` · ${clientName}` : ''}`} className="space-y-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <p className="text-[12px] text-muted-foreground">
        Client: <span className="font-medium text-foreground">{clientName || '—'}</span> · {receivedCount}/{clientRows.length} material diterima
      </p>
      {onOpen && <Button type="button" size="sm" variant="outline" className="h-8 text-[12px]" onClick={() => onOpen(orderId)}>
        Buka Receive Barang
      </Button>}
    </div>
    <div className={BOM_TABLE_EMBEDDED_WRAPPER}>
      <Table className={BOM_TABLE}>
        <TableHeader><TableRow>
          <TableHead>Material</TableHead>
          <TableHead className="w-24 !text-right">Kebutuhan</TableHead>
          <TableHead className="w-24 !text-right">Qty Kirim</TableHead>
          <TableHead className="w-20">Satuan Kirim</TableHead>
          <TableHead className="w-40">Penerimaan</TableHead>
          <TableHead className="w-24 !text-right">Aksi</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {clientRows.map(row => {
            const received = row.received > 0 ? row : null;
            return <TableRow key={`${row.material}-${row.unit}`}>
              <TableCell className="font-medium">
                {row.material}
                {row.photoPath && <ReceiveProof path={row.photoPath} />}
              </TableCell>
              <TableCell className="text-right tabular-nums">{row.required == null ? '—' : `${row.required.toLocaleString('id-ID', { maximumFractionDigits: 15 })} ${row.bomUnit}`}</TableCell>
              <TableCell className="text-right tabular-nums">{row.shipped == null ? '—' : row.shipped.toLocaleString('id-ID', { maximumFractionDigits: 15 })}</TableCell>
              <TableCell>{row.unit}</TableCell>
              <TableCell className="text-[12px]">
                {received
                  ? <span className="text-foreground">{row.received.toLocaleString('id-ID')} / {row.target?.toLocaleString('id-ID') ?? '—'} {row.unit} · Tersimpan</span>
                  : <span className="text-muted-foreground">Belum dicatat gudang</span>}
              </TableCell>
              <TableCell className="text-right">
                {onOpen && <Button type="button" size="sm" variant={received ? 'ghost' : 'outline'} className="h-7 px-2 text-[12px]" onClick={() => onOpen(orderId)}>
                  {received ? 'Lihat' : 'Terima'}
                </Button>}
              </TableCell>
            </TableRow>;
          })}
        </TableBody>
      </Table>
    </div>
    {progress?.picId && <p className="text-[12px] text-muted-foreground">PIC penerima: <span className="font-medium text-foreground">{progress.picName || progress.picId}</span>{progress.date ? ` · ${formatReceiveDate(progress.date)}` : ''}</p>}
  </section>;
}