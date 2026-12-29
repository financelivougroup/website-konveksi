import { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { encodeQrMatrix, printedLabelEncoding, QR_QUIET_MODULES, type QrMatrix } from '@/services/qrLabelGraphic';
import { qrLabelPayload, type QrLabelKind } from '@/services/qrLabels';

export type PrintableQrLabel = {
  bottom?: string;     // second line below the QR (name/product+variation); falls back to code
  code: string;        // human code — bottom fallback + QR aria-label
  token: string;
  kind: QrLabelKind;
};

/** Runtime origin for the native-camera QR URL; null outside a browser. */
function runtimeOrigin(): string | null {
  return typeof window !== 'undefined' && window.location?.origin ? window.location.origin : null;
}

export function encodeQrLabel(item: PrintableQrLabel): QrMatrix {
  const url = printedLabelEncoding(item.kind, item.token, runtimeOrigin());
  return url.graphic === 'qr' ? url.matrix : encodeQrMatrix(qrLabelPayload(item.kind, item.token));
}

function QrOnlyGraphic({ item, matrix }: { item: PrintableQrLabel; matrix: QrMatrix }) {
  const bottom = item.bottom ?? item.code;
  return <div data-barcode-label className="flex min-w-0 break-inside-avoid flex-col items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white p-2 text-center text-slate-950">
    <svg data-label-qr role="img" aria-label={`QR ${item.code}`} viewBox={`0 0 ${matrix.extent} ${matrix.extent}`} shapeRendering="crispEdges" className="size-20 shrink-0 bg-white">
      <rect width="100%" height="100%" fill="white" />
      <path d={matrix.path} fill="black" />
    </svg>
    <p className="max-w-full break-words text-xs font-bold leading-tight">{bottom}</p>
  </div>;
}

// Tiga titik printer thermal 203 dpi per modul, supaya tepi modul tidak jatuh di tengah titik.
const THERMAL_MODULE_MM = 0.375;

/** Stiker produk 50 × 20 mm: QR di kiri, nama dan variasi di kanan. */
function ThermalProductLabel({ item, matrix }: { item: PrintableQrLabel; matrix: QrMatrix }) {
  const [product, variation] = (item.bottom ?? item.code).split(' | ');
  const side = `${matrix.extent * THERMAL_MODULE_MM}mm`;
  return <div data-barcode-label className="flex h-[20mm] w-[50mm] items-center gap-[1mm] overflow-hidden bg-white pl-[1mm] pr-[2mm] text-[8.5pt] font-bold leading-[1.15] text-black">
    <svg data-label-qr role="img" aria-label={`QR ${item.code}`} viewBox={`0 0 ${matrix.extent} ${matrix.extent}`} shapeRendering="crispEdges" className="shrink-0" style={{ width: side, height: side }}>
      <rect width="100%" height="100%" fill="white" />
      <path d={matrix.path} fill="black" />
    </svg>
    <div className="min-w-0 flex-1 break-words">
      <p className="line-clamp-3">{product}</p>
      {variation && <p className="mt-[0.8mm] line-clamp-2">{variation}</p>}
    </div>
  </div>;
}

function LabelGraphic({ item }: { item: PrintableQrLabel }) {
  // QR-only in every environment: browser renders the runtime-origin /scan URL;
  // without window (tests/SSR) the internal KONVEKSI payload is QR-encoded
  // instead — the label never renders a bar/strip graphic.
  const origin = runtimeOrigin();
  const Graphic = item.kind === 'product' ? ThermalProductLabel : QrOnlyGraphic;
  if (origin) {
    const url = printedLabelEncoding(item.kind, item.token, origin);
    if (url.graphic === 'qr') return <Graphic item={item} matrix={url.matrix} />;
  }
  return <Graphic item={item} matrix={encodeQrMatrix(qrLabelPayload(item.kind, item.token))} />;
}

export function QrPrintableLabel({ item }: { item: PrintableQrLabel }) {
  if (item.kind !== 'product') return <LabelGraphic item={item} />;
  return <div className="w-fit overflow-hidden rounded-md border border-slate-200"><LabelGraphic item={item} /></div>;
}

export function QrPrintButton({ children, prepare, disabled = false, onError }: {
  children: string;
  prepare: () => Promise<PrintableQrLabel[]>;
  disabled?: boolean;
  onError: (error: unknown) => void;
}) {
  const [sheet, setSheet] = useState<PrintableQrLabel[] | null>(null);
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
      flushSync(() => setSheet(items));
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
      <style>{`[data-qr-admin-print] { display: none; } @media print { body:has(> [data-qr-admin-print]) > :not([data-qr-admin-print]) { display: none !important; } body:has(> [data-qr-admin-print]) { overflow: visible !important; padding: 0 !important; } [data-qr-admin-print] { display: block !important; } [data-qr-admin-print] svg.size-20[data-label-qr] { width: auto !important; max-width: none !important; height: 12mm !important; aspect-ratio: 1 / 1; } }`}</style>
      {sheet.every(item => item.kind === 'product') && <style media="print">{`
        @page { size: 50mm 20mm; margin: 0; }
        [data-qr-admin-print] > div { display: block; }
        [data-qr-admin-print] [data-barcode-label] + [data-barcode-label] { break-before: page; }
      `}</style>}
      <div className="grid grid-cols-3 gap-2" style={{ printColorAdjust: 'exact' }}>
        {sheet.map((item, index) => <LabelGraphic item={item} key={index} />)}
      </div>
    </div>, document.body)}
  </>;
}

export { QR_QUIET_MODULES };
