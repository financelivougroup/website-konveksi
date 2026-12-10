import { Lock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { moduleEntries, type SidebarModule } from '@/data/navigation';

type Renames = Record<string, string>;

interface NavMainProps {
  /** Modul yang itemnya ditampilkan (isi popover / daftar mobile). */
  module: SidebarModule;
  currentView: string;
  onSwitchView: (view: string) => void;
  renames: Renames;
  qrPrototypeLabel?: string;
  qrOperatorEnabled?: boolean;
  /** Dipanggil setelah item diklik — dipakai popover untuk menutup diri. */
  onNavigate?: (view: string) => void;
}

/**
 * Daftar item satu modul: judul modul kecil + hitungan item, lalu satu kolom
 * tombol 34px dengan teks 13px. Tidak ada sub-grup, tidak ada kolom kiri/kanan.
 *
 * Komponen ini adalah ISI popover hover di rail (desktop) dan juga daftar
 * modul aktif di dalam Sheet mobile. Karena itu ia tidak membawa latar atau
 * border sendiri — pemanggil yang menentukan bingkainya.
 */
export function NavMain({
  module,
  currentView,
  onSwitchView,
  renames,
  qrPrototypeLabel,
  qrOperatorEnabled,
  onNavigate,
}: NavMainProps) {
  const entries = moduleEntries(module, { qrOperatorEnabled, qrPrototypeLabel });

  return (
    <div data-module-menu={module.id} className="flex min-w-0 flex-col">
      <div className="flex items-baseline justify-between gap-2 px-2 pb-1.5 pt-1">
        <span
          data-module-menu-title
          className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"
        >
          {module.label}
        </span>
        <span data-module-count className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
          {entries.length} item
        </span>
      </div>
      <div role="menu" aria-label={module.label} className="flex flex-col gap-0.5">
        {entries.map((item) => {
          const isActive = currentView === item.id;
          const displayName = renames[item.id] || item.label;
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              data-nav-item={item.id}
              data-active={isActive ? 'true' : 'false'}
              aria-current={isActive ? 'page' : undefined}
              aria-label={item.locked ? `${displayName} · Locked` : displayName}
              onClick={() => {
                onSwitchView(item.id);
                onNavigate?.(item.id);
              }}
              className={cn(
                'flex h-[34px] w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] font-normal leading-5 outline-none transition-colors',
                'text-sidebar-foreground hover:bg-sidebar-accent focus-visible:bg-sidebar-accent focus-visible:ring-1 focus-visible:ring-sidebar-ring',
                isActive && 'bg-sidebar-accent font-semibold',
              )}
            >
              <span
                aria-hidden="true"
                data-nav-dot={isActive ? 'active' : 'idle'}
                className={cn(
                  'size-[5px] shrink-0 rounded-full',
                  isActive ? 'bg-sidebar-foreground' : 'bg-muted-foreground/55',
                )}
              />
              <span className="min-w-0 flex-1 truncate">{displayName}</span>
              {item.locked && (
                <Badge variant="secondary" className="flex shrink-0 gap-1">
                  <Lock className="h-3 w-3" />
                  <span className="sr-only">Locked</span>
                </Badge>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
