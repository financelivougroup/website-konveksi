import type { ReactNode } from 'react';
import { stockTag, type VariantInfo } from '@/lib/sewingRecommendation';
import { softBadgeClass } from '@/lib/tableStyles';

export function StockCell({ item }: { item: Pick<VariantInfo, 'stock' | 'firstStock'> }) {
  const tag = stockTag(item);
  return (
    <span className="inline-flex items-center gap-2 tabular-nums">
      {item.stock}
      {tag && <span className={softBadgeClass(tag.tone)}>{tag.label}</span>}
    </span>
  );
}

/** Satu varian di HP: pengganti baris tabel yang terlalu lebar untuk layarnya. */
export function VariantLine({ item, lead, aside, children }: { item: VariantInfo; lead?: ReactNode; aside?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      {lead}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 break-words text-foreground">
            <p className="text-[14px] font-medium leading-5">{item.product}</p>
            <p className="text-[13px] leading-[18px]">{item.color} · {item.size}</p>
          </div>
          {aside}
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[12px] leading-5 text-muted-foreground">
          <span>{item.batch}</span><span aria-hidden="true">·</span><span>Stok</span><StockCell item={item} />
        </p>
        {children}
      </div>
    </div>
  );
}
