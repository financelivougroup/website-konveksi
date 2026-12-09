import { useEffect, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';

// Standard Code 39 narrow/wide masks, ordered by the symbol alphabet.
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*';
const masks = [
  0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064,
  0x109, 0x049, 0x148, 0x019, 0x118, 0x058, 0x00d, 0x10c, 0x04c, 0x01c,
  0x103, 0x043, 0x142, 0x013, 0x112, 0x052, 0x007, 0x106, 0x046, 0x016,
  0x181, 0x0c1, 0x1c0, 0x091, 0x190, 0x0d0, 0x085, 0x184, 0x0c4, 0x0a8,
  0x0a2, 0x08a, 0x02a, 0x094,
];

export function QrAdminLabel({ title, code }: { title: string; code: string }) {
  let x = 10;
  const paths: string[] = [];
  const supported = /^[0-9A-Z. $/+%-]+$/.test(code);
  if (supported) {
    for (const symbol of `*${code}*`) {
      const mask = masks[alphabet.indexOf(symbol)];
      for (let i = 0; i < 9; i++) {
        const width = (mask & (1 << (8 - i))) !== 0 ? 3 : 1;
        if (i % 2 === 0) paths.push(`M${x} 0h${width}v28h-${width}z`);
        x += width;
      }
      x += 1;
    }
  }
  return <div data-qr-admin-label className="flex min-w-0 break-inside-avoid flex-col items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-2 text-center text-slate-950">
    <p className="max-w-full break-words text-xs font-semibold leading-tight">{title}</p>
    {supported && <svg aria-hidden="true" viewBox={`0 0 ${x + 9} 28`} shapeRendering="crispEdges" preserveAspectRatio="none" className="h-7 w-full max-w-48 text-black"><path d={paths.join('')} fill="currentColor" /></svg>}
    <p className="max-w-full break-all text-[11px] font-medium leading-none tracking-wide">{code}</p>
  </div>;
}

export function QrLabelPrintButton({ children, labels, count, onPrint, className }: {
  children: string;
  labels: (index: number) => { title: string; code: string };
  count: number;
  onPrint?: () => void;
  className?: string;
}) {
  const [sheet, setSheet] = useState<ReturnType<typeof labels>[] | null>(null);
  useEffect(() => {
    if (!sheet) return;
    const clear = () => setSheet(null);
    window.addEventListener('afterprint', clear, { once: true });
    return () => window.removeEventListener('afterprint', clear);
  }, [sheet]);

  function print() {
    if (!count) return;
    const next = Array.from({ length: count }, (_, index) => labels(index));
    // A synchronous render gives native print the full sheet on this same click.
    flushSync(() => setSheet(next));
    onPrint?.();
    window.print();
  }

  return <>
    <Button type="button" size="sm" variant="outline" disabled={count === 0} className={className} onClick={print}><Printer aria-hidden="true" />{children}</Button>
    {sheet && createPortal(<div data-qr-admin-print>
      <style>{`[data-qr-admin-print] { display: none; } @media print { body:has(> [data-qr-admin-print]) > :not([data-qr-admin-print]) { display: none !important; } body:has(> [data-qr-admin-print]) { overflow: visible !important; padding: 0 !important; } [data-qr-admin-print] { display: block !important; } }`}</style>
      <div className="grid grid-cols-3 gap-2" style={{ printColorAdjust: 'exact' }}>
        {sheet.map(({ title, code }, i) => <QrAdminLabel key={i} title={title} code={code} />)}
      </div>
    </div>, document.body)}
  </>;
}
