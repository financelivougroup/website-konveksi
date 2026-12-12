import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { PAGE_SIZES as LIB_PAGE_SIZES, LOG_PAGE_SIZES as LIB_LOG_PAGE_SIZES } from '@/lib/pagination';

/** Ukuran halaman baku grid klien (selain tabel log kecil). */
export const PAGE_SIZES = LIB_PAGE_SIZES;
/** Ukuran halaman tabel log — default tetap 10, pemanggil yang punya state. */
export const LOG_PAGE_SIZES = LIB_LOG_PAGE_SIZES;

export interface PageFooterProps {
  page: number;
  pageSize: number;
  total: number;
  /** Baris yang benar-benar tampil di halaman ini. Default: dihitung dari
   *  page/pageSize/total — cukup untuk grid klien yang sudah diiris pemanggil. */
  loaded?: number;
  /** Satuan baris: "item" / "produk" / kosong untuk teks generik. */
  unit?: string;
  pageSizes?: readonly number[];
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  className?: string;
}

/**
 * Footer paginasi bersama — satu-satunya pola footer di aplikasi, diangkat
 * dari PageFooter PancakeStockPage (‹ nomor halaman › + select "N / page").
 * Left: "Menampilkan X–Y dari N <unit>"; right: ukuran halaman. Nomor halaman
 * dan panah mengandalkan aria-label, bukan teks, supaya tetap ringkas visual.
 */
export function PageFooter({
  page,
  pageSize,
  total,
  loaded,
  unit,
  pageSizes = PAGE_SIZES,
  onPageChange,
  onPageSizeChange,
  className,
}: PageFooterProps) {
  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const safePage = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
  const computedLoaded = loaded ?? (total === 0 ? 0 : Math.min(safePageSize, total - (safePage - 1) * safePageSize));
  const from = total === 0 || computedLoaded === 0 ? 0 : (safePage - 1) * safePageSize + 1;
  const to = computedLoaded === 0 ? 0 : from + computedLoaded - 1;
  const unitSuffix = unit ? ` ${unit}` : '';
  // Ukuran aktif selalu ikut terdaftar supaya select tidak pernah kosong
  // saat pemanggil masih memakai ukuran lama (mis. log 10, Pancake 50/100).
  const sizes = pageSizes.includes(safePageSize) ? pageSizes : [...pageSizes, safePageSize].sort((a, b) => a - b);
  return (
    <div
      data-testid="page-footer"
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-b-md border border-t-0 bg-background px-2 py-1.5',
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[11px] text-muted-foreground" role="status">
          {total === 0
            ? `Tidak ada${unitSuffix}`
            : `Menampilkan ${from.toLocaleString('id-ID')}–${to.toLocaleString('id-ID')} dari ${total.toLocaleString('id-ID')}${unitSuffix}`}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="size-7"
            aria-label="Halaman sebelumnya"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" />
          </Button>
          <span
            data-testid="page-number"
            aria-label={`Halaman ${safePage} dari ${totalPages}`}
            className="flex h-7 min-w-8 items-center justify-center rounded-md border border-input bg-background px-2 text-[12px] tabular-nums"
          >
            {safePage}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="size-7"
            aria-label="Halaman berikutnya"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
          >
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
      {onPageSizeChange && (
        <label className="flex items-center gap-1.5">
          <span className="sr-only">Baris per halaman</span>
          <select
            aria-label="Baris per halaman"
            value={safePageSize}
            onChange={event => onPageSizeChange(Number(event.target.value))}
            className="h-7 rounded-md border border-input bg-background px-1.5 text-[11px] text-foreground"
          >
            {sizes.map(size => (
              <option key={size} value={size}>{size} / page</option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
