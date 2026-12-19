import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Banknote, BarChart3, Boxes, Factory, Headphones, Settings } from 'lucide-react';
import { sidebarModules, type SidebarModuleId } from '@/data/navigation';
import { ModuleRailButton } from './ModulePopover';

/** Ikon rail per modul. Nama di `navigation.ts` menjaga data tetap murni. */
const MODULE_ICONS = {
  Factory,
  Boxes,
  Banknote,
  BarChart3,
  Headphones,
  Settings,
} as const;

interface NavRailProps {
  modules?: typeof sidebarModules;
  activeModule: SidebarModuleId;
  currentView: string;
  /** Membuka modul (hanya dipakai mobile, saat hover tidak tersedia). */
  onSelectModule: (moduleId: SidebarModuleId) => void;
  onSwitchView: (view: string) => void;
  renames: Record<string, string>;
  qrPrototypeLabel?: string;
  qrOperatorEnabled?: boolean;
  /** Desktop: hover/klik ikon membuka popover. Mobile: klik langsung pindah. */
  popoverEnabled?: boolean;
  /** Blok merek di kepala rail (TeamSwitcher versi ringkas). */
  header?: ReactNode;
  /** Blok pengguna di kaki rail (NavUser versi ringkas). */
  footer?: ReactNode;
}

/**
 * Rail modul 64px — satu-satunya bagian sidebar yang selalu terlihat.
 *
 * Tidak ada panel menetap di sampingnya: daftar item sebuah modul hidup di
 * popover melayang (`ModuleRailButton`) yang muncul saat ikon di-hover atau
 * difokuskan. Satu popover terbuka pada satu waktu.
 */
export function NavRail({
  modules = sidebarModules,
  activeModule,
  currentView,
  onSelectModule,
  onSwitchView,
  renames,
  qrPrototypeLabel,
  qrOperatorEnabled,
  popoverEnabled = true,
  header,
  footer,
}: NavRailProps) {
  const [openModule, setOpenModule] = useState<SidebarModuleId | null>(null);

  // View berubah (item diklik / navigasi lain) => popover lama tidak relevan.
  useEffect(() => {
    setOpenModule(null);
  }, [currentView]);

  const handleOpenChange = (moduleId: SidebarModuleId, next: boolean) => {
    setOpenModule((current) => {
      if (next) return moduleId;
      return current === moduleId ? null : current;
    });
  };

  return (
    <nav
      aria-label="Modul"
      data-module-rail="true"
      className="flex w-16 shrink-0 flex-col items-center gap-1 border-r border-sidebar-border px-0 py-2"
    >
      {header && <div className="mb-1 w-full px-1.5">{header}</div>}
      {modules.map((module) => {
        const Icon = MODULE_ICONS[module.icon as keyof typeof MODULE_ICONS] ?? Boxes;
        return (
          <ModuleRailButton
            key={module.id}
            module={module}
            icon={Icon}
            isActive={module.id === activeModule}
            currentView={currentView}
            open={openModule === module.id}
            openModuleId={openModule}
            onOpenChange={(next) => handleOpenChange(module.id, next)}
            popoverEnabled={popoverEnabled}
            onSelectModule={onSelectModule}
            onSwitchView={onSwitchView}
            renames={renames}
            qrPrototypeLabel={qrPrototypeLabel}
            qrOperatorEnabled={qrOperatorEnabled}
          />
        );
      })}
      <div className="flex-1" />
      {footer && <div className="w-full px-1.5">{footer}</div>}
    </nav>
  );
}