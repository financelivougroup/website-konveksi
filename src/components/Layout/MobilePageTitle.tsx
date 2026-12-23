import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { ChevronDown, PanelLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSidebar } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';

type MobilePageTitleContextValue = {
  isMobile: boolean;
  openMobile: boolean;
  toggleSidebar: () => void;
  registerTitle: () => () => void;
  titleCount: number;
};

const MobilePageTitleContext = createContext<MobilePageTitleContextValue | null>(null);

/**
 * Menyediakan toggle Sheet sidebar kiri untuk judul halaman di mobile.
 *
 * Provider dipasang di dalam `SidebarProvider` (App). `MobilePageTitle` aman
 * dirender tanpa provider — komponen lalu kembali menjadi teks biasa, jadi
 * harness/test yang merender halaman secara terpisah tidak ikut melempar error.
 */
export function MobilePageTitleProvider({ children }: { children: ReactNode }) {
  const { isMobile, openMobile, toggleSidebar } = useSidebar();
  const [titleCount, setTitleCount] = useState(0);

  const registerTitle = useCallback(() => {
    setTitleCount((count) => count + 1);
    return () => setTitleCount((count) => Math.max(0, count - 1));
  }, []);

  const value = useMemo<MobilePageTitleContextValue>(
    () => ({ isMobile, openMobile, toggleSidebar, registerTitle, titleCount }),
    [isMobile, openMobile, toggleSidebar, registerTitle, titleCount],
  );

  return (
    <MobilePageTitleContext.Provider value={value}>
      {children}
    </MobilePageTitleContext.Provider>
  );
}

/**
 * Judul halaman yang sekaligus menjadi tombol pembuka sidebar mobile.
 *
 * Pasang DI DALAM `<h1>` halaman yang sudah ada:
 *   <h1><MobilePageTitle>Production Order</MobilePageTitle></h1>
 *
 * Desktop tidak berubah: komponen hanya merender teks judul. Di mobile teks
 * yang sama dibungkus tombol shadcn dengan ChevronDown kecil; klik/Enter/Space
 * membuka Sheet sidebar kiri yang sudah dipakai aplikasi. Komponen juga
 * mendaftarkan diri ke provider supaya baris fallback tidak ikut muncul.
 */
export function MobilePageTitle({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const context = useContext(MobilePageTitleContext);
  const registerTitle = context?.registerTitle;

  useLayoutEffect(() => {
    if (!registerTitle) return;
    return registerTitle();
  }, [registerTitle]);

  if (!context || !context.isMobile) return <>{children}</>;

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-mobile-page-title=""
      aria-haspopup="dialog"
      aria-expanded={context.openMobile}
      onClick={context.toggleSidebar}
      style={{ font: 'inherit', letterSpacing: 'inherit' }}
      className={cn(
        'relative h-auto min-h-0 max-w-full gap-1 rounded-md px-0 py-0 after:absolute after:inset-x-0 after:-inset-y-1 hover:bg-accent',
        className,
      )}
    >
      <span className="min-w-0 truncate">{children}</span>
      <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
      <span className="sr-only"> — buka menu navigasi</span>
    </Button>
  );
}

/**
 * Fallback untuk halaman yang belum punya `MobilePageTitle` (mis. Atur Akses,
 * halaman ditolak, atau halaman dalam status loading). Baris ini hanya muncul
 * di mobile dan hanya saat tidak ada judul terpasang, sehingga tidak pernah
 * menggandakan baris dengan judul halaman.
 */
export function MobilePageTitleFallback() {
  const context = useContext(MobilePageTitleContext);
  if (!context || !context.isMobile || context.titleCount > 0) return null;

  return (
    <div
      data-mobile-title-fallback=""
      className="flex shrink-0 items-center px-6 pt-3"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-haspopup="dialog"
        aria-expanded={context.openMobile}
        onClick={context.toggleSidebar}
        className="-ml-2 h-8 gap-1 px-2 text-sm font-semibold"
      >
        <PanelLeft className="size-4" aria-hidden="true" />
        Menu
        <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
      </Button>
    </div>
  );
}
