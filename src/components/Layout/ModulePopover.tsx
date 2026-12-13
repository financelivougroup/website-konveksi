import { useEffect, useRef } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { SidebarModule, SidebarModuleId } from '@/data/navigation';
import { NavMain } from './NavMain';

/** Jeda tutup supaya pointer sempat menyeberang dari ikon ke popover. */
export const POPOVER_CLOSE_DELAY = 150;
/** Setelah Escape/klik, fokus kembali ke trigger — jangan langsung buka lagi. */
const REFOCUS_OPEN_GUARD = 250;

interface ModuleRailButtonProps {
  module: SidebarModule;
  icon: LucideIcon;
  isActive: boolean;
  currentView: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Modul yang popover-nya sedang terbuka (null bila tak ada) — dipakai
   * membedakan "popover saya yang terbuka" vs "popover ikon lain yang terbuka"
   * supaya pointer-enter bisa langsung pindah tanpa klik. Opsional: bila tidak
   * diberikan, komponen hanya tahu `open`-nya sendiri (perilaku lama). */
  openModuleId?: SidebarModuleId | null;
  /** Mobile: tidak ada hover, klik ikon langsung membuka modul. */
  popoverEnabled: boolean;
  onSelectModule: (moduleId: SidebarModuleId) => void;
  onSwitchView: (view: string) => void;
  renames: Record<string, string>;
  qrPrototypeLabel?: string;
  qrOperatorEnabled?: boolean;
}

/**
 * Satu tombol ikon di rail 64px.
 *
 * Desktop: popover melayang di samping ikon berisi item modul. Popover dibuka
 * saat pointer masuk ikon, dibiarkan terbuka saat pointer pindah ke dalamnya,
 * dan baru ditutup `POPOVER_CLOSE_DELAY` ms setelah pointer keluar dari
 * keduanya. Klik ikon = toggle, fokus keyboard membuka, ArrowDown memindahkan
 * fokus ke item pertama.
 */
export function ModuleRailButton({
  module,
  icon: Icon,
  isActive,
  currentView,
  open,
  openModuleId,
  onOpenChange,
  popoverEnabled,
  onSelectModule,
  onSwitchView,
  renames,
  qrPrototypeLabel,
  qrOperatorEnabled,
}: ModuleRailButtonProps) {
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closedAt = useRef(0);
  const pendingFocus = useRef(false);

  const clearClose = () => {
    if (closeTimer.current !== null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const requestOpenChange = (next: boolean) => {
    if (!next) closedAt.current = Date.now();
    onOpenChange(next);
  };

  const scheduleClose = () => {
    if (!popoverEnabled) return;
    clearClose();
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      requestOpenChange(false);
    }, POPOVER_CLOSE_DELAY);
  };

  useEffect(() => clearClose, []);

  const focusFirstItem = () => {
    // Tes unit merender tanpa DOM; tidak ada item yang bisa difokuskan.
    if (typeof document === 'undefined') return;
    let attempts = 0;
    const find = () => {
      const target = document.querySelector<HTMLElement>(
        `#module-popover-${module.id} [data-nav-item]`,
      );
      if (target) {
        pendingFocus.current = false;
        target.focus();
        return;
      }
      attempts += 1;
      if (attempts <= 12) {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(find);
        else setTimeout(find, 16);
      }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(find);
    else setTimeout(find, 0);
  };

  /**
   * Keputusan buka/tetap-tutup untuk satu gesture, di satu tempat.
   *
   * Bug pola lama: `openPopover` hanya bertindak bila `!open`, dengan `open`
   * dari prop. Prop itu hanya berubah setelah NavRail re-render, jadi saat
   * pointer masuk ikon lain kedua kalinya tanpa ikon lama sempat di-leave,
   * induk masih memegang modul lama dan ikon ini terlihat "sudah terbuka"
   * -> tidak pernah membuka. Di sini keputusan memakai `openModuleId` induk:
   * popover lain yang terbuka (bukan saya) selalu diganti langsung, dan
   * sumber penutupan (klik/Escape via `requestOpenChange(false)`) tidak
   * menghalangi pointer-enter sesudahnya karena `closedAt` hanya dicek
   * `handleFocus`, bukan `handlePointerEnter`.
   */
  const shouldOpenOnGesture = (source: 'pointer' | 'focus' | 'keyboard') => {
    // Induk sudah tahu modul mana yang terbuka. Bila modul LAIN yang terbuka,
    // gesture ke ikon ini selalu pindah langsung — walau prop `open` saya
    // masih stale `true` dari render sebelumnya (akar bug hover-stuck).
    if (openModuleId !== undefined) {
      if (openModuleId === module.id) return false;
      if (openModuleId !== null) return true;
    } else if (open) {
      return false;
    }
    if (source === 'focus' && Date.now() - closedAt.current < REFOCUS_OPEN_GUARD) return false;
    return true;
  };

  const openPopover = (source: 'pointer' | 'focus' | 'keyboard' = 'pointer') => {
    clearClose();
    if (shouldOpenOnGesture(source)) {
      closedAt.current = 0;
      onOpenChange(true);
      return true;
    }
    return false;
  };

  const handlePointerEnter = () => {
    if (!popoverEnabled) return;
    openPopover();
  };

  const handleFocus = () => {
    if (!popoverEnabled) return;
    // Fokus yang dikembalikan Radix setelah Escape/klik tidak boleh membuka
    // ulang popover yang baru saja ditutup. Sumber penutup dibedakan di
    // shouldOpenOnGesture: 'pointer' tidak pernah diblokir guard ini.
    openPopover('focus');
  };

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!popoverEnabled) {
      onSelectModule(module.id);
      return;
    }
    // Radix PopoverTrigger punya toggle klik sendiri; matikan supaya kita yang
    // menentukan (klik = toggle) dan hover-then-click tidak menutup dua kali.
    event.preventDefault();
    clearClose();
    if (open) {
      requestOpenChange(false);
    } else {
      closedAt.current = 0;
      onOpenChange(true);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!popoverEnabled) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      pendingFocus.current = true;
      if (!open) openPopover('keyboard');
      focusFirstItem();
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      requestOpenChange(false);
    }
  };

  const button = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      data-module={module.id}
      aria-label={module.label}
      aria-current={isActive ? 'true' : undefined}
      aria-haspopup={popoverEnabled ? 'menu' : undefined}
      aria-expanded={popoverEnabled ? open : undefined}
      onClick={handleClick}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={scheduleClose}
      onFocus={handleFocus}
      onKeyDown={handleKeyDown}
      className={cn(
        'relative size-10 shrink-0 rounded-[10px] text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground',
        'before:absolute before:-left-3 before:bottom-2.5 before:top-2.5 before:w-[3px] before:rounded-r-[3px] before:bg-sidebar-foreground before:content-[""]',
        isActive ? 'bg-sidebar-accent text-sidebar-foreground before:block' : 'before:hidden',
        open && 'bg-sidebar-accent text-sidebar-foreground',
      )}
    >
      <Icon className="size-[19px]" strokeWidth={1.7} aria-hidden="true" />
    </Button>
  );

  if (!popoverEnabled) return button;

  return (
    <Popover open={open} onOpenChange={requestOpenChange}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      {open && (
        <PopoverContent
          id={`module-popover-${module.id}`}
          data-module-popover={module.id}
          side="right"
          align="start"
          sideOffset={14}
          collisionPadding={8}
          onPointerEnter={clearClose}
          onPointerLeave={scheduleClose}
          onEscapeKeyDown={() => requestOpenChange(false)}
          // Hover tidak boleh mencuri fokus; ArrowDown yang memindahkannya.
          onOpenAutoFocus={(event) => {
            if (!pendingFocus.current) event.preventDefault();
          }}
          className="w-[248px] rounded-xl border-sidebar-border p-2 shadow-lg"
        >
          <NavMain
            module={module}
            currentView={currentView}
            onSwitchView={onSwitchView}
            renames={renames}
            qrPrototypeLabel={qrPrototypeLabel}
            qrOperatorEnabled={qrOperatorEnabled}
            onNavigate={() => requestOpenChange(false)}
          />
        </PopoverContent>
      )}
    </Popover>
  );
}
