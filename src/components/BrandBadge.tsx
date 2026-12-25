import { cn } from '@/lib/utils';
import { brandTone, type BrandTone } from '@/lib/brandTone';

/**
 * Badge nama brand: Cassca ungu, Livou biru, Jojocara hijau, sisanya
 * netral — satu sumber warna untuk kartu Production Order dan tabel.
 */
const TONES: Record<BrandTone, string> = {
  purple:
    'border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300',
  blue:
    'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300',
  green:
    'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-300',
  neutral: 'border-border bg-muted text-muted-foreground',
};

export function BrandBadge({ brand, className, title }: { brand: string | null | undefined; className?: string; title?: string }) {
  const label = (brand ?? '').trim();
  if (!label) return <span className={cn('text-[11px] text-muted-foreground', className)}>—</span>;
  return (
    <span
      title={title ?? label}
      className={cn(
        'inline-flex max-w-full shrink-0 items-center truncate rounded-full border px-2 py-0.5 text-[11px] font-medium uppercase leading-4 tracking-wide',
        TONES[brandTone(label)],
        className,
      )}
    >
      {label}
    </span>
  );
}
