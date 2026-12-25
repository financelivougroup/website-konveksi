import { Skeleton } from '@/components/ui/skeleton';

/** Kerangka papan produksi: kotak cari dan delapan kolom di tempat aslinya. */
export function BoardSkeleton() {
  return (
    <div role="status" aria-busy="true" className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 pb-5 pt-3">
      <span className="sr-only">Memuat data</span>
      <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2">
        <Skeleton className="h-8 min-w-0 max-w-xs flex-1 max-md:w-full max-md:max-w-none max-md:flex-none" />
        <Skeleton className="h-8 w-[150px] shrink-0 pointer-coarse:h-10" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden pb-4">
        <div className="grid h-full min-w-[2240px] grid-cols-8 gap-3">
          {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-full rounded-xl" />)}
        </div>
      </div>
    </div>
  );
}
