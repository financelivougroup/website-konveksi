import type { ReactNode } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { cn } from '@/lib/utils';

interface PageHeaderProps {
  /** Sama persis dengan nama halaman di menu. */
  title: ReactNode;
  /** Label kecil di samping judul, mis. jumlah atau batas. */
  badge?: ReactNode;
  /** Penyaring yang lebar, mis. periode. Di HP mendapat barisnya sendiri di bawah judul. */
  filters?: ReactNode;
  /** Tombol halaman. Satu kelompok dengan Activity Log, jadi ikon itu tidak pernah turun baris sendirian. */
  children?: ReactNode;
  className?: string;
}

/**
 * Kepala halaman bersama. Judul mulai di garis yang sama dengan tabel
 * (12px dari tepi area kerja), jadi pembungkus halaman cukup memakai `px-3`.
 */
export function PageHeader({ title, badge, filters, children, className }: PageHeaderProps) {
  return (
    <header data-page-header="" className={cn('flex min-h-8 shrink-0 flex-wrap items-center justify-end gap-2', className)}>
      <div className="mr-auto flex min-w-0 items-center gap-2">
        <h1 className="min-w-0 text-lg font-semibold leading-8 tracking-tight text-foreground">
          <MobilePageTitle>{title}</MobilePageTitle>
        </h1>
        {badge}
      </div>
      {filters && <div className="flex flex-wrap items-center gap-2 max-sm:order-last max-sm:w-full">{filters}</div>}
      <div className="flex items-center gap-2">
        {children}
        <ActivityLogButton />
      </div>
    </header>
  );
}
