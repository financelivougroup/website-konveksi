import { useEffect, useId, useRef, useState } from 'react';
import { Camera, Check, ScanLine, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { openOperatorCamera, operatorRecorder, QR_MAX_RECORD_MS, qrFrameReader, releaseOperatorCamera } from '@/lib/qrOperatorMedia';
import { cn } from '@/lib/utils';
import type { QrOperatorPic, QrOperatorFinalizeReceipt, QrOperatorDraft, QrOperatorService,
  QrOperatorStation as Station, QrVerifiedPair } from '@/services/qrOperator';

const stages = { sewing: 'Selesai Jahit', kancing: 'Kancing', finishing: 'Finishing' } as const;
const accent = { sewing: 'border-orange-600 text-orange-800', kancing: 'border-violet-600 text-violet-800', finishing: 'border-emerald-600 text-emerald-800' };
const white = 'border border-slate-300 bg-white text-slate-950 hover:border-slate-500 hover:bg-white focus-visible:ring-slate-600 disabled:opacity-60';
const primary = 'min-h-12 w-full whitespace-normal rounded-xl text-base font-bold';
const frame = 'relative aspect-video w-full overflow-hidden rounded-xl border border-slate-200 bg-white';
type Step = 'forms' | 'pic' | 'product' | 'tailor' | 'local-check' | 'ready' | 'recording' | 'clip';

const issueText: Record<string, string> = {
  QR_SESSION_REQUIRED: 'Sesi akun tidak tersedia atau berubah. Masuk kembali dengan akun operator yang sama.',
  QR_PAIR_DENIED: 'Pasangan QR tidak diizinkan untuk stasiun ini. Periksa label, akses akun, dan status produk.',
  QR_INVALID_VIDEO_INPUT: 'Video harus berupa MP4 atau WebM dan tidak boleh kosong atau melebihi 20 MiB.',
  QR_RESERVATION_CONFLICT: 'Sudah ada reservasi lain untuk tahap ini. Hubungi admin; jangan rekam ulang.',
  QR_RESERVATION_UNCERTAIN: 'Reservasi belum dapat dipastikan dan masa coba ulang telah lewat. Hubungi admin.',
  QR_UPLOAD_409: 'Video bentrok dengan reservasi. Hubungi admin; jangan rekam ulang.',
  QR_UPLOAD_403: 'Reservasi tidak lagi diizinkan. Hubungi admin sebelum melanjutkan.',
};
const errorText = (error: unknown, fallback: string) => error instanceof Error ? issueText[error.message] ?? fallback : fallback;

export function QrOperatorStation({ service, scanOnly = false, onUnresolvedChange }: {
  service: QrOperatorService;
  scanOnly?: boolean;
  onUnresolvedChange: (unresolved: boolean) => void;
}) {
  const [step, setStep] = useState<Step>('forms');
  const [station, setStation] = useState<Station>('sewing');
  const [pics, setPics] = useState<QrOperatorPic[]>([]);
  const [picId, setPicId] = useState<number | null>(null);
  const [product, setProduct] = useState<string>();
  const [pair, setPair] = useState<QrVerifiedPair>();
  const [value, setValue] = useState('');
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [preview, setPreview] = useState<string>();
  const [attested, setAttested] = useState(false);
  const [receipt, setReceipt] = useState<QrOperatorFinalizeReceipt>();
  const [attempted, setAttempted] = useState(false);
  const inputId = useId();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | undefined>(undefined);
  const recorder = useRef<ReturnType<typeof operatorRecorder> | undefined>(undefined);
  const scanLoop = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const recordLoop = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const mediaEpoch = useRef(0);
  const operation = useRef(0);
  const locked = useRef(false);
  const draft = useRef<QrOperatorDraft | undefined>(undefined);
  const previewUrl = useRef<string | undefined>(undefined);
  const submitted = useRef(false);
  const routedStep = useRef<Step>('forms');

  function go(next: Step) { routedStep.current = next; setStep(next); }
  function endMedia() {
    mediaEpoch.current++;
    clearTimeout(scanLoop.current);
    clearInterval(recordLoop.current);
    recorder.current?.cancel();
    recorder.current = undefined;
    releaseOperatorCamera(stream.current);
    stream.current = undefined;
    if (video.current) video.current.srcObject = null;
  }
  function stopScan() { endMedia(); setScanning(false); }

  useEffect(() => () => {
    operation.current++;
    endMedia();
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
  }, []);

  useEffect(() => {
    if ((step !== 'recording' && step !== 'clip') || receipt) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [step, receipt]);

  useEffect(() => {
    if ((step === 'product' || step === 'tailor' || step === 'recording') && video.current && stream.current) {
      video.current.srcObject = stream.current;
    }
  }, [step]);

  async function begin(next: Station) {
    if (locked.current) return;
    setStation(next);
    setPicId(null);
    setPics([]);
    setIssue('');
    if (scanOnly) { go('product'); return; }
    locked.current = true; setBusy(true);
    const epoch = operation.current;
    try {
      if (next === 'sewing') {
        await service.requireSession();
        if (operation.current === epoch) go('product');
        return;
      }
      const staff = await service.stagePics(next);
      if (operation.current !== epoch) return;
      if (!staff.length) setIssue(`Tidak ada PIC ${stages[next]} aktif yang dapat dipilih.`);
      else { setPics(staff); go('pic'); }
    } catch (error) {
      if (operation.current === epoch) setIssue(errorText(error, next === 'sewing' ? 'Stasiun belum dapat dibuka.' : `Daftar PIC ${stages[next]} belum dapat dibaca.`));
    } finally {
      if (operation.current === epoch) { locked.current = false; setBusy(false); }
    }
  }

  async function accept(token: string, expected: 'product' | 'tailor') {
    if (routedStep.current !== expected || locked.current) return;
    stopScan();
    setValue(''); setIssue('');
    if (expected === 'product') { setProduct(token); go('tailor'); return; }
    if (!product) return;
    if (scanOnly) { setProduct(undefined); go('local-check'); return; }
    locked.current = true; setBusy(true);
    const epoch = operation.current;
    try {
      const result = await service.pair({ station, productToken: product, tailorToken: token, finishingPicId: station === 'sewing' ? null : picId });
      if (operation.current === epoch) { setPair(result); go('ready'); }
    } catch (error) {
      if (operation.current === epoch) setIssue(errorText(error, 'Pasangan QR belum dapat diperiksa. Coba scan kembali.'));
    } finally {
      if (operation.current === epoch) { locked.current = false; setBusy(false); }
    }
  }

  async function startScan(expected: 'product' | 'tailor') {
    if (locked.current || routedStep.current !== expected) return;
    stopScan(); setIssue(''); setScanning(true);
    const epoch = mediaEpoch.current;
    try {
      if (!scanOnly) await service.requireSession();
      if (epoch !== mediaEpoch.current) return;
      const camera = await openOperatorCamera();
      if (epoch !== mediaEpoch.current) { releaseOperatorCamera(camera); return; }
      stream.current = camera;
      if (!video.current) throw new Error('QR_CAMERA_UNAVAILABLE');
      video.current.srcObject = camera;
      const read = await qrFrameReader();
      const tick = async () => {
        if (epoch !== mediaEpoch.current) return;
        try {
          if (!camera.active) throw new Error('QR_CAMERA_UNAVAILABLE');
          if (video.current && video.current.readyState >= 2) {
            const scans = await read(video.current);
            if (epoch !== mediaEpoch.current) return;
            const tokens = [...new Set(scans.map(raw => service.readScan(raw, expected)).filter(token => token !== null))];
            if (tokens.length === 1) { void accept(tokens[0], expected); return; }
            if (tokens.length > 1) setIssue('Arahkan kamera ke satu QR saja.');
            else if (scans.length) setIssue(expected === 'product' ? 'Arahkan kamera ke QR produk.' : 'Arahkan kamera ke QR penjahit.');
          }
          scanLoop.current = setTimeout(() => void tick(), 175);
        } catch (error) { unavailable(error); }
      };
      void tick();
    } catch (error) { unavailable(error); }
    function unavailable(error: unknown) {
      if (epoch !== mediaEpoch.current) return;
      stopScan(); setIssue(errorText(error, 'Kamera scan tidak tersedia. Gunakan scanner Bluetooth atau tempel isi QR.'));
    }
  }

  async function send(pending: QrOperatorDraft) {
    setAttempted(true); submitted.current = true; setBusy(true);
    const epoch = operation.current;
    let uploaded = attested;
    try {
      if (!uploaded) await pending.send();
      if (operation.current !== epoch) return;
      uploaded = true;
      setAttested(true);
      const finalized = await pending.finalize();
      if (operation.current === epoch) {
        setIssue(''); setReceipt(finalized);
        onUnresolvedChange(false);
      }
    } catch (error) {
      if (operation.current === epoch) setIssue(errorText(error, uploaded
        ? 'Pencatatan produksi belum terkonfirmasi. Coba periksa lagi dengan reservasi yang sama.'
        : 'Unggahan belum terkonfirmasi. Coba lagi dengan video dan reservasi yang sama.'));
    } finally {
      if (operation.current === epoch) { locked.current = false; setBusy(false); }
    }
  }

  async function finishRecording(auto: boolean) {
    const active = recorder.current;
    if (locked.current || !active || !pair) return;
    locked.current = true; setBusy(true);
    clearInterval(recordLoop.current);
    const epoch = operation.current;
    active.stop();
    const blob = await active.result;
    if (operation.current !== epoch) return;
    endMedia();
    if (!blob) {
      setIssue('Rekaman terhenti, kosong, atau melebihi 20 MiB. Rekam kembali.');
      go('ready'); onUnresolvedChange(false); locked.current = false; setBusy(false); return;
    }
    try {
      draft.current = service.prepare(pair, blob);
      const url = URL.createObjectURL(blob);
      previewUrl.current = url;
      setPreview(url); go('clip');
      if (!auto) { await send(draft.current); return; }
      setIssue('Batas 60 detik tercapai. Periksa video sebelum mengunggah.');
    } catch (error) {
      setIssue(errorText(error, 'Video tidak dapat disiapkan.')); go('ready'); onUnresolvedChange(false);
    }
    locked.current = false; setBusy(false);
  }

  async function startRecording() {
    if (scanOnly || locked.current || !pair || routedStep.current !== 'ready') return;
    locked.current = true; setBusy(true); setIssue(''); setElapsed(0);
    stopScan();
    const epoch = mediaEpoch.current;
    try {
      await service.requireSession();
      if (epoch !== mediaEpoch.current) return;
      const camera = await openOperatorCamera();
      if (mediaEpoch.current !== epoch) { releaseOperatorCamera(camera); return; }
      stream.current = camera;
      recorder.current = operatorRecorder(camera, () => { void finishRecording(true); });
      const start = performance.now();
      recordLoop.current = setInterval(() => {
        const ms = performance.now() - start;
        setElapsed(Math.floor(ms / 1000));
        if (ms >= QR_MAX_RECORD_MS || !camera.active) void finishRecording(true);
      }, 200);
      go('recording');
      onUnresolvedChange(true);
    } catch (error) {
      if (mediaEpoch.current === epoch) {
        endMedia(); setIssue(errorText(error, 'Perekaman tidak tersedia. Periksa izin kamera dan dukungan perekaman browser.'));
      }
    } finally { if (routedStep.current === 'ready' || routedStep.current === 'recording') { locked.current = false; setBusy(false); } }
  }

  function reset(next: Step) {
    if (locked.current || (submitted.current && !receipt)) return;
    endMedia();
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = undefined; draft.current = undefined; submitted.current = false;
    setScanning(false); setIssue(''); setValue(''); setProduct(undefined); setPair(undefined);
    setPreview(undefined); setAttempted(false); setAttested(false); setReceipt(undefined);
    onUnresolvedChange(false);
    if (next === 'forms') setPicId(null);
    go(next);
  }

  function sendDraft() {
    if (locked.current || !draft.current || receipt) return;
    locked.current = true; setIssue(''); void send(draft.current);
  }

  const isScan = step === 'product' || step === 'tailor';
  const mayReset = step !== 'forms' && !busy && (!attempted || receipt);
  const summary = pair && <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-4 text-center">
    <p className="text-lg font-bold">{pair.target.serial}</p><p className="text-sm">Penjahit · {pair.target.tailorCode}</p>
    {pair.target.finishingPicId !== null && <p className="text-sm">PIC {stages[pair.target.stage]} · {pics.find(person => person.id === pair.target.finishingPicId)?.name}</p>}
  </div>;
  return <section aria-label="Stasiun QR" className="mx-auto w-full max-w-[484px] overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-950">
    <header className={cn('border-b bg-white px-5 py-5', step === 'forms' ? 'border-slate-200' : accent[station])}>
      <p className="text-sm font-medium text-slate-600">{step === 'forms' ? 'Stasiun QR' : 'Anda sedang mengisi form'}</p>
      <h2 className="mt-1 text-[clamp(1.7rem,7vw,2.35rem)] font-black leading-none tracking-tight">{step === 'forms' ? 'Pilih form' : stages[station].toUpperCase()}</h2>
    </header>
    <div className="space-y-3 p-4">
      {scanOnly && <p role="status" className="text-sm text-slate-700">Hanya cek format QR. Penyimpanan produksi belum tersedia.</p>}
      {step === 'forms' && (Object.keys(stages) as Station[]).map(key => <Button key={key} disabled={busy} variant="ghost" className={cn(white, primary, 'min-h-[76px] border-2 text-xl font-black', accent[key])} onClick={() => void begin(key)}>{stages[key].toUpperCase()}</Button>)}
      {step === 'pic' && <div className="space-y-2"><Label htmlFor={`${inputId}-pic`}>PIC {stages[station]}</Label><Select value={picId === null ? '' : String(picId)} onValueChange={key => setPicId(Number(key))}>
        <SelectTrigger id={`${inputId}-pic`} className="w-full border-slate-300 bg-white text-slate-950"><SelectValue placeholder={`Pilih karyawan ${stages[station]} aktif`} /></SelectTrigger>
        <SelectContent className="border-slate-300 bg-white text-slate-950">{pics.map(person => <SelectItem value={String(person.id)} key={person.id}>{person.name}</SelectItem>)}</SelectContent>
      </Select><Button variant="ghost" className={cn(white, primary)} disabled={picId === null} onClick={() => go('product')}>Lanjut ke scan produk</Button></div>}
      {isScan && <>
        <p className="text-sm text-slate-700">{step === 'product' ? 'Arahkan kamera ke QR produk di hangtag.' : 'Sekarang arahkan kamera ke stiker QR penjahit.'}</p>
        <div className={cn(frame, 'grid place-items-center')}>
          <video ref={video} autoPlay muted playsInline aria-label="Pratinjau kamera scan" className={cn('size-full object-contain', !scanning && 'hidden')} />
          {!scanning && <ScanLine aria-hidden="true" className="size-16 text-slate-600" />}
        </div>
        <Button variant="ghost" disabled={busy} className={cn(white, primary)} onClick={() => scanning ? stopScan() : void startScan(step)}><Camera />{scanning ? 'Tutup kamera scan' : 'Buka kamera scan'}</Button>
        <form className="space-y-2 rounded-xl border border-slate-200 p-3" onSubmit={event => {
          event.preventDefault();
          const token = service.readScan(value, step);
          if (token) void accept(token, step);
          else setIssue(step === 'product' ? 'Isi QR produk tidak valid.' : 'Isi QR penjahit tidak valid.');
        }}>
          <Label htmlFor={inputId}>Scanner Bluetooth / isi QR</Label>
          <p className="text-xs text-slate-600">Fokuskan kolom ini, scan dengan mode keyboard lalu tekan Enter, atau tempel isi QR lengkap.</p>
          <Input key={step} id={inputId} disabled={busy} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={80} value={value} onChange={event => setValue(event.target.value)} className="border-slate-300 bg-white" />
          <Button type="submit" variant="ghost" disabled={busy || !value} className={cn(white, 'w-full')}>Periksa QR</Button>
        </form>
      </>}
      {(step === 'tailor' || step === 'ready' || step === 'recording') && <p className="flex items-center gap-1 text-xs font-semibold text-emerald-800"><Check className="size-4" />{step === 'tailor' ? 'QR produk terbaca' : 'Pasangan QR terverifikasi'}</p>}
      {step === 'local-check' && <>
        <p className="text-sm text-slate-700">Format kedua QR sesuai. Pasangan QR belum diverifikasi.</p>
        <Button variant="ghost" className={cn(white, primary)} disabled>Simpan hasil QR</Button>
      </>}
      {step === 'ready' && <><p className="text-sm text-slate-700">Kedua QR terbaca. Siap merekam.</p>{summary}<Button variant="ghost" disabled={busy} className={cn(white, primary, accent[station])} onClick={() => void startRecording()}>Mulai rekam</Button></>}
      {step === 'recording' && <>
        <div className={frame}><video ref={video} autoPlay muted playsInline aria-label="Pratinjau perekaman" className="size-full object-contain" />
          <span className="absolute left-3 top-3 rounded-md border border-red-500 bg-white px-2 py-1 text-xs font-bold tabular-nums text-red-700">● REC <span aria-label="Durasi rekaman">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span></span>
        </div>
        <p className="text-sm text-slate-700">Tunjukkan semua sisi: depan, belakang, jahitan, label.</p>
        <Button variant="ghost" disabled={busy} className={cn(white, primary, 'border-red-600 text-red-800')} onClick={() => void finishRecording(false)}><Square className="fill-current" />Stop &amp; simpan</Button>
      </>}
      {step === 'clip' && <>
        {summary}<video controls playsInline src={preview} aria-label="Pratinjau video bukti" className={cn(frame, 'object-contain')} />
        <p role="status" className="rounded-xl border border-slate-200 p-3 text-sm">{receipt ? `Berhasil disimpan · +${receipt.quantity} pcs` : busy ? (attested ? 'Memeriksa pencatatan produksi…' : 'Memeriksa unggahan video…') : 'Video masih tersedia di tab ini. Jangan muat ulang sebelum pencatatan terkonfirmasi.'}</p>
        {!receipt && <Button variant="ghost" disabled={busy} className={cn(white, primary)} onClick={sendDraft}>{attested ? 'Periksa pencatatan lagi' : attempted ? 'Coba unggah lagi' : 'Unggah video ini'}</Button>}
      </>}
      {issue && <p role="alert" className="rounded-lg border border-red-600 bg-white p-2.5 text-sm text-red-800">{issue}</p>}
      {mayReset && <Button variant="ghost" className={cn(white, 'w-full')} onClick={() => reset('forms')}>{step === 'recording' ? 'Batalkan rekaman' : 'Kembali ke pilih form'}</Button>}
    </div>
  </section>;
}
