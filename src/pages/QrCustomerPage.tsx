import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { useLocation } from 'react-router';
import { ContactAvatar } from '@/components/Contact/ContactAvatar';
import { Button } from '@/components/ui/button';
import { createQrCustomerService, readQrCustomerFragment, type CustomerAvatar, type CustomerProof, type CustomerProjection, type CustomerQr, type CustomerTailor } from '@/services/qrCustomer';

const service = createQrCustomerService(import.meta.env.VITE_R2_SIGN_ENDPOINT ?? '');
const titles = { sewing: 'Video selesai jahit', finishing: 'Video finishing' } as const;
const avatars: Record<CustomerAvatar, number> = { jingga: 0, hijau: 1, biru: 2, ungu: 3 };
const unavailable = 'Informasi tidak tersedia.';
const videoUnavailable = 'Video tidak tersedia.';

function TailorDisplay({ tailor, product }: { tailor: CustomerTailor; product: boolean }) {
  return <div className="flex min-h-28 min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
    {tailor.avatarKey && <ContactAvatar className="size-16 shrink-0 min-[380px]:size-[76px]" name={tailor.alias ?? 'ilustrasi penjahit'} avatar={avatars[tailor.avatarKey]} />}
    <div className="min-w-0 break-words">
      <p className="text-xs text-slate-600">{product ? 'Dijahit oleh' : 'Identitas penjahit'}</p>
      {tailor.alias && <p className="font-bold">{tailor.alias}</p>}
      {tailor.avatarKey && <p className="mt-1 text-xs text-slate-600">Ilustrasi profil penjahit.</p>}
    </div>
  </div>;
}

function CustomerVideo({ proof, productToken }: { proof: CustomerProof; productToken: string }) {
  const deadline = Date.parse(proof.expiresAt);
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'unavailable'>(() => (
    proof.state === 'published' && proof.playback === 'available' && Date.now() < deadline ? 'idle' : 'unavailable'
  ));
  const [source, setSource] = useState<string>();
  const videoRef = useRef<HTMLVideoElement>(null);
  const inFlight = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);

  // Synchronous cleanup pauses the element before React detaches it on route changes.
  useLayoutEffect(() => {
    let timer: number;
    function checkDeadline() {
      window.clearTimeout(timer);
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
    function leavePage() { stopPlayback(Date.now() >= deadline); }
    function release() { releaseVideo(videoRef.current, objectUrl); }
    // Check again after browser timer throttling or a return from bfcache.
    timer = window.setTimeout(checkDeadline, Math.max(0, Math.min(deadline - Date.now(), 2_147_483_647)));
    window.addEventListener('pagehide', leavePage);
    window.addEventListener('pageshow', checkDeadline);
    document.addEventListener('visibilitychange', checkDeadline);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', leavePage);
      window.removeEventListener('pageshow', checkDeadline);
      document.removeEventListener('visibilitychange', checkDeadline);
      inFlight.current?.abort();
      inFlight.current = null;
      release();
    };
  }, [deadline]);

  function fail() {
    releaseVideo(videoRef.current, objectUrl);
    setSource(undefined);
    setStatus('unavailable');
  }

  async function play() {
    if (status !== 'idle' || inFlight.current || objectUrl.current) return;
    if (proof.state !== 'published' || proof.playback !== 'available' || Date.now() >= deadline) return fail();
    const controller = new AbortController();
    inFlight.current = controller;
    setStatus('loading');
    const video = await service.video(productToken, proof.stage, AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]));
    if (inFlight.current !== controller) return;
    inFlight.current = null;
    if (!video || Date.now() >= deadline) return fail();
    objectUrl.current = URL.createObjectURL(video);
    setSource(objectUrl.current);
    setStatus('playing');
  }

  function checkActivePlayback() { if (Date.now() >= deadline) fail(); }
  const title = titles[proof.stage];
  return <section aria-label={title} className="space-y-2.5">
    <h3 className="text-sm font-bold">{title}</h3>
    {source ? <video aria-label={title} className="aspect-video w-full rounded-xl border border-slate-200 bg-black object-contain" ref={videoRef} src={source} controls autoPlay playsInline preload="none" disablePictureInPicture disableRemotePlayback controlsList="nodownload noremoteplayback" onError={fail} onPlay={checkActivePlayback} onPlaying={checkActivePlayback} onTimeUpdate={checkActivePlayback} onSeeking={checkActivePlayback} />
      : status === 'unavailable' ? <div role="status" className="grid aspect-video place-items-center rounded-xl border border-slate-200 bg-white px-4 text-center text-sm text-slate-700">{videoUnavailable}</div>
      : <Button type="button" variant="ghost" disabled={status === 'loading'} className="flex aspect-video h-auto w-full flex-col justify-center gap-2 whitespace-normal rounded-xl border border-slate-300 bg-white px-3 text-center text-sm text-slate-950 hover:border-slate-500 hover:bg-white hover:text-slate-950 focus-visible:ring-slate-600" onClick={() => void play()}>
        {status !== 'loading' && <Play className="size-5 fill-current text-emerald-800" aria-hidden="true" />}
        {status === 'loading' ? 'Memuat video…' : `Putar ${title.toLowerCase()}`}
      </Button>}
  </section>;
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

function CustomerLookup({ scan }: { scan: CustomerQr }) {
  const [projection, setProjection] = useState<CustomerProjection | null>();
  const { productToken, tailorToken } = scan;
  useEffect(() => {
    const controller = new AbortController();
    // Skip a request if this mount was cleaned up before its lookup could start.
    queueMicrotask(async () => {
      if (controller.signal.aborted) return;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
      const result = await service.lookup(productToken !== undefined ? { productToken } : { tailorToken }, signal);
      if (!controller.signal.aborted) setProjection(result);
    });
    return () => controller.abort();
  }, [productToken, tailorToken]);

  if (projection === undefined) return <p role="status" className="text-sm text-slate-700">Memuat informasi…</p>;
  if (!projection) return <p role="status" className="text-sm text-slate-700">{unavailable}</p>;
  return <>
    {projection.tailor && <TailorDisplay tailor={projection.tailor} product={projection.kind === 'product'} />}
    {projection.kind === 'tailor' ? <p className="text-sm text-slate-700">Scan QR produk untuk melihat detail barang. QR penjahit tidak menunjuk ke satu produk.</p> : <>
      <div className="space-y-1 break-words">
        <h2 className="text-xl font-black">{projection.product}</h2>
        {(projection.color || projection.size) && <p className="text-xs text-slate-700">{[projection.color, projection.size ? `Size ${projection.size}` : null].filter(Boolean).join(' · ')}</p>}
      </div>
      {productToken && projection.proofs.map(proof => <CustomerVideo key={proof.stage} proof={proof} productToken={productToken} />)}
    </>}
  </>;
}

export default function QrCustomerPage() {
  const { hash } = useLocation();
  const scan = readQrCustomerFragment(hash);
  return <main lang="id" className="min-h-dvh bg-white px-3 py-4 text-slate-950 [color-scheme:light]">
    <div className="mx-auto w-full max-w-[410px]">
      <section aria-label="Layar pelanggan" className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <header className="border-b border-slate-200 px-[18px] py-4">
          <p className="text-xs text-slate-600">Konveksi</p>
          <h1 className="mt-1 text-lg font-extrabold tracking-tight">Dicek dan dijahit dengan teliti</h1>
        </header>
        <div className="space-y-5 px-[17px] pb-6 pt-[17px]">
          {scan ? <CustomerLookup key={hash} scan={scan} /> : <p role="status" className="text-sm text-slate-700">{unavailable}</p>}
        </div>
      </section>
    </div>
  </main>;
}
