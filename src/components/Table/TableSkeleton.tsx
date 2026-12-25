import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/** Lebar isi berselang-seling supaya kerangkanya terbaca sebagai data, bukan balok. */
const WIDTHS = ['68%', '44%', '82%', '56%', '74%', '38%', '62%', '50%'];

interface TableSkeletonProps {
  columns?: number;
  rows?: number;
  className?: string;
}

/**
 * Pengganti tabel selama data dimuat. Tinggi kepala dan barisnya sama dengan
 * tabel aslinya (40px dan 37px), jadi halaman tidak meloncat saat data datang.
 */
export function TableSkeleton({ columns = 6, rows = 10, className }: TableSkeletonProps) {
  const cells = Array.from({ length: columns }, (_, index) => index);
  return (
    <div role="status" aria-busy="true" data-table-skeleton="" className={cn('min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg', className)}>
      <span className="sr-only">Memuat data</span>
      <div aria-hidden="true">
        <div className="flex h-10 items-center bg-[#F2F4F7] dark:bg-card">
          {cells.map((cell) => (
            <div key={cell} className={cn('min-w-0 flex-1 px-3', cell > 2 && 'max-md:hidden')}>
              <Skeleton className="h-2.5 bg-foreground/10" style={{ width: WIDTHS[(cell + 3) % WIDTHS.length] }} />
            </div>
          ))}
        </div>
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex h-[37px] items-center border-b border-[#F0F0F0] dark:border-border">
            {cells.map((cell) => (
              <div key={cell} className={cn('min-w-0 flex-1 px-3', cell > 2 && 'max-md:hidden')}>
                <Skeleton className="h-2.5" style={{ width: WIDTHS[(cell * 3 + row) % WIDTHS.length] }} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
