import { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Printer } from 'lucide-react';
import qrcode from 'qrcode-generator';
import { Button } from '@/components/ui/button';
import { printableQrPayload, type QrLabelKind } from '@/services/qrLabels';

export type PrintableQrLabel = { title: string; code: string; token: string; kind: QrLabelKind };

// A run-length SVG path keeps the full print sheet compact. Standard four-module quiet zone.
function encodeLabel(item: PrintableQrLabel) {
  const qr = qrcode(0, 'M');
  const { text, mode } = printableQrPayload(item.kind, item.token,
    import.meta.env.VITE_QR_CUSTOMER_READY, import.meta.env.VITE_QR_CUSTOMER_ORIGIN);
  qr.addData(text, mode);
  qr.make();
  const count = qr.getModuleCount();
  let path = '';
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count;) {
      if (!qr.isDark(y, x)) { x++; continue; }
      const start = x;
      while (x < count && qr.isDark(y, x)) x++;
      const width = x - start;
      path += `M${start + 4} ${y + 4}h${width}v1h-${width}z`;
    }
  }
  return { path, extent: count + 8 };
}

type Encoded = ReturnType<typeof encodeLabel>;
function LabelGraphic({ item, encoded }: { item: PrintableQrLabel; encoded: Encoded }) {
  return <div data-qr-printable-label className="flex min-w-0 break-inside-avoid flex-col items-center gap-1 rounded-md border border-slate-200 bg-white p-2 text-center text-slate-950">
    <p className="max-w-full break-words text-xs font-semibold leading-tight">{item.title}</p>
    <svg role="img" aria-label={`QR ${item.code}`} viewBox={`0 0 ${encoded.extent} ${encoded.extent}`} shapeRendering="crispEdges" className="size-20 bg-white">
      <rect width="100%" height="100%" fill="white" />
      <path d={encoded.path} fill="black" />
    </svg>
    <p className="max-w-full break-all text-[11px] font-medium leading-none tracking-wide">{item.code}</p>
  </div>;
}
export function QrPrintableLabel({ item }: { item: PrintableQrLabel }) {
  return <LabelGraphic item={item} encoded={encodeLabel(item)} />;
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
      items.forEach(item => { if (!codes.has(item.token)) codes.set(item.token, encodeLabel(item)); });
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
      <style>{`[data-qr-admin-print] { display: none; } @media print { body:has(> [data-qr-admin-print]) > :not([data-qr-admin-print]) { display: none !important; } body:has(> [data-qr-admin-print]) { overflow: visible !important; padding: 0 !important; } [data-qr-admin-print] { display: block !important; } [data-qr-admin-print] svg { width: 22mm; height: 22mm; } }`}</style>
      <div className="grid grid-cols-3 gap-2" style={{ printColorAdjust: 'exact' }}>
        {sheet.items.map((item, index) => <LabelGraphic item={item} key={index} encoded={sheet.codes.get(item.token)!} />)}
      </div>
    </div>, document.body)}
  </>;
}
