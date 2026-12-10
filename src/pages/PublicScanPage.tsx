import { useEffect, useState } from 'react';
import { qrPublicScan } from '@/services/qrPublicScanClient';
import {
  normalizePublicScanToken,
  type PublicScannedProduct,
  type PublicScannedTailor,
} from '@/services/qrPublicScan';
import { tailorLabelDisplayName } from '@/services/qrLabels';
import { publicScanTokenFromPath } from './publicScanRoute';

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

/**
 * Public no-login page opened by the phone's native camera app from a printed
 * label QR (`/scan/{token}`). Read-only identity display only — production
 * recording happens in the app. Both kinds resolve here: product tokens via
 * `qr_public_scan`, tailor tokens via `qr_public_tailor_scan` (see
 * resolvePublicScanAny), so a printed tailor label shows the Penjahit card.
 */
export default function PublicScanPage() {
  const token = normalizePublicScanToken(publicScanTokenFromPath(window.location.pathname) ?? '');
  const [state, setState] = useState<State>(() => (token ? { status: 'loading' } : { status: 'not-found' }));

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    qrPublicScan.resolvePublicScanAny(token).then(
      result => {
        if (cancelled) return;
        setState('kind' in result
          ? { status: 'ok', tailor: result }
          : { status: 'ok', product: result });
      },
      (error: unknown) => { if (!cancelled) setState(messageFor(error)); },
    );
    return () => { cancelled = true; };
  }, [token]);

  return <main lang="id" className="min-h-dvh bg-white px-3 py-4 text-slate-950 [color-scheme:light]">
    <div className="mx-auto w-full max-w-[410px]">
      <section aria-label="Hasil scan label" className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <header className="border-b border-slate-200 px-[18px] py-4">
          <p className="text-xs text-slate-600">Konveksi</p>
          <h1 className="mt-1 text-lg font-extrabold tracking-tight">Label produksi</h1>
        </header>
        <div className="space-y-5 px-[17px] pb-6 pt-[17px]">
          {state.status === 'loading' && <p role="status" className="text-sm text-slate-700">Memeriksa label…</p>}
          {state.status === 'not-found' && <p role="status" className="text-sm text-slate-700">Label tidak ditemukan. Pastikan QR ini adalah label produksi Konveksi.</p>}
          {state.status === 'disabled' && <p role="status" className="text-sm text-slate-700">Scan publik sedang tidak aktif.</p>}
          {state.status === 'unavailable' && <p role="status" className="text-sm text-slate-700">Tidak bisa memeriksa label. Periksa koneksi lalu muat ulang.</p>}
          {state.status === 'ok' && 'product' in state && <ScanResult product={state.product} />}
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
  return <>
    <div className="space-y-1 break-words">
      <h2 className="text-xl font-black">{tailorLabelDisplayName(tailor.tailorId, tailor.name)}</h2>
      <p className="text-xs text-slate-700">Penjahit</p>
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

function ScanResult({ product }: { product: PublicScannedProduct }) {
  const variation = [product.warna, product.size].filter(Boolean).join(' / ');
  return <>
    <div className="space-y-1 break-words">
      <h2 className="text-xl font-black">{product.productName ?? 'Produk Konveksi'}</h2>
      {variation && <p className="text-xs text-slate-700">{variation}{product.brand ? ` · ${product.brand}` : ''}</p>}
      {!variation && product.brand && <p className="text-xs text-slate-700">{product.brand}</p>}
    </div>
    <dl className="space-y-2 text-sm">
      <div className="flex justify-between gap-3">
        <dt className="text-slate-600">Kode Konveksi</dt>
        <dd className="break-words text-right font-semibold">{product.kodeKonveksi ?? '—'}</dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-slate-600">Kode Client</dt>
        <dd className="break-words text-right font-semibold">{product.kodeClient ?? '—'}</dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-slate-600">Nomor label</dt>
        <dd className="text-right font-semibold">{product.serialNo}</dd>
      </div>
    </dl>
    <p className="text-xs text-slate-600">Label produksi Konveksi — halaman ini hanya menampilkan informasi label. Pencatatan produksi dilakukan di aplikasi.</p>
  </>;
}
