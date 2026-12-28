import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './PublicScanPage.css';
import { ContactAvatar } from '@/components/Contact/ContactAvatar';
import { Button } from '@/components/ui/button';
import { createQrCustomerService, type CustomerAvatar, type CustomerProjection, type CustomerProof, type CustomerProofStage } from '@/services/qrCustomer';
import { qrPublicScan } from '@/services/qrPublicScanClient';
import {
  normalizePublicScanToken,
  type PublicScannedProduct,
  type PublicScannedTailor,
  publicPlaybackDeadline,
} from '@/services/qrPublicScan';
import { tailorLabelDisplayName } from '@/services/qrLabels';
import { publicScanTokenFromPath } from './publicScanRoute';

const customerVideoService = createQrCustomerService(import.meta.env.VITE_R2_SIGN_ENDPOINT ?? '');
const videoTitles: Record<CustomerProofStage, string> = { sewing: 'Video Produk', finishing: 'Video Finishing' };
const videoStages: CustomerProofStage[] = ['sewing', 'finishing'];
const avatars: Record<CustomerAvatar, number> = { jingga: 0, hijau: 1, biru: 2, ungu: 3 };

type State =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'disabled' }
  | { status: 'unavailable' }
  | { status: 'ok'; product: PublicScannedProduct }
  | { status: 'ok'; tailor: PublicScannedTailor };

function messageFor(error: unknown): State {
  const code = error instanceof Error ? error.message : '';
  if (code === 'QR_PUBLIC_SCAN_DISABLED') return { status: 'disabled' };
  if (code === 'QR_PRODUCT_NOT_FOUND' || code === 'QR_SCAN_INVALID_INPUT') return { status: 'not-found' };
  return { status: 'unavailable' };
}

function releaseVideo(video: HTMLVideoElement | null, objectUrl: { current: string | null }) {
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  objectUrl.current = null;
}

/**
 * Public no-login page opened by the phone's native camera app from a printed
 * label QR (`/scan/{token}`). Read-only display only — production recording
 * happens in the app. Product tokens resolve via the detail RPC when deployed
 * (tailor identity + video metadata, identity-only fallback otherwise, with
 * tailor tokens falling through to qr_public_tailor_scan). Order on product
 * scans: brand header, tailor identity, product identity, sewing video,
 * finishing video. Tailor-only scans show the tailor identity only.
 */
export default function PublicScanPage() {
  const token = normalizePublicScanToken(publicScanTokenFromPath(window.location.pathname) ?? '');
  return <ScanLookup key={token} token={token} />;
}

function ScanLookup({ token }: { token: string | null }) {
  const [state, setState] = useState<State>(() => (token ? { status: 'loading' } : { status: 'not-found' }));

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    qrPublicScan.resolvePublicScanDetail(token).then(
      product => { if (!cancelled) setState({ status: 'ok', product }); },
      (error: unknown) => {
        if (cancelled) return;
        // A tailor token is not a product: only a product-not-found from the
        // detail/identity lookup falls through to the tailor identity RPC.
        if (error instanceof Error && error.message === 'QR_PRODUCT_NOT_FOUND') {
          qrPublicScan.resolvePublicScanAny(token).then(
            result => { if (!cancelled) setState('kind' in result ? { status: 'ok', tailor: result } : { status: 'ok', product: result }); },
            (tailorError: unknown) => { if (!cancelled) setState(messageFor(tailorError)); },
          );
          return;
        }
        setState(messageFor(error));
      },
    );
    return () => { cancelled = true; };
  }, [token]);

  if (state.status === 'ok' && 'product' in state) {
    return <main lang="id" aria-label="Hasil scan label" className="public-scan">
      <ScanResult product={state.product} token={token ?? ''} />
    </main>;
  }
  return <main lang="id" className="min-h-dvh bg-white px-3 py-4 text-slate-950 [color-scheme:light]">
    <div className="mx-auto w-full max-w-[410px]">
      <section aria-label="Hasil scan label" className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <header className="border-b border-slate-200 px-[18px] py-4">
          <p className="text-xs text-slate-600">Konveksi</p>
          <h1 className="mt-1 text-lg font-extrabold tracking-tight">Dicek dan dijahit dengan teliti</h1>
        </header>
        <div className="space-y-5 px-[17px] pb-6 pt-[17px]">
          {state.status === 'loading' && <p role="status" className="text-sm text-slate-700">Memeriksa label…</p>}
          {state.status === 'not-found' && <p role="status" className="text-sm text-slate-700">Label tidak ditemukan. Pastikan QR ini adalah label produksi Konveksi.</p>}
          {state.status === 'disabled' && <p role="status" className="text-sm text-slate-700">Scan publik sedang tidak aktif.</p>}
          {state.status === 'unavailable' && <p role="status" className="text-sm text-slate-700">Tidak bisa memeriksa label. Periksa koneksi lalu muat ulang.</p>}
          {state.status === 'ok' && 'tailor' in state && <TailorResult tailor={state.tailor} />}
        </div>
      </section>
    </div>
  </main>;
}

function formatJoinDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function PublicAvatar({ name, avatarKey }: { name: string; avatarKey?: CustomerAvatar | null }) {
  return <ContactAvatar className="size-16 shrink-0 min-[380px]:size-[76px]" name={name.trim()} avatar={avatarKey ? avatars[avatarKey] : undefined} />;
}

function TailorResult({ tailor }: { tailor: PublicScannedTailor }) {
  const displayName = tailorLabelDisplayName(tailor.tailorId, tailor.name);
  return <>
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
      <PublicAvatar name={tailor.name} avatarKey={tailor.avatarKey} />
      <div className="min-w-0 break-words">
        <p className="text-xs text-slate-600">Penjahit</p>
        <h2 className="text-xl font-black">{displayName}</h2>
        {tailor.avatarKey && <p className="mt-1 text-xs text-slate-600">Ilustrasi profil penjahit.</p>}
      </div>
    </div>
    <dl className="space-y-2 text-sm">
      <div className="flex justify-between gap-3">
        <dt className="text-slate-600">Kode penjahit</dt>
        <dd className="break-words text-right font-semibold">{tailor.tailorCode ?? '—'}</dd>
      </div>
      {tailor.joinDate && (
        <div className="flex justify-between gap-3">
          <dt className="text-slate-600">Mulai bekerja</dt>
          <dd className="text-right font-semibold">{formatJoinDate(tailor.joinDate)}</dd>
        </div>
      )}
    </dl>
  </>;
}

function ScanResult({ product, token }: { product: PublicScannedProduct; token: string }) {
  const [publication, setPublication] = useState<Extract<CustomerProjection, { kind: 'product' }> | null>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    let active = true;
    customerVideoService.lookup({ productToken: token }, controller.signal).then(result => {
      window.clearTimeout(timer);
      if (active) setPublication(result?.kind === 'product' ? result : null);
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [token]);
  const avatarKey = product.avatarKey ?? publication?.tailor?.avatarKey;
  return <div className="scan-sheet">
    {product.brand && <header>{product.brand}</header>}
    <section className="scan-maker scan-glass">
      {product.tailorName ? <>
        <PublicAvatar name={product.tailorName} avatarKey={avatarKey} />
        <div className="scan-label">Dijahit oleh</div>
        <h2>{tailorLabelDisplayName(product.tailorId ?? 0, product.tailorName)}</h2>
        {product.joinDate && <small>Mulai bekerja {new Date(product.joinDate).toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: 'UTC' })}</small>}
      </> : <p>Penjahit belum tercatat.</p>}
    </section>
    <section className="scan-product scan-glass">
      <h1>{product.productName ?? 'Produk Konveksi'} <span>#{product.serialNo}</span></h1>
      <div className="scan-spec">{product.warna}{product.size && <span>Ukuran {product.size}</span>}</div>
    </section>
    <div className="scan-clips">
      {publication === undefined ? <p role="status">Memeriksa video…</p> : videoStages.map(stage => {
        const proof = publication?.proofs.find(item => item.stage === stage);
        if (stage === 'finishing' && !proof) return null;
        return <PublicScanVideo key={stage} stage={stage} proof={proof} productToken={token} />;
      })}
    </div>
    <details className="scan-glass">
      <summary>Detail kode</summary>
      <dl>
        <dt>Kode Konveksi</dt><dd>{product.kodeKonveksi ?? '—'}</dd>
        <dt>Kode Client</dt><dd>{product.kodeClient ?? '—'}</dd>
        <dt>Nomor label</dt><dd>{product.serialNo}</dd>
      </dl>
    </details>
  </div>;
}

type VideoStatus = 'loading' | 'preview' | 'playing' | 'unavailable' | 'cannot-play';

function PublicScanVideo({ stage, proof, productToken }: { stage: CustomerProofStage; proof?: CustomerProof; productToken: string }) {
  const title = videoTitles[stage];
  const [deadline] = useState(() => publicPlaybackDeadline(proof, Date.now()));
  const [status, setStatus] = useState<VideoStatus>(deadline === null ? 'unavailable' : 'loading');
  const [duration, setDuration] = useState<number>();
  const [attempt, setAttempt] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const objectUrl = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (deadline === null) return;
    const expiresAt = deadline;
    const video = videoRef.current;
    const controller = new AbortController();
    let timer: number;
    let timeout: number;
    function stop() {
      controller.abort();
      window.clearTimeout(timer);
      window.clearTimeout(timeout);
      releaseVideo(video, objectUrl);
    }
    function checkDeadline() {
      window.clearTimeout(timer);
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        stop();
        setStatus('unavailable');
      } else timer = window.setTimeout(checkDeadline, Math.min(remaining, 2_147_483_647));
    }
    function leavePage() {
      stop();
      setStatus('unavailable');
    }
    function restorePage(event: PageTransitionEvent) {
      if (event.persisted && Date.now() < expiresAt) {
        setStatus('loading');
        setAttempt(value => value + 1);
      }
    }
    // Decode the initial frame on the same element that receives the tap.
    // The tiny media fragment prompts iOS Safari to paint before playback.
    const start = window.setTimeout(async () => {
      if (!video || controller.signal.aborted) return;
      if (Date.now() >= deadline) return checkDeadline();
      timeout = window.setTimeout(() => {
        controller.abort();
        setStatus('cannot-play');
      }, 30_000);
      const blob = await customerVideoService.video(productToken, stage, controller.signal);
      window.clearTimeout(timeout);
      if (controller.signal.aborted) return;
      if (Date.now() >= deadline) return checkDeadline();
      if (!blob) return setStatus('cannot-play');
      objectUrl.current = URL.createObjectURL(blob);
      video.src = `${objectUrl.current}#t=0.001`;
      // Low Data Mode can defer loadeddata until a user gesture on iOS.
      setStatus('preview');
    }, 100);
    checkDeadline();
    document.addEventListener('visibilitychange', checkDeadline);
    window.addEventListener('pagehide', leavePage);
    window.addEventListener('pageshow', restorePage);
    return () => {
      window.clearTimeout(start);
      document.removeEventListener('visibilitychange', checkDeadline);
      window.removeEventListener('pagehide', leavePage);
      window.removeEventListener('pageshow', restorePage);
      stop();
    };
  }, [deadline, attempt, productToken, stage]);

  function fail() {
    releaseVideo(videoRef.current, objectUrl);
    setStatus(deadline === null || Date.now() >= deadline ? 'unavailable' : 'cannot-play');
  }

  function checkActivePlayback() {
    if (deadline !== null && Date.now() >= deadline) fail();
  }

  function play() {
    const video = videoRef.current;
    if (!video || deadline === null || Date.now() >= deadline) return fail();
    setStatus('playing');
    void video.play().catch(() => { if (objectUrl.current) fail(); });
  }

  return <section aria-label={title}>
    <div className="scan-row">
      <h3>{title}</h3>
      {duration !== undefined && (status === 'preview' || status === 'playing') &&
        <small>{Math.floor(duration / 60)}:{String(duration % 60).padStart(2, '0')}</small>}
    </div>
    {status === 'unavailable' ? <p role="status">Video belum tersedia.</p> : status === 'cannot-play' ? <>
      <p role="status">Video belum dapat diputar.</p>
      <Button type="button" variant="ghost" onClick={() => { setStatus('loading'); setAttempt(value => value + 1); }}>Coba lagi</Button>
    </> : <div className="scan-clip scan-glass">
      <video aria-label={title} ref={videoRef} controls={status === 'playing'} muted playsInline preload="auto"
        disablePictureInPicture disableRemotePlayback controlsList="nodownload noremoteplayback"
        onDurationChange={({ currentTarget }) => {
          if (Number.isFinite(currentTarget.duration)) setDuration(Math.ceil(currentTarget.duration));
        }}
        onError={() => { if (objectUrl.current) fail(); }} onPlay={checkActivePlayback}
        onPlaying={checkActivePlayback} onTimeUpdate={checkActivePlayback} onSeeking={checkActivePlayback} />
      {status === 'loading' && <span role="status">Memuat video…</span>}
      {status === 'preview' && <Button type="button" variant="ghost" className="scan-play" aria-label={`Putar ${title}`} onClick={play} />}
    </div>}
  </section>;
}