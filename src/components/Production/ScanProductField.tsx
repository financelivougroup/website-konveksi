import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Camera, CheckCircle2, Loader2, RotateCcw, ScanLine, X } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { openOperatorCamera, qrFrameReader, releaseOperatorCamera } from '@/lib/qrOperatorMedia';
import { T_CODE } from '@/lib/tableStyles';
import { cn } from '@/lib/utils';
import { scanIssueText, type ScannedProduct } from '@/services/qrProductScan';
import { qrProductScan } from '@/services/qrProductScanClient';

export interface ScanProductFieldProps {
  id: string;
  /** Scanned product, or null when the operator clears the scan. */
  onResolved: (product: ScannedProduct | null) => void;
  disabled?: boolean;
  /** Master data still loading: the scanned identity cannot be validated yet. */
  loading?: boolean;
  /** Work Orders that may be recorded on this page; an ineligible scan is refused. */
  eligibleWorkOrderIds?: readonly string[];
  /** Injected in tests; production uses the QR scan RPC service. */
  resolve?: (payload: string) => Promise<ScannedProduct>;
}

type Status = 'idle' | 'scanning' | 'success' | 'error';

const CAMERA_UNAVAILABLE_TEXT = 'Kamera tidak tersedia. Buka halaman ini lewat HTTPS atau pakai scanner Bluetooth.';

export function ScanProductField({
  id,
  onResolved,
  disabled = false,
  loading = false,
  eligibleWorkOrderIds,
  resolve,
}: ScanProductFieldProps) {
  const [value, setValue] = useState('');
  const [product, setProduct] = useState<ScannedProduct | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const operation = useRef(0);
  const cameraVideo = useRef<HTMLVideoElement>(null);
  const cameraStream = useRef<MediaStream | undefined>(undefined);
  const cameraLoop = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cameraEpoch = useRef(0);
  const [cameraOpen, setCameraOpen] = useState(false);

  const busy = disabled || loading;
  const inputId = `${id}-input`;
  const scanning = status === 'scanning';

  useEffect(() => () => {
    operation.current++;
    cameraEpoch.current++;
    clearTimeout(cameraLoop.current);
    releaseOperatorCamera(cameraStream.current);
  }, []);

  // Keep the cursor in the scan box after mount, reset, and failed attempts.
  useEffect(() => {
    if (!busy && status !== 'success') input.current?.focus();
  }, [busy, status]);

  async function submit(payloadOverride?: string) {
    const payload = (payloadOverride ?? value).trim();
    if (!payload || busy || scanning) return;
    const epoch = ++operation.current;
    setStatus('scanning');
    setError('');
    setProduct(null);
    try {
      const scanner = resolve ?? qrProductScan.resolve;
      const scanned = await scanner(payload);
      if (epoch !== operation.current) return;
      if (eligibleWorkOrderIds && !eligibleWorkOrderIds.includes(scanned.workOrderId)) {
        setStatus('error');
        setError(scanIssueText(new Error('QR_SCAN_NOT_ELIGIBLE')));
        setValue('');
        onResolved(null);
        return;
      }
      setProduct(scanned);
      setStatus('success');
      setValue('');
      onResolved(scanned);
    } catch (failure) {
      if (epoch !== operation.current) return;
      setStatus('error');
      setError(scanIssueText(failure));
      setValue('');
      onResolved(null);
    }
  }

  function stopCamera() {
    cameraEpoch.current++;
    clearTimeout(cameraLoop.current);
    releaseOperatorCamera(cameraStream.current);
    cameraStream.current = undefined;
    if (cameraVideo.current) cameraVideo.current.srcObject = null;
    setCameraOpen(false);
  }

  // Browser failure to open/read the camera (QR_CAMERA_UNAVAILABLE when the
  // page is not a secure context, permission denied, or no device) lands here.
  function onCameraUnavailable() {
    stopCamera();
    setStatus('error');
    setError(CAMERA_UNAVAILABLE_TEXT);
  }

  async function startCamera() {
    if (busy || scanning || cameraOpen) return;
    stopCamera();
    setStatus('idle');
    setError('');
    setCameraOpen(true);
    const epoch = ++cameraEpoch.current;
    try {
      const camera = await openOperatorCamera();
      if (epoch !== cameraEpoch.current) { releaseOperatorCamera(camera); return; }
      cameraStream.current = camera;
      if (!cameraVideo.current) throw new Error('QR_CAMERA_UNAVAILABLE');
      cameraVideo.current.srcObject = camera;
      const read = await qrFrameReader();
      if (epoch !== cameraEpoch.current) return;
      const tick = async () => {
        if (epoch !== cameraEpoch.current) return;
        try {
          if (!camera.active) throw new Error('QR_CAMERA_UNAVAILABLE');
          if (cameraVideo.current && cameraVideo.current.readyState >= 2) {
            const scans = await read(cameraVideo.current);
            if (epoch !== cameraEpoch.current) return;
            const payload = scans.find((scan) => scan.trim());
            if (payload) {
              stopCamera();
              setValue(payload);
              void submit(payload);
              return;
            }
          }
          cameraLoop.current = setTimeout(() => void tick(), 175);
        } catch {
          if (epoch === cameraEpoch.current) onCameraUnavailable();
        }
      };
      void tick();
    } catch {
      if (epoch === cameraEpoch.current) onCameraUnavailable();
    }
  }

  function reset() {
    operation.current++;
    stopCamera();
    setStatus('idle');
    setError('');
    setProduct(null);
    setValue('');
    onResolved(null);
  }

  if (status === 'success' && product) {
    const dimensions = [product.warna, product.size].filter(Boolean).join(' / ') || '—';
    return (
      <Card id={id} data-scan-product-result className="min-w-0 space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <p role="status" className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              Label produk berhasil dipindai.
            </p>
            <p className="break-words text-base font-semibold">{product.productName ?? 'Produk'}</p>
            <p className="text-xs text-muted-foreground">{dimensions}{product.brand ? ` · ${product.brand}` : ''}</p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={reset} disabled={disabled}>
            <RotateCcw aria-hidden="true" />Scan ulang
          </Button>
        </div>

        <dl className="grid grid-cols-1 gap-3 rounded-lg bg-muted p-3 text-sm sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Kode Konveksi</dt>
            <dd data-production-code="konveksi" className={cn('overflow-x-auto whitespace-nowrap', T_CODE)}>
              {product.kodeKonveksi ?? '—'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Kode Client</dt>
            <dd data-production-code="client" className={cn('overflow-x-auto whitespace-nowrap', T_CODE)}>
              {product.kodeClient ?? '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Warna / Size</dt>
            <dd className="font-medium">{dimensions}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Label</dt>
            <dd className="font-medium tabular-nums">Lembar {product.serialNo}</dd>
          </div>
        </dl>
      </Card>
    );
  }

  return (
    <div id={id} className="min-w-0 w-full space-y-3" aria-busy={scanning}>
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <Field className="min-w-0 gap-2">
          <FieldLabel htmlFor={inputId}>Scan label produk</FieldLabel>
          <div className="flex items-start gap-2">
            <div className="relative min-w-0 flex-1">
              <ScanLine className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id={inputId}
                ref={input}
                value={value}
                onChange={(event) => {
                  setValue(event.target.value);
                  if (status === 'error') { setStatus('idle'); setError(''); }
                }}
                autoFocus
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="go"
                inputMode="text"
                disabled={busy || scanning}
                placeholder={loading ? 'Memuat data produksi…' : 'Arahkan scanner ke label produk, lalu Enter'}
                aria-describedby={`${inputId}-help`}
                className="h-14 w-full pl-10 text-base"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              className="h-14 shrink-0"
              onClick={() => void startCamera()}
              disabled={busy || scanning || cameraOpen}
            >
              <Camera aria-hidden="true" />Scan pakai kamera
            </Button>
          </div>
          <FieldDescription id={`${inputId}-help`}>
            Tempel atau ketik isi QR bila scanner tidak tersedia. Tidak ada daftar produk manual — entry hanya dari label yang sudah dicetak.
          </FieldDescription>
        </Field>
        <div role="status" aria-live="polite" className="min-h-5 pt-2 text-xs text-muted-foreground">
          {scanning && <span className="inline-flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" aria-hidden="true" />Memeriksa label…</span>}
        </div>
      </form>

      <div className={cn('space-y-2', !cameraOpen && 'hidden')}>
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border bg-muted">
          <video ref={cameraVideo} autoPlay muted playsInline aria-label="Pratinjau kamera scan label produk" className="size-full object-contain" />
        </div>
        <Button type="button" variant="outline" className="w-full" onClick={stopCamera}>
          <X aria-hidden="true" />Tutup kamera
        </Button>
      </div>

      {status === 'error' && (
        <Alert variant="destructive" role="alert">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>Label belum terbaca</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words">{error}</span>
            <Button type="button" size="sm" variant="outline" onClick={reset} disabled={disabled}>
              <RotateCcw aria-hidden="true" />Scan ulang
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
