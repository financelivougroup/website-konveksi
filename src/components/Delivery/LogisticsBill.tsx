import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import { formatDisplayDate } from '@/lib/typedDate';
import { formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { attachLogistics, logisticsEvidence, type Shipment } from '@/services/delivery';

type LogisticsData = NonNullable<Shipment['logistics']>;

const fileTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const maxFileSize = 3 * 1024 * 1024;

function validAttachment(file: File | null): file is File {
  return !!file && file.size > 0 && file.size <= maxFileSize && fileTypes.includes(file.type);
}

function validAmount(value: string) {
  if (!/^[1-9]\d*$/.test(value)) return false;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount <= 999999999999999;
}

function extension(source: string) {
  if (source.startsWith('data:application/pdf')) return 'pdf';
  const match = /^data:image\/(jpeg|png|webp)/.exec(source);
  return match ? (match[1] === 'jpeg' ? 'jpg' : match[1]) : 'bin';
}

function rupiah(amount: number) {
  return formatCurrency(amount);
}

const BILL_STYLES = `
.lb-frame{width:100%;max-width:210mm;margin-inline:auto;container-type:inline-size}
.lb-paper{box-sizing:border-box;width:100%;min-height:calc(100cqw * 1.4142857);padding:5.2cqw 4.6cqw 4.8cqw;
  background:#fff;color:#000;border:1px solid #e4e4e7;box-shadow:0 1px 2px rgba(0,0,0,.08),0 12px 32px rgba(0,0,0,.10);
  font-family:Arial,Helvetica,"Liberation Sans",sans-serif;font-size:clamp(9.5px,1.85cqw,11pt);line-height:1.5;
  overflow-wrap:break-word;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.lb-paper *{box-sizing:border-box}
.lb-head{display:flex;justify-content:space-between;align-items:flex-start;gap:2em;padding-bottom:1.4em;border-bottom:.6mm solid #000}
.lb-title{margin:0;font-family:"Times New Roman",Times,"Liberation Serif",serif;font-size:1.9em;font-weight:700;line-height:1.05;letter-spacing:.01em}
.lb-kicker{margin:0 0 .35em;font-size:.82em;font-weight:700;letter-spacing:.14em;text-transform:uppercase}
.lb-number{min-width:12.5em;text-align:right}
.lb-label{font-size:.82em;font-weight:700;letter-spacing:.06em;text-transform:uppercase}
.lb-number .lb-value{margin-top:.25em;font-size:1.12em;font-weight:700;line-height:1.25;overflow-wrap:anywhere}
.lb-number .lb-date{margin-top:.35em;line-height:1.3}
.lb-parties{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,20em);gap:2em;margin-top:1.6em}
.lb-client{margin-top:.3em;font-size:1.08em;font-weight:700;line-height:1.35}
.lb-address{margin-top:.25em;white-space:pre-line;line-height:1.5;overflow-wrap:anywhere}
.lb-meta{margin:0;display:grid;gap:.45em}
.lb-meta > div{display:grid;grid-template-columns:7.8em minmax(0,1fr);gap:.6em;padding-bottom:.28em;border-bottom:.2mm solid #000}
.lb-meta dt{margin:0;line-height:1.35}
.lb-meta dd{margin:0;font-weight:700;line-height:1.35;overflow-wrap:anywhere}
.lb-detail{width:100%;margin-top:2em;border-collapse:collapse;table-layout:fixed;border:.2mm solid #000}
.lb-detail th,.lb-detail td{padding:.65em .75em;border:.2mm solid #000;line-height:1.4;text-align:left;vertical-align:top}
.lb-detail th{font-weight:700;background:#f4f4f5}
.lb-detail th:first-child{width:48%}
.lb-detail th:last-child,.lb-detail td:last-child{text-align:right;white-space:nowrap}
.lb-detail tfoot td{font-weight:700;border-top:.5mm solid #000}
.lb-note{margin:1.2em 0 0;font-size:.88em;line-height:1.5}
.lb-foot{display:flex;justify-content:space-between;gap:2em;margin-top:2.4em;padding-top:.9em;border-top:.2mm solid #000;font-size:.86em;line-height:1.45}
@container (max-width:520px){
  .lb-head{flex-direction:column;gap:1em}
  .lb-number{min-width:0;text-align:left}
  .lb-parties{grid-template-columns:minmax(0,1fr);gap:1.2em}
  .lb-meta > div{grid-template-columns:7.2em minmax(0,1fr)}
  .lb-foot{flex-direction:column;gap:.35em}
}
@media print{
  @page{size:A4 portrait;margin:12mm 10mm}
  html:has([data-logistics-print]),body:has([data-logistics-print]){height:auto !important;min-height:0 !important;margin:0 !important;padding:0 !important;overflow:visible !important;background:#fff !important}
  body:has(> [data-logistics-print]) > :not([data-logistics-print]){display:none !important}
  [data-logistics-print]{display:block !important;position:static !important;margin:0 !important;padding:0 !important;background:#fff !important;color:#000 !important}
  [data-logistics-print] .lb-frame{width:auto !important;max-width:none !important;margin:0 !important;container-type:normal !important}
  [data-logistics-print] .lb-paper{width:auto !important;min-height:0 !important;margin:0 !important;padding:0 !important;border:0 !important;box-shadow:none !important;font-size:11pt !important}
  [data-logistics-print] .lb-head,[data-logistics-print] .lb-parties,[data-logistics-print] .lb-detail tr{break-inside:avoid;page-break-inside:avoid}
  [data-logistics-print] .lb-detail thead{display:table-header-group}
}
`;

function LogisticsDocument({ shipment: s, bill }: { shipment: Shipment; bill: LogisticsData }) {
  const billDate = formatDisplayDate(bill.date) || bill.date;
  const dispatchDate = s.dispatchedDate ? formatDisplayDate(s.dispatchedDate) || s.dispatchedDate : '—';
  return <div className="lb-frame">
    <style>{BILL_STYLES}</style>
    <article className="lb-paper" aria-label={`Tagihan Logistik ${bill.number}`}>
      <header className="lb-head">
        <div>
          <p className="lb-kicker">Livou Konveksi</p>
          <h1 className="lb-title">TAGIHAN LOGISTIK</h1>
        </div>
        <div className="lb-number">
          <div className="lb-label">No. Tagihan</div>
          <div className="lb-value">{bill.number}</div>
          <div className="lb-date">{billDate}</div>
        </div>
      </header>

      <section className="lb-parties">
        <div>
          <div className="lb-label">Ditagihkan Kepada</div>
          <div className="lb-client">{s.client}</div>
          <div className="lb-address">{s.address}</div>
        </div>
        <dl className="lb-meta">
          <div><dt>Tanggal</dt><dd>{billDate}</dd></div>
          <div><dt>No. Surat Jalan</dt><dd>{s.number}</dd></div>
          <div><dt>Tanggal Kirim</dt><dd>{dispatchDate}</dd></div>
          <div><dt>Kurir</dt><dd>{s.carrier || '—'}</dd></div>
          <div><dt>No. Resi</dt><dd>{s.tracking || '—'}</dd></div>
          <div><dt>Referensi Kurir</dt><dd>{bill.reference}</dd></div>
        </dl>
      </section>

      <table className="lb-detail">
        <thead>
          <tr><th>Keterangan</th><th>Referensi</th><th>Nominal</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Jasa pengiriman{s.carrier ? ` · ${s.carrier}` : ''}</td>
            <td>{bill.reference}</td>
            <td>{rupiah(bill.amount)}</td>
          </tr>
        </tbody>
        <tfoot>
          <tr><td colSpan={2}>Total</td><td>{rupiah(bill.amount)}</td></tr>
        </tfoot>
      </table>

      <p className="lb-note">Dokumen tagihan logistik ini terpisah dari Surat Jalan dan tidak mengubah tagihan produksi.</p>
      <footer className="lb-foot">
        <span>No. SJ: {s.number}</span>
        <span>No. Tagihan: {bill.number}</span>
      </footer>
    </article>
  </div>;
}

export function LogisticsBill({ shipment, write, dismiss, saved }: {
  shipment: Shipment;
  write: boolean;
  dismiss: () => void;
  saved: (message: string) => void;
}) {
  const s = shipment;
  const bill = s.logistics;
  const clientBooked = s.bookedBy === 'CLIENT';
  const hasBill = !!bill && !clientBooked;
  const canAttach = write && !clientBooked && !bill && !!s.dispatchedDate;
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [evidence, setEvidence] = useState('');
  const [evidenceError, setEvidenceError] = useState('');
  const locked = useRef(false);

  useEffect(() => {
    if (!hasBill) return;
    let active = true;
    void logisticsEvidence(s.id).then(url => {
      if (!active) return;
      if (url.startsWith('data:')) setEvidence(url);
      else setEvidenceError('Lampiran tidak tersedia.');
    }, e => {
      if (active) setEvidenceError(e instanceof Error ? e.message : 'Lampiran tidak tersedia.');
    });
    return () => { active = false; };
  }, [s.id, hasBill]);

  const cleanReference = reference.trim();
  const ready = canAttach && cleanReference.length > 0 && cleanReference.length <= 150 && validAmount(amount) && validAttachment(file);
  const title = bill && !clientBooked ? `Tagihan Logistik · ${bill.number}` : `Tagihan Logistik · ${s.number}`;

  async function submit() {
    if (!ready || !file || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await attachLogistics(s.id, { reference: cleanReference, amount: Number(amount), file });
      saved(`Tagihan logistik ${s.number} dilampirkan.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Tagihan logistik gagal dilampirkan.');
      locked.current = false;
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !locked.current) dismiss(); }}>
    <DialogContent aria-describedby={undefined} showCloseButton={!busy}
      className={`flex max-h-[92dvh] flex-col gap-3 overflow-hidden p-4 text-sm ${hasBill ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}>
      <DialogHeader className="pr-6"><DialogTitle className="break-words">{title}</DialogTitle></DialogHeader>
      <div className="min-h-0 min-w-0 space-y-3 overflow-y-auto p-1">
        {clientBooked ? <p role="status">Pengiriman dipesan oleh client. Konveksi tidak menerbitkan tagihan logistik.</p>
          : hasBill && bill ? <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>Lampiran tagihan</span>
              {evidence
                ? <a className="font-medium underline underline-offset-2" href={evidence}
                    download={`tagihan-logistik-${bill.number}.${extension(evidence)}`}>Unduh lampiran</a>
                : evidenceError
                  ? <span role="alert" className="text-destructive">{evidenceError}</span>
                  : <span role="status">Memuat…</span>}
            </div>
            <LogisticsDocument shipment={s} bill={bill} />
          </>
          : <>
            <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
              <div><dt className="inline text-muted-foreground">Surat Jalan: </dt><dd className="inline">{s.number}</dd></div>
              <div><dt className="inline text-muted-foreground">Client: </dt><dd className="inline">{s.client}</dd></div>
              <div><dt className="inline text-muted-foreground">Tanggal Kirim: </dt><dd className="inline">{s.dispatchedDate ? formatDisplayDate(s.dispatchedDate) || s.dispatchedDate : '—'}</dd></div>
              <div><dt className="inline text-muted-foreground">Kurir / Resi: </dt><dd className="inline">{s.carrier || '—'} · {s.tracking || '—'}</dd></div>
            </dl>
            {!s.dispatchedDate
              ? <p role="status">Tagihan logistik dapat dilampirkan setelah pengiriman dikirim.</p>
              : !write
                ? <p role="status">Tagihan logistik belum dilampirkan.</p>
                : <fieldset disabled={busy} className="grid gap-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid gap-2">
                      <Label htmlFor="logistics-reference">Referensi Kurir</Label>
                      <Input id="logistics-reference" maxLength={150} required value={reference}
                        placeholder="No. tagihan / referensi kurir" onChange={e => setReference(e.target.value)} />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="logistics-amount">Nominal (Rp)</Label>
                      <Input id="logistics-amount" inputMode="numeric" required value={amount} placeholder="0"
                        aria-invalid={!!amount && !validAmount(amount)} onChange={e => setAmount(e.target.value)} />
                    </div>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="logistics-file">Lampiran tagihan</Label>
                    <Input id="logistics-file" type="file" accept={fileTypes.join(',')} required
                      onChange={e => setFile(e.target.files?.[0] ?? null)} />
                    <p className="text-xs text-muted-foreground">JPEG, PNG, WebP, atau PDF. Maksimal 3 MB.</p>
                    {file && validAttachment(file) && <p className="text-xs">{file.name} · {(file.size / (1024 * 1024)).toFixed(2)} MB</p>}
                    {file && !validAttachment(file) && <p role="alert" className="text-xs text-destructive">Lampiran harus berupa JPEG, PNG, WebP, atau PDF maksimal 3 MB.</p>}
                  </div>
                  {error && <p role="alert" className="text-destructive">{error}</p>}
                </fieldset>}
          </>}
      </div>
      <DialogFooter>
        {!canAttach && <Button variant="outline" size="sm" disabled={busy} onClick={dismiss}>Tutup</Button>}
        {!canAttach && hasBill && <Button variant="outline" size="sm" onClick={() => window.print()}><Printer />Cetak / PDF</Button>}
        {canAttach && <Button size="sm" disabled={busy || !ready} onClick={() => void submit()}>{busy ? 'Menyimpan…' : 'Lampirkan Tagihan'}</Button>}
      </DialogFooter>
      {hasBill && bill && createPortal(<div data-logistics-print="" className="hidden">
        <LogisticsDocument shipment={s} bill={bill} />
      </div>, document.body)}
    </DialogContent>
  </Dialog>;
}