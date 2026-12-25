import { PageHeader } from '@/components/Layout/PageHeader';
import { ListSkeleton } from '@/components/ListSkeleton';

/** Pengganti halaman yang kodenya belum selesai diunduh: judulnya sudah di tempat, jadi isinya tidak meloncat. */
export function PageFallback({ title }: { title: string }) {
  return (
    <div className="flex min-h-full min-w-0 shrink-0 flex-col gap-3 px-3 pb-6 pt-3">
      <PageHeader title={title} />
      <ListSkeleton />
    </div>
  );
}
