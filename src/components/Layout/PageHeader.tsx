import type { ReactNode } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { usePageActivity } from '@/contexts/PageActivityContext';
import { cn } from '@/lib/utils';

interface PageHeaderProps {
  /** Sama persis dengan nama halaman di menu. */
  title: ReactNode;
  /** Label kecil di samping judul, mis. jumlah atau batas. */
  badge?: ReactNode;
  /** Penyaring yang lebar, mis. periode. Di HP mendapat barisnya sendiri di bawah judul. */
  filters?: ReactNode;
  /** Tombol halaman. Kalau tidak muat di samping judul, hanya tombolnya yang turun baris. */
  children?: ReactNode;
  className?: string;
}

/**
 * Kepala halaman bersama. Judul mulai di garis yang sama dengan tabel
 * (12px dari tepi area kerja), jadi pembungkus halaman cukup memakai `px-3`.
 * Ikon Activity Log berdiri di luar kelompok yang boleh patah baris, jadi
 * selalu sejajar dengan judul.
 */
export function PageHeader({ title, badge, filters, children, className }: PageHeaderProps) {
  const hasLog = Boolean(usePageActivity()?.visible);
  return (
    <header data-page-header="" className={cn('flex shrink-0 items-start gap-2', className)}>
      <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-2">
        <div className="mr-auto flex min-w-0 items-center gap-2">
          <h1 className="min-w-0 text-lg font-semibold leading-8 tracking-tight text-foreground">
            <MobilePageTitle>{title}</MobilePageTitle>
          </h1>
          {badge}
        </div>
        {/* Di HP penyaring memakai lebar penuh, termasuk ruang di bawah ikon. */}
        {filters && (
          <div className={cn('flex flex-wrap items-center gap-2 max-sm:order-last max-sm:w-full', hasLog && 'max-sm:-mr-10 max-sm:w-[calc(100%+2.5rem)]')}>
            {filters}
          </div>
        )}
        {children && <div className="flex items-center gap-2">{children}</div>}
      </div>
      <ActivityLogButton />
    </header>
  );
}
