import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/** Pengganti daftar, kartu, atau formulir selama dimuat: balok setinggi isi aslinya. */
export function ListSkeleton({ rows = 4, rowClassName = 'h-9', className }: { rows?: number; rowClassName?: string; className?: string }) {
  return (
    <div role="status" aria-busy="true" className={cn('space-y-2', className)}>
      <span className="sr-only">Memuat data</span>
      {Array.from({ length: rows }, (_, index) => <Skeleton key={index} className={cn('w-full', rowClassName)} />)}
    </div>
  );
}
