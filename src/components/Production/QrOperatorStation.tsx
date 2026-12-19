import { useEffect, useId, useRef, useState } from 'react';
import { Camera, Check, ScanLine, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { openOperatorCamera, operatorRecorder, QR_MAX_RECORD_MS, qrFrameReader, releaseOperatorCamera } from '@/lib/qrOperatorMedia';
import { cn } from '@/lib/utils';
import type { QrOperatorPic, QrOperatorFinalizeReceipt, QrOperatorDraft, QrOperatorService,
  QrOperatorStation as Station, QrVerifiedPair } from '@/services/qrOperator';
import type { QrCustomerPublishResult } from '@/services/qrCustomerPublish';
import { productLabelBottomText, tailorLabelDisplayName } from '@/services/qrLabels';

const stages = { sewing: 'Selesai Jahit', kancing: 'Kancing', finishing: 'Finishing' } as const;
const white = 'border border-slate-300 bg-white text-slate-950 hover:border-slate-500 hover:bg-white focus-visible:ring-slate-600 disabled:opacity-60';
const primary = 'min-h-12 w-full whitespace-normal rounded-xl text-base font-bold';
// Portrait 3:4 fills the card width instead of the old short landscape
// strip, matching how the phone cameras actually frame the product.
const frame = 'relative aspect-[3/4] w-full overflow-hidden rounded-xl border border-slate-200 bg-white';
type Step = 'forms' | 'pic' | 'product' | 'tailor' | 'local-check' | 'ready' | 'recording' | 'clip' | 'saved';

// Piece number shown on the saved screen: trailing integer of the display
// serial (e.g. 'PDFF_..._PRDN-007' -> '#7'). Unparseable serials fall back to
// a plain 'Pcs tersimpan' heading instead of inventing a number.
function pcsHeading(serial: string): string {
  const match = /(\d+)\s*$/.exec(serial.trim());
  if (!match?.[1]) return 'Pcs tersimpan';
  const n = Number.parseInt(match[1], 10);
  return Number.isFinite(n) && n > 0 ? `Pcs #${n} tersimpan` : 'Pcs tersimpan';
}

const issueText: Record<string, string> = {
  QR_SESSION_REQUIRED: 'Sesi akun tidak tersedia atau berubah. Masuk kembali dengan akun operator yang sama.',
  QR_INVALID_VIDEO_INPUT: 'Video harus berupa MP4 atau WebM dan tidak boleh kosong atau melebihi 20 MiB.',
  QR_RESERVATION_CONFLICT: 'Sudah ada reservasi lain untuk tahap ini. Hubungi admin; jangan rekam ulang.',
  QR_RESERVATION_UNCERTAIN: 'Reservasi belum dapat dipastikan dan masa coba ulang telah lewat. Hubungi admin.',
  QR_UPLOAD_409: 'Video bentrok dengan reservasi. Hubungi admin; jangan rekam ulang.',
  QR_UPLOAD_403: 'Reservasi tidak lagi diizinkan. Hubungi admin sebelum melanjutkan.',
};
const errorText = (error: unknown, fallback: string) => error instanceof Error ? issueText[error.message] ?? fallback : fallback;
// QR_PAIR_DENIED is the server's single fail-closed answer for every pair
// guard (qr_operator_target returned NULL): wrong pairing, PIC sama dengan
// penjahit, PIC tidak eligible, tahap ini sudah tercatat, atau tahap
// sebelumnya belum selesai untuk pcs + penjahit yang sama. The RPC does not
// say which, so the station names the concrete next steps for its own stage
// instead of a generic "coba penjahit lain" that cannot fix a missing
// predecessor. Urutan tahap selalu Jahit -> Kancing -> Finishing.
const pairDeniedText: Record<Station, string> = {
  sewing: 'Pasangan QR tidak diizinkan untuk stasiun ini. Periksa label produk dan stiker penjahit sesuai, lalu scan penjahit lagi atau coba penjahit lain.',
  kancing: 'Pasangan QR tidak diizinkan untuk stasiun ini. Kancing butuh Jahit selesai untuk pcs ini dengan penjahit yang sama — rekam Selesai Jahit dulu, lalu ulangi Kancing. PIC Kancing juga tidak boleh orang yang sama dengan penjahit yang discan; pilih PIC lain bila itu penyebabnya.',
  finishing: 'Pasangan QR tidak diizinkan untuk stasiun ini. Finishing butuh Kancing selesai untuk pcs ini dengan penjahit yang sama — rekam Kancing dulu (form Kancing, PIC Kancing, scan produk dan penjahit yang sama), lalu kembali ke Finishing. PIC Finishing juga tidak boleh orang yang sama dengan penjahit yang discan; pilih PIC lain bila itu penyebabnya.',
};
const stationErrorText = (error: unknown, fallback: string, st: Station) =>
  error instanceof Error && error.message === 'QR_PAIR_DENIED' ? pairDeniedText[st] : errorText(error, fallback);

export function QrOperatorStation({ service, scanOnly = false, canPublish = false, publishCustomer, onUnresolvedChange }: {
  service: QrOperatorService;
  scanOnly?: boolean;
  // Owner-only customer publish: the page passes the logged-in profile role
  // (`profile.role === 'owner'` from AuthContext) and the bound publish call.
  // Server-side the RPC re-checks the owner role regardless of this gate.
  canPublish?: boolean;
  publishCustomer?: (productToken: string) => Promise<QrCustomerPublishResult>;
  onUnresolvedChange: (unresolved: boolean) => void;
}) {
  const [step, setStep] = useState<Step>('forms');
  const [station, setStation] = useState<Station>('sewing');
  const [pics, setPics] = useState<QrOperatorPic[]>([]);
  const [picId, setPicId] = useState<number | null>(null);
  const [product, setProduct] = useState<string>();
  const [pair, setPair] = useState<QrVerifiedPair>();
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [preview, setPreview] = useState<string>();
  const [attested, setAttested] = useState(false);
  const [receipt, setReceipt] = useState<QrOperatorFinalizeReceipt>();
  const [attempted, setAttempted] = useState(false);
  const [publishStage, setPublishStage] = useState<'idle' | 'confirm' | 'publishing'>('idle');
  const [publishResult, setPublishResult] = useState<QrCustomerPublishResult>();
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
  // Tailor token rejected by the pair RPC most recently. The auto-reopened
  // scan loop ignores this token frame-by-frame while it is still in view so
  // it cannot instantly re-pair the same rejected sticker; a manual reopen
  // (startScan) clears it, and the loop only ignores it while no other token
  // is read.
  const rejectedTailorToken = useRef<string | undefined>(undefined);
  // Latest issue text, readable synchronously from the auto-reopen path so
  // the pair-failure message survives the startScan reopen (startScan
  // otherwise clears the issue on entry).
  const currentIssue = useRef('');
  const routedStep = useRef<Step>('forms');

  function go(next: Step) { routedStep.current = next; setStep(next); }
  function reportIssue(message: string) { currentIssue.current = message; setIssue(message); }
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
    reportIssue('');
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
      if (!staff.length) reportIssue(`Tidak ada PIC ${stages[next]} aktif yang dapat dipilih.`);
      else { setPics(staff); go('pic'); }
    } catch (error) {
      if (operation.current === epoch) reportIssue(errorText(error, next === 'sewing' ? 'Stasiun belum dapat dibuka.' : `Daftar PIC ${stages[next]} belum dapat dibaca.`));
    } finally {
      if (operation.current === epoch) { locked.current = false; setBusy(false); }
    }
  }

  async function accept(token: string, expected: 'product' | 'tailor') {
    if (routedStep.current !== expected || locked.current) return;
    stopScan();
    reportIssue('');
    if (expected === 'product') { setProduct(token); go('tailor'); return; }
    if (!product) return;
    if (scanOnly) { setProduct(undefined); go('local-check'); return; }
    locked.current = true; setBusy(true);
    const epoch = operation.current;
    try {
      const result = await service.pair({ station, productToken: product, tailorToken: token, finishingPicId: station === 'sewing' ? null : picId });
      if (operation.current === epoch) { setPair(result); go('ready'); }
    } catch (error) {
      if (operation.current === epoch) {
        // Pairing failed: keep the step on tailor and reopen the tailor
        // camera right away so the operator can immediately retry, instead
        // of leaving the camera closed with only a bottom-of-card alert.
        // The rejected token is held aside so the reopened loop does not
        // instantly re-submit the sticker still in view; the unlock for the
        // reopen is done before startScan so its locked guard passes.
        rejectedTailorToken.current = token;
        locked.current = false; setBusy(false);
        // Station-specific denial reason: a missing predecessor (record
        // Kancing first for Finishing) or PIC == penjahit must be named
        // here, where the operator is looking; sewing keeps the old text.
        reportIssue(stationErrorText(error, 'Pasangan QR belum dapat diperiksa. Coba scan kembali.', station));
        void startScan(expected, true);
      }
    } finally {
      if (operation.current === epoch) { locked.current = false; setBusy(false); }
    }
  }

  async function startScan(expected: 'product' | 'tailor', resumeAfterPairFailure = false) {
    if (locked.current || routedStep.current !== expected) return;
    stopScan();
    // A manual reopen (e.g. the Buka kamera scan button) always retries
    // from scratch. The automatic reopen after a failed pair keeps the
    // failure message visible next to the camera, and the tick loop below
    // ignores the rejected token while it stays in view.
    if (!resumeAfterPairFailure) rejectedTailorToken.current = undefined;
    setIssue(resumeAfterPairFailure ? currentIssue.current : '');
    setScanning(true);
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
            // After a failed pair the reopened loop must not instantly
            // re-submit the rejected sticker still in view: ignore that one
            // token (only) while it is the only thing being read, so the
            // operator sees the failure and can present another sticker.
            // A manual reopen clears the held token (see startScan).
            const rejected = expected === 'tailor' ? rejectedTailorToken.current : undefined;
            if (rejected && tokens.length === 1 && tokens[0] === rejected) {
              scanLoop.current = setTimeout(() => void tick(), 175);
              return;
            }
            if (tokens.length === 1) { void accept(tokens[0], expected); return; }
            if (tokens.length > 1) reportIssue('Arahkan kamera ke satu QR saja.');
            else if (scans.length) reportIssue(expected === 'product' ? 'Arahkan kamera ke QR produk.' : 'Arahkan kamera ke QR penjahit.');
          }
          scanLoop.current = setTimeout(() => void tick(), 175);
        } catch (error) { unavailable(error); }
      };
      void tick();
    } catch (error) { unavailable(error); }
    function unavailable(error: unknown) {
      if (epoch !== mediaEpoch.current) return;
      stopScan(); reportIssue(errorText(error, 'Kamera scan tidak tersedia. Periksa izin kamera lalu coba tap frame lagi.'));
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
        reportIssue(''); setReceipt(finalized);
        onUnresolvedChange(false);
        go('saved');
      }
    } catch (error) {
      if (operation.current === epoch) reportIssue(stationErrorText(error, uploaded
        ? 'Pencatatan produksi belum terkonfirmasi. Coba periksa lagi dengan reservasi yang sama.'
        : 'Unggahan belum terkonfirmasi. Coba lagi dengan video dan reservasi yang sama.', station));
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
      reportIssue('Rekaman terhenti, kosong, atau melebihi 20 MiB. Rekam kembali.');
      go('ready'); onUnresolvedChange(false); locked.current = false; setBusy(false); return;
    }
    try {
      draft.current = service.prepare(pair, blob);
      const url = URL.createObjectURL(blob);
      previewUrl.current = url;
      setPreview(url); go('clip');
      if (!auto) { await send(draft.current); return; }
      reportIssue('Batas 60 detik tercapai. Periksa video sebelum mengunggah.');
    } catch (error) {
      reportIssue(errorText(error, 'Video tidak dapat disiapkan.')); go('ready'); onUnresolvedChange(false);
    }
    locked.current = false; setBusy(false);
  }

  async function startRecording() {
    if (scanOnly || locked.current || !pair || routedStep.current !== 'ready') return;
    locked.current = true; setBusy(true); reportIssue(''); setElapsed(0);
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
        endMedia(); reportIssue(errorText(error, 'Perekaman tidak tersedia. Periksa izin kamera dan dukungan perekaman browser.'));
      }
    } finally { if (routedStep.current === 'ready' || routedStep.current === 'recording') { locked.current = false; setBusy(false); } }
  }

  function reset(next: Step) {
    if (locked.current || (submitted.current && !receipt)) return;
    endMedia();
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = undefined; draft.current = undefined; submitted.current = false;
    setScanning(false); reportIssue(''); setProduct(undefined); setPair(undefined);
    setPreview(undefined); setAttempted(false); setAttested(false); setReceipt(undefined);
    setPublishStage('idle'); setPublishResult(undefined);
    onUnresolvedChange(false);
    if (next === 'forms') setPicId(null);
    go(next);
  }

  // After a successful save: clear only this piece's scan state. The chosen
  // station (and the kancing/finishing PIC for station flows) stay selected so
  // the operator can immediately scan the next product for the same form.
  function resetForNextProduct() {
    if (locked.current || (submitted.current && !receipt)) return;
    endMedia();
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = undefined; draft.current = undefined; submitted.current = false;
    setScanning(false); reportIssue(''); setProduct(undefined); setPair(undefined);
    setPreview(undefined); setAttempted(false); setAttested(false); setReceipt(undefined);
    setPublishStage('idle'); setPublishResult(undefined);
    onUnresolvedChange(false);
    go('product');
  }

  function sendDraft() {
    if (locked.current || !draft.current || receipt) return;
    locked.current = true; reportIssue(''); void send(draft.current);
  }

  // Customer publish for this finalized piece. Only the Finishing completion
  // holds verified sewing + finishing evidence; the token comes from the
  // scanned product state — never typed or fabricated. The RPC is idempotent
  // for an active publication (replays true), so re-tapping after a lost
  // response is safe and lands on the same "Sudah terbit" state.
  async function publishCustomerPage() {
    if (!canPublish || !publishCustomer || !product || publishStage === 'publishing') return;
    setPublishStage('publishing');
    setPublishResult(undefined);
    try {
      setPublishResult(await publishCustomer(product));
    } catch {
      setPublishResult({ status: 'error', message: 'Penerbitan belum terkonfirmasi. Coba lagi.' });
    } finally {
      setPublishStage('idle');
    }
  }

  const isScan = step === 'product' || step === 'tailor';
  const mayReset = step !== 'forms' && step !== 'saved' && !busy && (!attempted || receipt);
  // Screen-shared summary: product name + variation and the tailor are the
  // two identity lines, same size/weight; the serial never shows here.
  // Missing display fields (not-yet-migrated DB / empty join) fall back to
  // the code, so the old response shape still reads sensibly.
  const summaryProduct = pair ? (pair.target.productName
    ? productLabelBottomText(pair.target.productName, pair.target.productColor, pair.target.productSize)
    : pair.target.serial) : null;
  const summaryTailor = pair ? (pair.target.tailorName?.trim()
    ? tailorLabelDisplayName(pair.target.tailorId, pair.target.tailorName)
    : `Penjahit · ${pair.target.tailorCode}`) : null;
  const summary = pair && <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-4 text-center">
    <p className="text-base font-bold">{summaryProduct}</p><p className="text-base font-bold">{summaryTailor}</p>
    {pair.target.finishingPicId !== null && <p className="text-sm">PIC {stages[pair.target.stage]} · {pics.find(person => person.id === pair.target.finishingPicId)?.name}</p>}
  </div>;
  // Two status chips under the camera (Produk / Penjahit): a scanned chip is
  // soft emerald with a check, a pending chip stays neutral white/slate.
  // Product step: product pending, tailor pending. Tailor step: product
  // checked with only the token read so far ("terbaca" — the product name
  // is only known after the pair), tailor pending.
  // Ready/recording: both checked, product name + tailor display name shown
  // when the server sent them, code fallbacks otherwise.
  const chipDone = 'border-emerald-200 bg-emerald-50 font-bold text-emerald-800';
  const chipPending = 'border-slate-200 bg-white text-slate-600';
  const productChipSerial = pair ? pcsHeading(pair.target.serial).replace(' tersimpan', '') : null;
  const productChipLabel = pair && pair.target.productName
    ? productLabelBottomText(pair.target.productName, pair.target.productColor, pair.target.productSize)
    : productChipSerial ? `Produk · ${productChipSerial}` : 'Produk terbaca';
  const tailorChipLabel = pair ? (pair.target.tailorName?.trim()
    ? tailorLabelDisplayName(pair.target.tailorId, pair.target.tailorName)
    : `Penjahit · ${pair.target.tailorCode}`) : null;
  const productChipDone = step !== 'product' && (Boolean(product) || Boolean(pair));
  const tailorChipDone = step === 'ready' || step === 'recording' || step === 'clip' || step === 'saved';
  // Publish is only meaningful once Finishing is finalized (verified sewing +
  // finishing evidence), only for the owner, and never in scan-only mode.
  const canPublishCustomer = canPublish && Boolean(publishCustomer) && !scanOnly
    && station === 'finishing' && step === 'saved' && Boolean(receipt) && Boolean(product)
    && publishResult?.status !== 'published';
  const publishPublished = publishResult?.status === 'published';
  const showChips = isScan || step === 'ready' || step === 'recording';
  const chips = showChips && <div className="grid grid-cols-2 gap-2" aria-label="Status scan">
    <span className={cn('flex min-w-0 items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs', productChipDone ? chipDone : chipPending)}>
      {productChipDone
        ? <><Check className="size-4 shrink-0 text-emerald-600" aria-hidden="true" /><span className="truncate">{productChipLabel}</span></>
        : <span className="truncate">Produk · belum discan</span>}
    </span>
    <span className={cn('flex min-w-0 items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs', tailorChipDone ? chipDone : chipPending)}>
      {tailorChipDone && pair
        ? <><Check className="size-4 shrink-0 text-emerald-600" aria-hidden="true" /><span className="truncate">{tailorChipLabel}</span></>
        : <span className="truncate">Penjahit · belum discan</span>}
    </span>
  </div>;
  return <section aria-label="Stasiun QR" className="mx-auto w-full max-w-[484px] shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-950">
    <header className="border-b border-slate-200 bg-white px-5 py-5">
      <p className="text-sm font-medium text-slate-600">{step === 'forms' ? 'Stasiun QR' : 'Anda sedang mengisi form'}</p>
      <h2 className="mt-1 text-[clamp(1.7rem,7vw,2.35rem)] font-black leading-none tracking-tight">{step === 'forms' ? 'Pilih form' : stages[station].toUpperCase()}</h2>
    </header>
    <div className="space-y-3 p-4">
      {scanOnly && <p role="status" className="text-sm text-slate-700">Hanya cek format QR. Penyimpanan produksi belum tersedia.</p>}
      {step === 'forms' && (Object.keys(stages) as Station[]).map(key => <Button key={key} disabled={busy} variant="ghost" className={cn(white, primary, 'min-h-[76px] border-2 text-xl font-black border-slate-950 text-slate-950')} onClick={() => void begin(key)}>{stages[key].toUpperCase()}</Button>)}
      {step === 'pic' && <div className="space-y-2"><Label htmlFor={`${inputId}-pic`}>PIC {stages[station]}</Label><Select value={picId === null ? '' : String(picId)} onValueChange={key => setPicId(Number(key))}>
        <SelectTrigger id={`${inputId}-pic`} className="w-full border-slate-300 bg-white text-slate-950"><SelectValue placeholder={`Pilih karyawan ${stages[station]} aktif`} /></SelectTrigger>
        <SelectContent className="border-slate-300 bg-white text-slate-950">{pics.map(person => <SelectItem value={String(person.id)} key={person.id}>{person.name}</SelectItem>)}</SelectContent>
      </Select><Button variant="ghost" className={cn(white, primary)} disabled={picId === null} onClick={() => go('product')}>Lanjut ke scan produk</Button></div>}
      {isScan && <>
        {issue && <p role="alert" className="rounded-lg border border-red-600 bg-white p-2.5 text-sm text-red-800">{issue}</p>}
        <div className={cn(frame, 'grid place-items-center', !scanning && 'cursor-pointer')} onClick={() => { if (!scanning && !busy) void startScan(step); }}>
          <video ref={video} autoPlay muted playsInline aria-label="Pratinjau kamera scan" className={cn('size-full object-contain', !scanning && 'hidden')} />
          {!scanning && <ScanLine aria-hidden="true" className="size-16 text-slate-600" />}
        </div>
        {chips}
        <Button variant="ghost" disabled={busy} className={cn(white, primary)} onClick={() => scanning ? stopScan() : void startScan(step)}><Camera />{scanning ? 'Tutup kamera scan' : 'Buka kamera scan'}</Button>
      </>}
      {(step === 'tailor' || step === 'ready' || step === 'recording') && <p className="flex items-center gap-1 text-xs font-semibold text-slate-950"><Check className="size-4" />{step === 'tailor' ? 'QR produk terbaca' : 'Pasangan QR terverifikasi'}</p>}
      {step === 'local-check' && <>
        <p className="text-sm text-slate-700">Format kedua QR sesuai. Pasangan QR belum diverifikasi.</p>
        <Button variant="ghost" className={cn(white, primary)} disabled>Simpan hasil QR</Button>
      </>}
      {step === 'ready' && <>{chips}<p className="text-sm text-slate-700">Kedua QR terbaca. Siap merekam.</p>{summary}<Button variant="ghost" disabled={busy} className={cn(white, primary, 'border-slate-950 font-bold text-slate-950')} onClick={() => void startRecording()}>Mulai rekam</Button></>}
      {step === 'recording' && <>
        <div className={frame}><video ref={video} autoPlay muted playsInline aria-label="Pratinjau perekaman" className="size-full object-contain" />
          <span className="absolute left-3 top-3 rounded-md border border-red-500 bg-white px-2 py-1 text-xs font-bold tabular-nums text-red-700">● REC <span aria-label="Durasi rekaman">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span></span>
        </div>
        {chips}
        <p className="text-sm text-slate-700">Tunjukkan semua sisi: depan, belakang, jahitan, label.</p>
        <Button variant="ghost" disabled={busy} className={cn(white, primary, 'border-slate-950 font-bold text-slate-950')} onClick={() => void finishRecording(false)}><Square className="fill-current" />Stop &amp; simpan</Button>
      </>}
      {step === 'clip' && <>
        {summary}<video controls playsInline src={preview} aria-label="Pratinjau video bukti" className={cn(frame, 'object-contain')} />
        <p role="status" className="rounded-xl border border-slate-200 p-3 text-sm">{receipt ? 'Berhasil disimpan.' : busy ? (attested ? 'Memeriksa pencatatan produksi…' : 'Memeriksa unggahan video…') : 'Video masih tersedia di tab ini. Jangan muat ulang sebelum pencatatan terkonfirmasi.'}</p>
        {!receipt && <Button variant="ghost" disabled={busy} className={cn(white, primary)} onClick={sendDraft}>{attested ? 'Periksa pencatatan lagi' : attempted ? 'Coba unggah lagi' : 'Unggah video ini'}</Button>}
      </>}
      {step === 'saved' && receipt && pair && <>
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full border border-slate-300 bg-white text-slate-950"><Check className="size-7" aria-hidden="true" /></span>
          <h3 className="mt-3 text-xl font-black">{pcsHeading(pair.target.serial)}</h3>
          <p className="mt-1 text-sm text-slate-700">Video bukti tersimpan untuk stasiun ini.</p>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={100} aria-valuemin={0} aria-valuemax={100} aria-label="Penyimpanan selesai">
          <div className="h-full w-full bg-slate-950" />
        </div>
        {station === 'finishing' && publishPublished && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center text-sm font-bold text-emerald-800">Sudah terbit — customer dapat memutar video.</p>}
        {station === 'finishing' && publishResult && !publishPublished && <p role="alert" className="rounded-lg border border-red-600 bg-white p-2.5 text-sm text-red-800">{publishResult.message}</p>}
        {canPublishCustomer && <Button variant="ghost" disabled={busy || publishStage !== 'idle'} className={cn(white, primary, 'border-slate-950 font-bold text-slate-950')} onClick={() => { setPublishResult(undefined); setPublishStage('confirm'); }}>Terbitkan halaman produk</Button>}
        {canPublishCustomer && publishStage === 'confirm' && <div className="space-y-2" role="group" aria-label="Konfirmasi penerbitan">
          <Button variant="ghost" disabled={busy} className={cn(white, primary)} onClick={() => void publishCustomerPage()}>Terbitkan ke customer</Button>
          <Button variant="ghost" disabled={busy} className={cn(white, 'w-full')} onClick={() => setPublishStage('idle')}>Batal</Button>
        </div>}
        {canPublishCustomer && publishStage === 'publishing' && <p role="status" className="rounded-xl border border-slate-200 p-3 text-sm">Menerbitkan halaman produk…</p>}
        <Button variant="ghost" disabled={busy} className={cn(white, primary, 'border-slate-950 font-bold text-slate-950')} onClick={resetForNextProduct}>Scan produk berikutnya</Button>
        <Button variant="ghost" disabled={busy} className={cn(white, 'w-full')} onClick={() => reset('forms')}>Kembali ke pilih form</Button>
      </>}
      {!isScan && issue && <p role="alert" className="rounded-lg border border-red-600 bg-white p-2.5 text-sm text-red-800">{issue}</p>}
      {mayReset && <Button variant="ghost" className={cn(white, 'w-full')} onClick={() => reset('forms')}>{step === 'recording' ? 'Batalkan rekaman' : 'Kembali ke pilih form'}</Button>}
    </div>
  </section>;
}
