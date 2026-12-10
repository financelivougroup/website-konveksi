import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { ContactAvatar } from '@/components/Contact/ContactAvatar';
import { Button } from '@/components/ui/button';
import { createQrCustomerService, type CustomerAvatar, type CustomerProofStage } from '@/services/qrCustomer';
import { qrPublicScan } from '@/services/qrPublicScanClient';
import {
  normalizePublicScanToken,
  type PublicScannedProduct,
  type PublicScannedTailor,
  type PublicVideoMeta,
} from '@/services/qrPublicScan';
import { tailorLabelDisplayName } from '@/services/qrLabels';
import { publicScanTokenFromPath } from './publicScanRoute';

// Worker playback is attempted exactly like QrCustomerPage ships it: the same
// service, endpoints, deadline and blob/object-URL handling. When the worker
// feature is off (the current live state) the call returns null and the section
// honestly says the video cannot be played yet — playback is never faked.
const customerVideoService = createQrCustomerService(import.meta.env.VITE_R2_SIGN_ENDPOINT ?? '');
const videoTitles: Record<CustomerProofStage, string> = { sewing: 'Video selesai jahit', finishing: 'Video finishing' };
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
 * scans: Konveksi header, tailor identity, product identity, sewing video,
 * finishing video. Tailor-only scans show the tailor identity only.
 */
export default function PublicScanPage() {
  const token = normalizePublicScanToken(publicScanTokenFromPath(window.location.pathname) ?? '');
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
          {state.status === 'ok' && 'product' in state && <ScanResult product={state.product} token={token ?? ''} />}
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

function TailorResult({ tailor }: { tailor: PublicScannedTailor }) {
  const displayName = tailorLabelDisplayName(tailor.tailorId, tailor.name);
  return <>
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
      {tailor.avatarKey && <ContactAvatar className="size-16 shrink-0 min-[380px]:size-[76px]" name={displayName} avatar={avatars[tailor.avatarKey]} />}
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
    <p className="text-xs text-slate-600">Label produksi Konveksi — halaman ini hanya menampilkan informasi label. Pencatatan produksi dilakukan di aplikasi.</p>
  </>;
}

function ScanResult({ product, token }: { product: PublicScannedProduct; token: string }) {
  const hasTailor = Boolean(product.tailorName?.trim());
  const variationBits = [
    product.warna || null,
    product.size ? `Size ${product.size}` : null,
    `pcs ke-${product.serialNo}`,
  ].filter(Boolean);
  return <>
    {hasTailor ? (
      <div className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
        {product.avatarKey && (
          <ContactAvatar
            className="size-16 shrink-0 min-[380px]:size-[76px]"
            name={tailorLabelDisplayName(product.tailorId ?? 0, product.tailorName ?? '')}
            avatar={avatars[product.avatarKey]}
          />
        )}
        <div className="min-w-0 break-words">
          <p className="text-xs text-slate-600">Dijahit oleh</p>
          <p className="font-bold">{tailorLabelDisplayName(product.tailorId ?? 0, product.tailorName ?? '')}</p>
          {product.avatarKey && <p className="mt-1 text-xs text-slate-600">Ilustrasi profil penjahit.</p>}
          {product.joinDate && <p className="mt-1 text-xs text-slate-600">Mulai bekerja {formatJoinDate(product.joinDate)}</p>}
        </div>
      </div>
    ) : (
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <p className="text-xs text-slate-600">Dijahit oleh</p>
        <p className="mt-1 text-sm text-slate-700">Penjahit belum tercatat.</p>
      </div>
    )}
    <div className="space-y-1 break-words">
      <h2 className="text-xl font-black">{product.productName ?? 'Produk Konveksi'}</h2>
      <p className="text-xs text-slate-700">{variationBits.join(' · ')}{product.brand ? ` · ${product.brand}` : ''}</p>
    </div>
    <dl className="space-y-1 text-xs text-slate-600">
      <div className="flex justify-between gap-3">
        <dt>Kode Konveksi</dt>
        <dd className="break-words text-right">{product.kodeKonveksi ?? '—'}</dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt>Kode Client</dt>
        <dd className="break-words text-right">{product.kodeClient ?? '—'}</dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt>Nomor label</dt>
        <dd className="text-right">{product.serialNo}</dd>
      </div>
    </dl>
    {videoStages.map(stage => (
      <PublicScanVideo key={stage} stage={stage} meta={product.videos?.[stage]} productToken={token} />
    ))}
    <p className="text-xs text-slate-600">Label produksi Konveksi — halaman ini hanya menampilkan informasi label. Pencatatan produksi dilakukan di aplikasi.</p>
  </>;
}

type VideoStatus = 'idle' | 'loading' | 'playing' | 'unavailable' | 'cannot-play';

function PublicScanVideo({ stage, meta, productToken }: { stage: CustomerProofStage; meta?: PublicVideoMeta; productToken: string }) {
  const title = videoTitles[stage];
  // Playback deadline only exists when the detail RPC reports a real
  // publication expiry; without one there is nothing to expire against.
  const deadline = meta?.expiresAt ? Date.parse(meta.expiresAt) : Number.NaN;
  const hasDeadline = Number.isFinite(deadline);
  const [status, setStatus] = useState<VideoStatus>(() =>
    meta?.state === 'available' && (!hasDeadline || Date.now() < deadline) ? 'idle' : 'unavailable',
  );
  const [source, setSource] = useState<string>();
  const videoRef = useRef<HTMLVideoElement>(null);
  const inFlight = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);

  // Synchronous cleanup pauses the element before React detaches it on route changes.
  useLayoutEffect(() => {
    let timer: number;
    function checkDeadline() {
      window.clearTimeout(timer);
      if (!hasDeadline) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) stopPlayback(true);
      else timer = window.setTimeout(checkDeadline, Math.min(remaining, 2_147_483_647));
    }
    function stopPlayback(expired: boolean) {
      inFlight.current?.abort();
      inFlight.current = null;
      release();
      setSource(undefined);
      setStatus(previous => expired || previous === 'unavailable' ? 'unavailable' : 'idle');
    }
    function leavePage() { stopPlayback(hasDeadline && Date.now() >= deadline); }
    function release() { releaseVideo(videoRef.current, objectUrl); }
    if (hasDeadline) timer = window.setTimeout(checkDeadline, Math.max(0, Math.min(deadline - Date.now(), 2_147_483_647)));
    window.addEventListener('pagehide', leavePage);
    return () => {
      if (hasDeadline) window.clearTimeout(timer);
      window.removeEventListener('pagehide', leavePage);
      inFlight.current?.abort();
      inFlight.current = null;
      release();
    };
  }, [deadline, hasDeadline]);

  function fail() {
    releaseVideo(videoRef.current, objectUrl);
    setSource(undefined);
    setStatus(hasDeadline && Date.now() >= deadline ? 'unavailable' : 'cannot-play');
  }

  async function play() {
    if (status !== 'idle' || inFlight.current || objectUrl.current) return;
    if (meta?.state !== 'available' || (hasDeadline && Date.now() >= deadline)) return fail();
    const controller = new AbortController();
    inFlight.current = controller;
    setStatus('loading');
    const video = await customerVideoService.video(productToken, stage, AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]));
    if (inFlight.current !== controller) return;
    inFlight.current = null;
    // Worker playback disabled/absent returns null: say so honestly instead
    // of pretending the video played.
    if (!video || (hasDeadline && Date.now() >= deadline)) return fail();
    objectUrl.current = URL.createObjectURL(video);
    setSource(objectUrl.current);
    setStatus('playing');
  }

  function checkActivePlayback() { if (hasDeadline && Date.now() >= deadline) fail(); }

  return <section aria-label={title} className="space-y-2.5">
    <h3 className="text-sm font-bold">{title}</h3>
    {source ? (
      <video aria-label={title} className="aspect-video w-full rounded-xl border border-slate-200 bg-black object-contain" ref={videoRef} src={source} controls autoPlay playsInline preload="none" disablePictureInPicture disableRemotePlayback controlsList="nodownload noremoteplayback" onError={fail} onPlay={checkActivePlayback} onPlaying={checkActivePlayback} onTimeUpdate={checkActivePlayback} onSeeking={checkActivePlayback} />
    ) : status === 'unavailable' ? (
      <div role="status" className="grid aspect-video place-items-center rounded-xl border border-slate-200 bg-white px-4 text-center text-sm text-slate-700">Video belum tersedia.</div>
    ) : status === 'cannot-play' ? (
      <div role="status" className="grid aspect-video place-items-center rounded-xl border border-slate-200 bg-white px-4 text-center text-sm text-slate-700">Video belum dapat diputar.</div>
    ) : (
      <Button type="button" variant="ghost" disabled={status === 'loading'} className="flex aspect-video h-auto w-full flex-col justify-center gap-2 whitespace-normal rounded-xl border border-slate-300 bg-white px-3 text-center text-sm text-slate-950 hover:border-slate-500 hover:bg-white hover:text-slate-950 focus-visible:ring-slate-600" onClick={() => void play()}>
        {status !== 'loading' && <Play className="size-5 fill-current text-slate-950" aria-hidden="true" />}
        {status === 'loading' ? 'Memuat video…' : `Putar video ${stage === 'sewing' ? 'selesai jahit' : 'finishing'}`}
      </Button>
    )}
  </section>;
}
