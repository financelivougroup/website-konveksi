import { CloudOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { friendlyError } from '@/lib/friendlyError';
import { cn } from '@/lib/utils';

interface LoadErrorProps {
  /** Error asli atau pesannya; diterjemahkan sebelum ditampilkan. */
  error?: unknown;
  onRetry?: () => void;
  title?: string;
  className?: string;
}

/**
 * Pengganti isi halaman saat data gagal dimuat. Jangan menampilkan
 * "Belum ada data" untuk keadaan ini: datanya ada, hanya belum terbaca.
 */
export function LoadError({ error, onRetry, title = 'Gagal memuat data', className }: LoadErrorProps) {
  return (
    <div role="alert" data-load-error="" className={cn('flex flex-col items-center gap-1 px-4 py-10 text-center', className)}>
      <CloudOff className="mb-1 size-5 text-muted-foreground" aria-hidden="true" />
      <p className="text-[13px] font-medium text-foreground">{title}</p>
      <p className="max-w-[48ch] text-[12px] text-muted-foreground">{friendlyError(error, 'Coba lagi sebentar lagi.')}</p>
      {onRetry && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onRetry}>Coba lagi</Button>}
    </div>
  );
}
