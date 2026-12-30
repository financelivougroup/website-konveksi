import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { AppDatePicker } from '@/components/AppDatePicker';
import { ListSkeleton } from '@/components/ListSkeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { randomUuid } from '@/lib/utils';
import { fetchReceiveForm, saveReceiveForm, uploadReceiveProof, type ReceiveFormData } from '@/services/receiveForm';

function ProofPicker({ material, file, change }: { material: string; file?: File; change: (file?: File) => void }) {
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!file || !preview.current) return;
    const url = URL.createObjectURL(file);
    preview.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <div className="flex flex-wrap items-center gap-2">
    {file && <img ref={preview} className="size-12 rounded border object-contain" alt={`Bukti ${material}`} />}
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="outline">{file ? 'Ganti foto' : 'Bukti foto'}</Button></DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => picker.current?.click()}>Upload foto</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => camera.current?.click()}>Ambil foto</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {[0, 1].map(i => <input hidden key={i} ref={i ? camera : picker} type="file" accept="image/jpeg,image/png,image/webp"
      capture={i ? 'environment' : undefined} aria-label={`${i ? 'Ambil' : 'Upload'} foto ${material}`}
      onChange={event => { const choice = event.target.files?.[0]; if (choice) change(choice); event.target.value = ''; }} />)}
    {file && <Button size="sm" variant="ghost" onClick={() => change()}>Hapus</Button>}
  </div>;
}

export default function PublicReceiveForm({ token, entry, onBack, onSaved, onBusy }: { onSaved?: (complete: boolean) => void; onBusy?: (busy: boolean) => void; token?: string; entry?: ReceiveFormData; onBack?: () => void }) {
  const [data, setData] = useState(entry);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [pic, setPic] = useState(entry?.picId ?? '');
  const [date, setDate] = useState(entry?.date ?? format(new Date(), 'yyyy-MM-dd'));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [completed, setCompleted] = useState(false);
  const pending = useRef(false);
  const uploads = useRef(new WeakMap<File, string>());
  const [actionKey, setActionKey] = useState(randomUuid);

  useEffect(() => {
    if (!token) return;
    let active = true;
    void fetchReceiveForm(token).then(result => {
      if (!active) return;
      setData(result);
      setPic(result.picId ?? '');
      if (result.date) setDate(result.date);
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [token, reload]);

  const employees = data?.employees ?? [];
  const rows = (data?.materials ?? []).map((row, i) => ({ ...row, amount: Number(qty[i] ?? ''), file: files[i] }));
  const complete = rows.length > 0 && rows.every(row => row.remaining !== null && row.amount >= row.remaining);
  const filled = rows.filter(row => row.amount > 0);
  const invalid = rows.some(row => !Number.isFinite(row.amount) || row.amount < 0 || row.amount > 1e9 || (!!row.file !== (row.amount > 0)));
  const canSave = !busy && !invalid && !!pic.trim() && !!date && filled.length > 0;

  async function submit() {
    if (!canSave || pending.current || !data) return;
    pending.current = true;
    setBusy(true);
    onBusy?.(true);
    setError('');
    try {
      const lines = [];
      for (const row of filled) {
        if (!row.file) throw new Error('Bukti foto wajib diisi.');
        const photoPath = uploads.current.get(row.file) ?? await uploadReceiveProof(data.order.id, row.file, token);
        uploads.current.set(row.file, photoPath);
        lines.push({ material: row.material, unit: row.unit, qty: row.amount, photoPath });
      }
      const result = await saveReceiveForm(token, { orderId: data.order.id, actionKey, revision: data.revision, lines, picId: pic.trim(), date, final: complete });
      setData({ ...data, revision: Number(result.revision), final: result.final, complete: result.complete, order: { ...data.order, stage: result.stage } });
      setCompleted(result.complete);
      setSaved(true);
      onSaved?.(result.complete);
    } catch (e) { setError(e instanceof Error ? e.message : 'Penerimaan belum tersimpan.'); }
    finally { pending.current = false; setBusy(false); onBusy?.(false); }
  }

  return <main className="mx-auto w-full max-w-2xl space-y-4 px-4 py-5 text-foreground">
    {onBack && <Button variant="outline" disabled={busy} onClick={onBack}>Kembali ke antrean</Button>}
    <header>
      <h1 className="text-lg font-semibold">{data?.order.product ?? 'Penerimaan Barang'}</h1>
      {data && <p className="break-words text-sm">{data.order.brand} · {data.order.productionCode}</p>}
    </header>
    {!data && !error && <ListSkeleton rows={4} rowClassName="h-16" />}
    {saved ? <div className="space-y-3">
      <p role="status">{completed ? 'MATERIAL BERHASIL DITERIMA LENGKAP' : 'Penerimaan tersimpan.'}</p>
      {!onBack && !completed && <Button onClick={() => {
        setSaved(false); setData(undefined); setFiles({}); setQty({}); setActionKey(randomUuid()); setReload(n => n + 1);
      }}>Catat pengiriman berikutnya</Button>}
    </div> : data && (data.order.stage !== 'RECEIVE' || data.final ? <p>Penerimaan ditutup.</p> : !rows.length ? <p>Tidak ada material client.</p> :
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <legend className="text-sm font-semibold">Material dari client</legend>
        <div className="overflow-x-auto rounded-lg border">
          <Table className="min-w-[720px] text-[12px] tabular-nums">
            <TableHeader><TableRow>
              <TableHead>Material</TableHead>
              <TableHead className="w-28 !text-right">Kebutuhan</TableHead>
              <TableHead className="w-28 !text-right">Qty Kirim</TableHead>
              <TableHead className="w-24">Satuan Kirim</TableHead>
              <TableHead className="w-32 !text-right">Qty diterima</TableHead>
              <TableHead className="w-40">Bukti</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.map((row, i) => <TableRow key={row.material}>
                <TableCell className="align-top">
                  <h2 className="break-words font-semibold">{row.material}</h2>
                  <p className="text-[11px] text-muted-foreground">Diterima {row.received} · Sisa {row.remaining === null ? 'belum diketahui' : row.remaining}</p>
                </TableCell>
                <TableCell className="align-top text-right">{row.required == null ? '—' : `${row.required} ${row.bomUnit}`}</TableCell>
                <TableCell className="align-top text-right">{row.shipped == null ? '—' : row.shipped}</TableCell>
                <TableCell className="align-top">{row.unit}</TableCell>
                <TableCell className="align-top text-right">
                  <Input id={`qty-${i}`} type="number" inputMode="decimal" min={0} max={1e9} step="any" aria-label={`Qty diterima ${row.material}`}
                    value={qty[i] ?? ''} onChange={event => { setQty({ ...qty, [i]: event.target.value }); }} className="ml-auto h-9 w-24 text-right" />
                  {row.amount > 0 && !row.file && <p className="text-[11px] text-destructive">Bukti foto wajib diisi.</p>}
                  {((row.file && !row.amount) || row.amount < 0 || row.amount > 1e9) && <p className="text-[11px] text-destructive">Periksa qty diterima.</p>}
                </TableCell>
                <TableCell className="align-top">
                  <ProofPicker material={row.material} file={row.file} change={file => setFiles({ ...files, [i]: file })} />
                </TableCell>
              </TableRow>)}
            </TableBody>
          </Table>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="pic">Diterima Oleh</Label>
            <Select value={pic} onValueChange={setPic}>
              <SelectTrigger id="pic" aria-label="Diterima Oleh"><SelectValue placeholder="Pilih penerima" /></SelectTrigger>
              <SelectContent>
                {employees.map(employee => <SelectItem key={employee.id} value={String(employee.id)}>{employee.name}</SelectItem>)}
              </SelectContent>
            </Select></div>
          <div className="space-y-1.5"><Label htmlFor="date">Tanggal</Label>
            <AppDatePicker id="date" value={date} onChange={setDate} /></div>
        </div>
        <Button className="h-11 w-full" disabled={!canSave} onClick={() => void submit()}>{busy ? 'Menyimpan…' : complete ? 'Konfirmasi lengkap' : 'Simpan penerimaan'}</Button>
      </fieldset>)}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </main>;
}