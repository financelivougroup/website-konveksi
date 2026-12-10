import { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { code128Widths } from '@/services/code128';
import { encodeQrMatrix, printedLabelEncoding, QR_QUIET_MODULES, type QrMatrix } from '@/services/qrLabelGraphic';
import { qrLabelPayload, type QrLabelKind } from '@/services/qrLabels';

export type PrintableQrLabel = {
  title: string;       // top printed line (e.g. 'Penjahit' / 'Produk')
  bottom?: string;     // optional second line below the graphic (name/product+variation)
  code: string;        // legacy human code — printed small only when bottom is absent
  token: string;
  kind: QrLabelKind;
};

export const CODE128_QUIET_MODULES = 10;

type Encoded = { path: string; extent: number };

export function encodeBarcodeLabel(item: PrintableQrLabel, text?: string): Encoded {
  const widths = code128Widths(text ?? qrLabelPayload(item.kind, item.token));
  let path = '';
  let x = CODE128_QUIET_MODULES;
  widths.forEach((width, index) => {
    if (index % 2 === 0) path += `M${x} 0h${width}v1h-${width}z`;
    x += width;
  });
  return { path, extent: x + CODE128_QUIET_MODULES };
}

/** Runtime origin for the native-camera QR URL; null outside a browser. */
function runtimeOrigin(): string | null {
  return typeof window !== 'undefined' && window.location?.origin ? window.location.origin : null;
}

export function encodeQrLabel(item: PrintableQrLabel): QrMatrix {
  const url = printedLabelEncoding(item.kind, item.token, runtimeOrigin());
  return url.graphic === 'qr' ? url.matrix : encodeQrMatrix(qrLabelPayload(item.kind, item.token));
}

function DualCodeGraphic({ item, matrix, url }: { item: PrintableQrLabel; matrix: QrMatrix; url: string }) {
  const bottom = item.bottom ?? item.code;
  const barcode = encodeBarcodeLabel(item, url);
  return <div data-barcode-label className="flex min-w-0 break-inside-avoid flex-col justify-center gap-1.5 rounded-md border border-slate-200 bg-white p-2 text-center text-slate-950">
    <p className="max-w-full break-words text-xs font-bold leading-tight">{item.title}</p>
    <div className="flex min-w-0 items-center gap-2">
      <div className="min-w-0 flex-1">
        <svg data-label-code128 role="img" aria-label={`Barcode ${item.code}`} viewBox={`0 0 ${barcode.extent} 60`} preserveAspectRatio="none" shapeRendering="crispEdges" className="h-16 w-full min-w-0 bg-white">
          <rect width="100%" height="100%" fill="white" />
          <path d={barcode.path} fill="black" transform="scale(1 60)" />
        </svg>
      </div>
      <svg data-label-qr role="img" aria-label={`QR ${item.code}`} viewBox={`0 0 ${matrix.extent} ${matrix.extent}`} shapeRendering="crispEdges" className="size-20 shrink-0 bg-white">
        <rect width="100%" height="100%" fill="white" />
        <path d={matrix.path} fill="black" />
      </svg>
    </div>
    <p className="max-w-full break-words text-xs font-bold leading-tight">{bottom}</p>
  </div>;
}

function BarcodeGraphic({ item, encoded }: { item: PrintableQrLabel; encoded: Encoded }) {
  const bottom = item.bottom ?? item.code;
  return <div data-barcode-label className="flex min-w-0 break-inside-avoid flex-col items-center justify-center gap-1 rounded-md border border-slate-200 bg-white p-2 text-center text-slate-950">
    <p className="max-w-full break-words text-xs font-bold leading-tight">{item.title}</p>
    <svg role="img" aria-label={`Barcode ${item.code}`} viewBox={`0 0 ${encoded.extent} 60`} preserveAspectRatio="none" shapeRendering="crispEdges" className="h-12 w-full max-w-full bg-white">
      <rect width="100%" height="100%" fill="white" />
      <path d={encoded.path} fill="black" transform="scale(1 60)" />
    </svg>
    <p className="max-w-full break-words text-xs font-bold leading-tight">{bottom}</p>
  </div>;
}

function LabelGraphic({ item, encoded }: { item: PrintableQrLabel; encoded: Encoded }) {
  // Browser: dual code — Code-128 left + square QR right, both encoding the
  // runtime-origin /scan URL. No window (tests/SSR): Code-128 fallback with
  // the internal KONVEKSI payload.
  const origin = runtimeOrigin();
  if (origin) {
    const url = printedLabelEncoding(item.kind, item.token, origin);
    if (url.graphic === 'qr') return <DualCodeGraphic item={item} matrix={url.matrix} url={url.url} />;
  }
  return <BarcodeGraphic item={item} encoded={encoded} />;
}

export function QrPrintableLabel({ item }: { item: PrintableQrLabel }) {
  return <LabelGraphic item={item} encoded={encodeBarcodeLabel(item)} />;
}

export function QrPrintButton({ children, prepare, disabled = false, onError }: {
  children: string;
  prepare: () => Promise<PrintableQrLabel[]>;
  disabled?: boolean;
  onError: (error: unknown) => void;
}) {
  const [sheet, setSheet] = useState<{ items: PrintableQrLabel[]; codes: Map<string, Encoded> } | null>(null);
  const [loading, setLoading] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!sheet) return;
    const clear = () => setSheet(null);
    window.addEventListener('afterprint', clear, { once: true });
    return () => window.removeEventListener('afterprint', clear);
  }, [sheet]);

  async function print() {
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const items = await prepare();
      if (!mounted.current || !items.length) return;
      const codes = new Map<string, Encoded>();
      items.forEach(item => { if (!codes.has(item.token)) codes.set(item.token, encodeBarcodeLabel(item)); });
      flushSync(() => setSheet({ items, codes }));
      window.print();
    } catch (error) {
      if (mounted.current) { setSheet(null); onError(error); }
    } finally {
      inFlight.current = false;
      if (mounted.current) setLoading(false);
    }
  }

  return <>
    <Button type="button" size="sm" variant="outline" disabled={disabled || loading} onClick={() => void print()}>
      <Printer aria-hidden="true" />{loading ? 'Menyiapkan cetak…' : children}
    </Button>
    {sheet && createPortal(<div data-qr-admin-print>
      <style>{`[data-qr-admin-print] { display: none; } @media print { body:has(> [data-qr-admin-print]) > :not([data-qr-admin-print]) { display: none !important; } body:has(> [data-qr-admin-print]) { overflow: visible !important; padding: 0 !important; } [data-qr-admin-print] { display: block !important; } [data-qr-admin-print] svg[data-label-code128] { width: 100% !important; max-width: 100% !important; height: 12mm !important; } [data-qr-admin-print] svg[data-label-qr] { width: auto !important; max-width: none !important; height: 12mm !important; aspect-ratio: 1 / 1; } [data-qr-admin-print] svg { width: 100% !important; max-width: 100% !important; height: 12mm !important; } [data-qr-admin-print] svg[viewBox^="0 0"]:not([data-label-code128]):not([data-label-qr]) { aspect-ratio: 1 / 1; height: auto !important; } }`}</style>
      <div className="grid grid-cols-3 gap-2" style={{ printColorAdjust: 'exact' }}>
        {sheet.items.map((item, index) => <LabelGraphic item={item} key={index} encoded={sheet.codes.get(item.token)!} />)}
      </div>
    </div>, document.body)}
  </>;
}

export { QR_QUIET_MODULES };
