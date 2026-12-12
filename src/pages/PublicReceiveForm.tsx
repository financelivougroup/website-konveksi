import { useEffect, useMemo, useState } from 'react';
import { AppDatePicker } from '@/components/AppDatePicker';
import { Camera, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fetchReceiveForm, saveReceiveForm, uploadReceiveProof, type ReceiveFormData } from '@/services/receiveForm';

/**
 * Form penerimaan barang publik: dibuka dari HP gudang lewat tautan bertoken,
 * tanpa login dan tanpa membuka dashboard. Data yang disimpan langsung masuk ke
 * `production_orders.material_receipt`, jadi halaman Receive Barang dan kartu
 * order menampilkan isi yang sama.
 */
export default function PublicReceiveForm({ token }: { token: string }) {
  const [data, setData] = useState<ReceiveFormData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [pic, setPic] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Record<string, { path: string; url: string }>>({});
  const [uploading, setUploading] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchReceiveForm(token).then(result => {
      if (!active) return;
      if (result.error || !result.data) {
        setError(result.error?.message ?? 'Form tidak ditemukan.');
        return;
      }
      setData(result.data);
      setPic(result.data.receipt.picId ?? '');
      if (result.data.receipt.date) setDate(result.data.receipt.date);
      setQty(Object.fromEntries(result.data.receipt.lines.map(line => [line.material, String(line.qty)])));
    });
    return () => { active = false; };
  }, [token]);

  const filled = useMemo(() => Object.values(qty).filter(value => Number(value) > 0).length, [qty]);

  async function uploadPhoto(material: string, file: File | null) {
    if (!file || !data) return;
    setUploading(material);
    setFormError(null);
    const result = await uploadReceiveProof(data.order.id, file);
    setUploading(null);
    if (result.error) {
      setFormError(`Foto ${material} gagal diunggah: ${result.error.message}`);
      return;
    }
    setPhotos(previous => ({ ...previous, [material]: { path: result.path, url: result.url } }));
  }

  async function submit() {
    if (!data) return;
    const lines = data.materials
      .map(material => ({ material: material.material, unit: material.unit, qty: Number(qty[material.material] ?? 0), photoPath: photos[material.material]?.path ?? null }))
      .filter(line => Number.isFinite(line.qty) && line.qty > 0);
    if (lines.length === 0) {
      setFormError('Isi qty minimal satu material.');
      return;
    }
    setBusy(true);
    setFormError(null);
    const result = await saveReceiveForm(token, { lines, picId: pic.trim() || null, date: date || null });
    setBusy(false);
    if (result.error) {
      setFormError(result.error.message);
      return;
    }
    setSaved(true);
  }

  return <div className="min-h-dvh bg-background px-4 py-6 text-foreground">
    <main className="mx-auto w-full max-w-md space-y-4">
      <header className="space-y-1">
        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Konveksi · Penerimaan Barang</p>
        <h1 className="text-lg font-semibold leading-tight">{data ? data.order.product : 'Memuat form…'}</h1>
        {data && <p className="text-[13px] text-muted-foreground">Client: {data.order.brand || '—'}</p>}
      </header>

      {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
        {error === 'NOT_FOUND' ? 'Tautan form tidak valid atau sudah dicabut.' : error}
      </div>}

      {!data && !error && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Memuat material client…
      </p>}

      {data && saved && <div className="space-y-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-5 text-[13px] text-emerald-900">
        <p className="text-base font-semibold">Penerimaan tersimpan</p>
        <p>{filled} material tercatat dan langsung masuk ke dashboard produksi. Form ini boleh ditutup.</p>
        <Button type="button" variant="outline" className="h-9" onClick={() => setSaved(false)}>Isi lagi</Button>
      </div>}

      {data && !saved && <>
        <section className="space-y-2">
          <h2 className="text-[13px] font-semibold">Material dari client</h2>
          {data.materials.length === 0 && <p className="text-[13px] text-muted-foreground">Order ini tidak punya material yang disediakan client.</p>}
          <div className="divide-y rounded-lg border">
            {data.materials.map(material => <div key={material.material} className="flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium">{material.material}</p>
                <p className="text-[11px] text-muted-foreground">{material.qtyPerPiece.toLocaleString('id-ID')} {material.unit}/pcs</p>
              </div>
              <label className="relative flex size-10 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md border border-dashed border-neutral-400 bg-background">
                {photos[material.material]
                  ? <img src={photos[material.material].url} alt={`Foto ${material.material}`} className="size-full object-cover" />
                  : uploading === material.material
                    ? <Loader2 className="h-4 w-4 animate-spin text-neutral-500" />
                    : <Camera className="h-4 w-4 text-neutral-500" />}
                <input type="file" accept="image/*" capture="environment" className="sr-only"
                  aria-label={`Foto ${material.material}`}
                  disabled={uploading === material.material}
                  onChange={event => { void uploadPhoto(material.material, event.target.files?.[0] ?? null); event.target.value = ''; }} />
              </label>
              <Input
                type="number" inputMode="decimal" min={0} step="0.01"
                aria-label={`Qty diterima ${material.material}`}
                value={qty[material.material] ?? ''}
                onChange={event => setQty(previous => ({ ...previous, [material.material]: event.target.value }))}
                className="h-10 w-24 text-right text-[13px]"
                placeholder="0"
              />
              <span className="w-8 text-[12px] text-muted-foreground">{material.unit}</span>
            </div>)}
          </div>
          <p className="text-[11px] text-muted-foreground">{filled}/{data.materials.length} material terisi.</p>
        </section>

        <section className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="pic" className="text-[12px]">Diterima oleh</Label>
            <Input id="pic" value={pic} onChange={event => setPic(event.target.value)} placeholder="Nama penerima" className="h-10 text-[13px]" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="date" className="text-[12px]">Tanggal</Label>
            <AppDatePicker id="date" value={date} onChange={setDate} className="[&>input]:h-10 [&>input]:text-[13px] [&>button]:h-10" />
          </div>
        </section>

        {formError && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">{formError}</div>}

        <Button type="button" className="h-11 w-full text-[14px]" disabled={busy || data.materials.length === 0} onClick={() => { void submit(); }}>
          {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Menyimpan…</> : 'Simpan penerimaan'}
        </Button>
      </>}
    </main>
  </div>;
}
