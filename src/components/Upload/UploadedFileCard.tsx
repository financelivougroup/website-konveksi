import { FileText, ImageIcon, Trash2, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type UploadedFileKind = 'photo' | 'video' | 'file';

interface Props {
  name: string;
  /** Ukuran dalam byte; null bila tidak diketahui (mis. media lama dari storage). */
  sizeBytes?: number | null;
  kind?: UploadedFileKind;
  onRemove?: () => void;
  removeLabel?: string;
  className?: string;
}

const KIND_ICON = {
  photo: ImageIcon,
  video: Video,
  file: FileText,
} as const;

function formatFileSize(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Kartu file terunggah: ikon, nama, ukuran · Tersimpan, dan tombol hapus.
 * Dipakai semua field upload (foto/video/file) supaya tampilan setelah
 * upload seragam dan tidak lagi berupa thumbnail kecil yang ambigu.
 */
export function UploadedFileCard({ name, sizeBytes, kind = 'file', onRemove, removeLabel = 'Hapus file', className }: Props) {
  const Icon = KIND_ICON[kind];
  const size = formatFileSize(sizeBytes);
  return <div className={cn('flex items-center gap-3 rounded-lg border border-border bg-background px-3 py-2', className)}>
    <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-blue-50 text-blue-600">
      <Icon aria-hidden="true" className="size-4" />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[13px] font-semibold leading-5 text-foreground">{name}</span>
      <span className="block text-[11px] leading-4 text-muted-foreground">{size ? `${size} · ` : ''}Tersimpan</span>
    </span>
    {onRemove && <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
      aria-label={removeLabel} title={removeLabel} onClick={onRemove}>
      <Trash2 aria-hidden="true" className="size-4" />
    </Button>}
  </div>;
}
