import { useEffect, useRef } from 'react';
import { Sidebar, useSidebar } from '@/components/ui/sidebar';
import { TeamSwitcher } from './TeamSwitcher';
import { NavMain } from './NavMain';
import { NavRail } from './NavRail';
import { CostingNotice } from '@/components/Control/CostingNotice';
import { VideoNotice } from '@/components/Control/VideoNotice';
import { NavUser } from './NavUser';
import { entryForModule, findModule, visibleModules, moduleForView, type SidebarModuleId } from '@/data/navigation';
import type { ModuleId } from '@/types';

interface AppSidebarProps {
  canOpen?: (view: string) => boolean;
  currentView: ModuleId | 'approval-center' | 'atur-akses' | 'qr-prototype' | 'qr-operator';
  onSwitchView: (view: string) => void;
  renames?: Record<string, string>;
  samplingActive?: boolean;
  samplingUnresolved?: boolean;
  qrPrototypeLabel?: string;
  qrOperatorEnabled?: boolean;
  qrUnresolved?: boolean;
  subtitle?: string;
  /** Nama peran di menu akun. */
  roleTitle?: string;
}

/**
 * Sidebar rail-only.
 *
 * Yang selalu terlihat hanya rail ikon 64px (lebar sidebar = lebar rail). Tidak
 * ada panel 300px yang menetap: daftar item sebuah modul muncul sebagai popover
 * melayang di samping ikon saat ikon di-hover, difokuskan, atau diklik. Karena
 * itu konten utama otomatis memakai lebar penuh.
 *
 * Mobile tetap memakai Sheet bawaan `Sidebar` (tombol pembukanya ada di
 * header App). Di dalam Sheet hover tidak ada, jadi rail ditemani daftar modul
 * aktif yang bisa di-tap, dan klik ikon langsung berpindah modul.
 */
export function AppSidebar({
  canOpen,
  currentView,
  onSwitchView,
  renames = {},
  samplingActive = false,
  samplingUnresolved = false,
  qrPrototypeLabel,
  qrOperatorEnabled = false,
  qrUnresolved = false,
  subtitle,
  roleTitle,
}: AppSidebarProps) {
  const { state, isMobile, setOpenMobile } = useSidebar();

  const activeView = samplingActive ? 'sampling' : currentView;
  const activeModule = moduleForView(activeView);
  const modules = canOpen ? visibleModules(canOpen, qrOperatorEnabled, Boolean(qrPrototypeLabel)) : undefined;
  const activeModuleDef = modules ? modules.find(m => m.id === activeModule) ?? modules[0] : findModule(activeModule);

  // View terakhir yang dipakai tiap modul, supaya mengklik rail kembali ke
  // halaman yang terakhir dibuka di modul itu — bukan selalu item pertama.
  const lastViewByModule = useRef<Partial<Record<SidebarModuleId, string>>>({});
  useEffect(() => {
    const module = findModule(moduleForView(activeView));
    if (module.items.some((item) => item.id === activeView)) {
      lastViewByModule.current[module.id] = activeView;
    }
  }, [activeView]);

  const handleSelectModule = (moduleId: SidebarModuleId) => {
    const module = modules ? modules.find(m => m.id === moduleId) : findModule(moduleId);
    if (!module) return;
    const target = entryForModule(module, { qrOperatorEnabled, qrPrototypeLabel }, lastViewByModule.current[moduleId]);
    if (target) onSwitchView(target);
  };

  return (
    <Sidebar
      variant="sidebar"
      collapsible="icon"
      className="!border-r-0 [&>[data-sidebar=sidebar]]:bg-sidebar"
    >
      <div className="flex h-full min-h-0 w-full" data-sidebar-state={state}>
        <NavRail
          modules={modules}
          activeModule={activeModule}
          currentView={samplingActive ? 'sampling' : currentView}
          onSelectModule={handleSelectModule}
          onSwitchView={onSwitchView}
          renames={renames}
          qrPrototypeLabel={qrPrototypeLabel}
          qrOperatorEnabled={qrOperatorEnabled}
          popoverEnabled={!isMobile}
          header={<TeamSwitcher isCollapsed subtitle={subtitle} />}
          footer={<>
            {!samplingUnresolved && !qrUnresolved && <VideoNotice />}
            {canOpen?.('approval-center') && !samplingUnresolved && !qrUnresolved && activeView !== 'approval-center' && (
              <CostingNotice onOpen={() => { onSwitchView('approval-center'); setOpenMobile(false); }} />
            )}
            <NavUser samplingUnresolved={samplingUnresolved} qrUnresolved={qrUnresolved} compact roleTitle={roleTitle} />
          </>}
        />
        {/* Mobile Sheet: tanpa hover, daftar modul aktif ditampilkan langsung
            di samping rail. Desktop tidak merender panel apa pun di sini. */}
        {isMobile && activeModuleDef && (
          <div
            data-mobile-module-panel={activeModule}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto border-l border-sidebar-border p-1.5"
          >
            <NavMain
              module={activeModuleDef}
              currentView={samplingActive ? 'sampling' : currentView}
              qrPrototypeLabel={qrPrototypeLabel}
              qrOperatorEnabled={qrOperatorEnabled}
              onSwitchView={onSwitchView}
              onNavigate={() => setOpenMobile(false)}
              renames={renames}
            />
          </div>
        )}
      </div>
    </Sidebar>
  );
}