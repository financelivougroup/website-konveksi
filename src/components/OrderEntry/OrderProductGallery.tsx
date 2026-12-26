import { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Search, Shirt, X } from 'lucide-react';

import { BrandBadge } from '@/components/BrandBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { useProductPhotoUrl } from '@/hooks/useProductPhotoUrl';
import { cn } from '@/lib/utils';

export interface OrderProductGalleryItem {
  id: string;
  name: string;
  /** Nama di Sampling; ikut dicari walaupun kartunya memakai nama produksi. */
  sampleName: string;
  brand: string;
  code: string;
  photo: string | null;
  version: number | null;
  attempt: number | null;
}

export interface OrderProductGalleryProps {
  items: OrderProductGalleryItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  disabled?: boolean;
  loading?: boolean;
}

/** Dua kolom × dua baris per halaman, sama seperti panel Pilih Produk. */
const ORDER_PRODUCT_PAGE_SIZE = 4;

/**
 * Label versi/attempt yang benar-benar ada di data. Jangan pernah mengarang
 * V1/AT-1 untuk produk yang belum punya versi atau attempt.
 */
function orderProductVersionLabel(
  item: Pick<OrderProductGalleryItem, 'version' | 'attempt'>,
): string | null {
  const parts: string[] = [];
  if (item.version != null) parts.push(`V${item.version}`);
  if (item.attempt != null) parts.push(`AT-${item.attempt}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function filterOrderProducts(
  items: OrderProductGalleryItem[],
  query: string,
): OrderProductGalleryItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  return items.filter(item =>
    [item.name, item.sampleName, item.brand, item.code].some(value => (value ?? '').toLowerCase().includes(needle)),
  );
}

function orderProductPageCount(total: number, pageSize = ORDER_PRODUCT_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

function orderProductPageSlice(
  items: OrderProductGalleryItem[],
  page: number,
  pageSize = ORDER_PRODUCT_PAGE_SIZE,
): OrderProductGalleryItem[] {
  const pageCount = orderProductPageCount(items.length, pageSize);
  const safePage = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const start = (safePage - 1) * pageSize;
  return items.slice(start, start + pageSize);
}

function ProductPhoto({ path }: { path: string | null }) {
  const url = useProductPhotoUrl(path);
  const [failed, setFailed] = useState(false);

  if (!url || failed) {
    return (
      <div aria-hidden="true" className="absolute inset-0 grid place-items-center text-muted-foreground">
        <Shirt className="size-10" strokeWidth={1.25} />
      </div>
    );
  }

  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="absolute inset-0 size-full object-cover"
    />
  );
}

function ProductCard({
  item,
  selected,
  disabled,
  onSelect,
}: {
  item: OrderProductGalleryItem;
  selected: boolean;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const meta = orderProductVersionLabel(item);

  return (
    <button
      type="button"
      data-order-product-card={item.id}
      data-order-version={meta ?? undefined}
      data-order-brand={item.brand}
      aria-pressed={selected}
      disabled={disabled}
      onClick={() => onSelect(item.id)}
      className={cn(
        'group relative isolate block aspect-[3/4] w-full min-w-0 overflow-hidden rounded-xl bg-slate-200 text-left outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-neutral-900 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60',
        selected ? 'ring-2 ring-neutral-900' : 'ring-1 ring-black/10 hover:ring-black/30',
      )}
    >
      <ProductPhoto key={item.photo ?? 'no-photo'} path={item.photo} />

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 pb-2 pt-10 text-white">
        <div className="truncate text-[13px] font-semibold leading-[17px] sm:text-sm sm:leading-[18px]">
          {item.name}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center justify-between gap-2">
          {meta && (
            <span className="min-w-0 truncate text-[11px] font-medium leading-4 text-white/90">
              {meta}
            </span>
          )}
          <BrandBadge
            brand={item.brand}
            className="ml-auto h-[17px] max-w-[45%] rounded-[4px] border-0 px-1.5 py-0 text-[9px] font-semibold leading-none tracking-normal"
          />
        </div>
      </div>

      {selected && (
        <span
          aria-hidden="true"
          className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-neutral-900 text-white shadow-sm ring-2 ring-white/90"
        >
          <Check className="size-3.5" strokeWidth={3} />
        </span>
      )}
    </button>
  );
}

export function OrderProductGallery({
  items,
  selectedId,
  onSelect,
  disabled = false,
  loading = false,
}: OrderProductGalleryProps) {
  const [query, setQuery] = useState('');
  const [requestedPage, setRequestedPage] = useState(1);

  const filtered = useMemo(() => filterOrderProducts(items, query), [items, query]);
  const pageCount = orderProductPageCount(filtered.length);
  const page = Math.min(requestedPage, pageCount);
  const visibleItems = useMemo(
    () => orderProductPageSlice(filtered, page),
    [filtered, page],
  );

  const goToPage = (next: number) => {
    setRequestedPage(Math.min(Math.max(1, next), pageCount));
  };

  return (
    <div
      data-order-product-gallery=""
      className="flex h-full min-h-0 max-h-[calc(100dvh-8rem)] w-full min-w-0 flex-col overflow-hidden bg-background p-3 sm:p-4"
    >
      <div className="flex shrink-0 items-center justify-between gap-3">
        <h2 className="text-base font-semibold leading-6">Pilih Produk</h2>
        <span className="shrink-0 text-xs text-muted-foreground" aria-live="polite">
          {loading ? '' : `${filtered.length} produk`}
        </span>
      </div>

      <div className="relative mt-3 shrink-0">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Cari produk"
          autoComplete="off"
          maxLength={200}
          disabled={disabled}
          value={query}
          placeholder="Cari produk, client, atau kode..."
          onChange={event => {
            setQuery(event.target.value);
            setRequestedPage(1);
          }}
          className="h-9 rounded-lg pl-9 pr-8 text-sm shadow-none"
        />
        {query && (
          <button
            type="button"
            aria-label="Bersihkan pencarian"
            onClick={() => { setQuery(''); setRequestedPage(1); }}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      <ScrollArea
        type="auto"
        data-order-product-scroll=""
        className="mt-3 min-h-0 flex-1"
      >
        {loading ? (
          <div role="status" aria-busy="true" className="grid w-full grid-cols-2 content-start gap-2 sm:gap-3">
            <span className="sr-only">Memuat produk</span>
            {Array.from({ length: ORDER_PRODUCT_PAGE_SIZE }, (_, index) => <Skeleton key={index} className="aspect-[3/4] w-full rounded-xl" />)}
          </div>
        ) : visibleItems.length > 0 ? (
          <div className="grid w-full grid-cols-2 content-start gap-2 sm:gap-3">
            {visibleItems.map(item => (
              <ProductCard
                key={item.id}
                item={item}
                selected={item.id === selectedId}
                disabled={disabled}
                onSelect={onSelect}
              />
            ))}
          </div>
        ) : (
          <div role="status" className="grid min-h-32 place-items-center px-4 text-center text-sm text-muted-foreground">
            Tidak ada produk yang cocok.
          </div>
        )}
      </ScrollArea>

      {pageCount > 1 && (
        <nav
          data-order-product-pager=""
          aria-label="Navigasi halaman produk"
          className="mt-3 flex shrink-0 flex-wrap items-center justify-center gap-1 border-t pt-3"
        >
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Halaman sebelumnya"
            disabled={disabled || page <= 1}
            onClick={() => goToPage(page - 1)}
            className="size-8 rounded-lg px-0"
          >
            <ChevronLeft className="size-4" />
          </Button>
          {Array.from({ length: pageCount }, (_, index) => index + 1).map(number => (
            <Button
              key={number}
              type="button"
              size="icon"
              variant={number === page ? 'default' : 'outline'}
              aria-label={`Halaman ${number}`}
              aria-current={number === page ? 'page' : undefined}
              disabled={disabled}
              onClick={() => goToPage(number)}
              className={cn(
                'size-8 rounded-lg px-0 text-xs font-semibold',
                number === page && 'bg-neutral-900 text-white hover:bg-neutral-800',
              )}
            >
              {number}
            </Button>
          ))}
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Halaman berikutnya"
            disabled={disabled || page >= pageCount}
            onClick={() => goToPage(page + 1)}
            className="size-8 rounded-lg px-0"
          >
            <ChevronRight className="size-4" />
          </Button>
        </nav>
      )}
    </div>
  );
}
