import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, RotateCcw, ScanLine } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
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

  const busy = disabled || loading;
  const inputId = `${id}-input`;
  const scanning = status === 'scanning';

  useEffect(() => () => { operation.current++; }, []);

  // Keep the cursor in the scan box after mount, reset, and failed attempts.
  useEffect(() => {
    if (!busy && status !== 'success') input.current?.focus();
  }, [busy, status]);

  async function submit() {
    const payload = value.trim();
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

  function reset() {
    operation.current++;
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
          <div className="relative">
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
          <FieldDescription id={`${inputId}-help`}>
            Tempel atau ketik isi QR bila scanner tidak tersedia. Tidak ada daftar produk manual — entry hanya dari label yang sudah dicetak.
          </FieldDescription>
        </Field>
        <div role="status" aria-live="polite" className="min-h-5 pt-2 text-xs text-muted-foreground">
          {scanning && <span className="inline-flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" aria-hidden="true" />Memeriksa label…</span>}
        </div>
      </form>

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
