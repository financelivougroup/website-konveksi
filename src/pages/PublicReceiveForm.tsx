import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { AppDatePicker } from '@/components/AppDatePicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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

export default function PublicReceiveForm({ token, entry, onBack }: { token?: string; entry?: ReceiveFormData; onBack?: () => void }) {
  const [data, setData] = useState(entry);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [pic, setPic] = useState('');
  const [date, setDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [final, setFinal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const pending = useRef(false);
  const uploads = useRef(new WeakMap<File, string>());
  const [actionKey, setActionKey] = useState(randomUuid);

  useEffect(() => {
    if (!token) return;
    let active = true;
    void fetchReceiveForm(token).then(result => { if (active) setData(result); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [token, reload]);

  const rows = (data?.materials ?? []).map((row, i) => ({ ...row, amount: Number(qty[i] ?? ''), file: files[i] }));
  const filled = rows.filter(row => row.amount > 0);
  const complete = rows.length > 0 && rows.every(row => row.remaining !== null && row.amount >= row.remaining);
  const invalid = rows.some(row => !Number.isFinite(row.amount) || row.amount < 0 || row.amount > 1e9 || (!!row.file !== (row.amount > 0)));
  const canSave = !busy && !invalid && !!pic.trim() && !!date && (filled.length > 0 || (complete && final));

  async function submit() {
    if (!canSave || pending.current || !data) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const lines = [];
      for (const row of filled) {
        if (!row.file) throw new Error('Bukti foto wajib diisi.');
        const photoPath = uploads.current.get(row.file) ?? await uploadReceiveProof(data.order.id, row.file, token);
        uploads.current.set(row.file, photoPath);
        lines.push({ material: row.material, unit: row.unit, qty: row.amount, photoPath });
      }
      await saveReceiveForm(token, { orderId: data.order.id, actionKey, revision: data.revision, lines, picId: pic.trim(), date, final: complete && final });
      setSaved(true);
    } catch (e) { setError(e instanceof Error ? e.message : 'Penerimaan belum tersimpan.'); }
    finally { pending.current = false; setBusy(false); }
  }

  return <main className="mx-auto w-full max-w-md space-y-4 px-4 py-5 text-foreground">
    {onBack && <Button variant="outline" disabled={busy} onClick={onBack}>Kembali ke antrean</Button>}
    <header>
      <h1 className="text-lg font-semibold">{data?.order.product ?? 'Penerimaan Barang'}</h1>
      {data && <p className="break-words text-sm">{data.order.brand} · {data.order.productionCode}</p>}
    </header>
    {!data && !error && <p role="status">Memuat material client…</p>}
    {saved ? <div className="space-y-3">
      <p role="status">{final && complete ? 'Penerimaan lengkap. Menunggu persetujuan owner.' : 'Penerimaan tersimpan.'}</p>
      {!onBack && !final && <Button onClick={() => {
        setSaved(false); setData(undefined); setFiles({}); setQty({}); setActionKey(randomUuid()); setReload(n => n + 1);
      }}>Catat pengiriman berikutnya</Button>}
    </div> : data && (data.order.stage !== 'RECEIVE' || data.final ? <p>Penerimaan ditutup.</p> : !rows.length ? <p>Tidak ada material client.</p> :
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <legend className="text-sm font-semibold">Material dari client</legend>
        {rows.map((row, i) => <section key={row.material} className="space-y-2 rounded-lg border p-3 text-sm tabular-nums">
          <h2 className="break-words font-semibold">{row.material}</h2>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <span>Kebutuhan: {row.required ?? '—'} {row.bomUnit}</span>
            <span>Qty kirim: {row.shipped === null ? '—' : `${row.shipped} ${row.unit}`}</span>
            <span>Diterima: {row.received} {row.unit}</span>
            <strong>Sisa: {row.remaining === null ? 'Belum diketahui' : `${row.remaining} ${row.unit}`}</strong>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor={`qty-${i}`}>Qty diterima</Label>
            <Input id={`qty-${i}`} type="number" inputMode="decimal" min={0} max={1e9} step="any" aria-label={`Qty diterima ${row.material}`}
              value={qty[i] ?? ''} onChange={event => { setFinal(false); setQty({ ...qty, [i]: event.target.value }); }} className="h-10 w-28 text-right" />
            <span>{row.unit}</span>
          </div>
          <ProofPicker material={row.material} file={row.file} change={file => setFiles({ ...files, [i]: file })} />
          {row.amount > 0 && !row.file && <p className="text-xs text-destructive">Bukti foto wajib diisi.</p>}
          {((row.file && !row.amount) || row.amount < 0 || row.amount > 1e9) && <p className="text-xs text-destructive">Periksa qty diterima.</p>}
        </section>)}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label htmlFor="pic">Diterima Oleh</Label>
            <Input id="pic" maxLength={200} value={pic} onChange={event => setPic(event.target.value)} placeholder="Nama penerima" /></div>
          <div className="space-y-1.5"><Label htmlFor="date">Tanggal</Label>
            <AppDatePicker id="date" value={date} onChange={setDate} /></div>
        </div>
        <Label><input type="checkbox" disabled={!complete} checked={complete && final} onChange={e => setFinal(e.target.checked)} />Semua material client sudah lengkap</Label>
        <Button className="h-11 w-full" disabled={!canSave} onClick={() => void submit()}>{busy ? 'Menyimpan…' : final && complete ? 'Konfirmasi lengkap' : 'Simpan penerimaan'}</Button>
      </fieldset>)}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </main>;
}
