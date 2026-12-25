import { useRef, useState, type ReactNode } from 'react';
import { Download, Shirt } from 'lucide-react';
import { BrandBadge } from '@/components/BrandBadge';


export function OrderCardCover({ product, otherName, sizes, brand, children }: {
  product?: string | null;
  /** Nama lain desain yang sama, mis. "Sample: Pleats Pants". */
  otherName?: string | null;
  sizes?: string | null; brand?: string | null; children: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  async function downloadPhoto() {
    const img = frame.current?.querySelector('img:not([hidden])');
    if (!(img instanceof HTMLImageElement) || !img.naturalWidth) return;
    setFailed(false);
    try {
      const result = await fetch(img.currentSrc);
      if (!result.ok) throw new Error();
      const file = await result.blob();
      if (!file.type.startsWith('image/')) throw new Error();
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${(product || 'Produk').replace(/[\\/:*?"<>|]/g, '-')}.${file.type.split('/')[1].replace('jpeg','jpg')}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch { setFailed(true); }
  }
  return <div ref={frame} data-order-cover="" className="relative isolate aspect-[3/4] w-full overflow-hidden rounded-lg bg-slate-200 [&:not(:has(img:not([hidden])))_button]:hidden">
    <div aria-hidden="true" className="absolute inset-0 grid place-items-center text-muted-foreground"><Shirt className="size-10" strokeWidth={1.25} /></div>
    {children}
    <button type="button" aria-label={`Unduh foto ${product || 'produk'}`} className="absolute right-2 top-2 grid size-8 place-items-center rounded-full bg-white/85 text-slate-900 hover:bg-white"
      onKeyDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); void downloadPhoto(); }}>
      <Download className="size-4" strokeWidth={1.75} />
    </button>
    {failed && <span role="alert" className="absolute left-2 top-2 rounded bg-white px-2 py-1 text-xs text-red-700">Unduhan gagal</span>}
    <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-3 pb-2.5 pt-12 text-white">
      <div className="min-w-0 text-left [overflow-wrap:anywhere]">
        <div className="text-sm font-semibold leading-[18px]">{product || '—'}</div>
        {otherName && <div className="mt-0.5 text-[11px] font-normal leading-[14px] text-white/85">{otherName}</div>}
        <div className="mt-0.5 text-xs font-normal leading-4">{sizes || '—'}</div>
      </div>
      <BrandBadge brand={brand} className="h-[17px] max-w-[42%] rounded-[4px] border-0 px-1.5 py-0 text-[9px] font-semibold leading-none tracking-normal" />
    </div>
  </div>;
}
