import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import { TeamSwitcher } from './TeamSwitcher';
import { NavMain } from './NavMain';
import { NavUser } from './NavUser';
import type { ModuleId } from '@/types';

interface AppSidebarProps {
  currentView: ModuleId | 'qr-prototype' | 'qr-operator';
  onSwitchView: (view: string) => void;
  renames?: Record<string, string>;
  samplingActive?: boolean;
  samplingUnresolved?: boolean;
  qrPrototypeLabel?: string;
  qrOperatorEnabled?: boolean;
  qrUnresolved?: boolean;
  subtitle?: string;
}

export function AppSidebar({
  currentView,
  onSwitchView,
  renames = {},
  samplingActive = false,
  samplingUnresolved = false,
  qrPrototypeLabel,
  qrOperatorEnabled = false,
  qrUnresolved = false,
  subtitle,
}: AppSidebarProps) {
  // Keadaan sidebar dibaca dari context supaya TeamSwitcher benar-benar
  // menyembunyikan teksnya saat mengecil — bukan sekadar terpotong
  // `overflow-hidden` milik SidebarMenuButton.
  const { state, isMobile } = useSidebar();
  const isCollapsed = !isMobile && state === 'collapsed';

  return (
    <Sidebar
      variant="floating"
      collapsible="icon"
      className="px-2.5 pb-2 pt-4 antialiased group-data-[collapsible=icon]:px-2 [&>[data-sidebar=sidebar]]:!rounded-xl [&>[data-sidebar=sidebar]]:!shadow-sm"
    >
      <SidebarHeader>
        <TeamSwitcher isCollapsed={isCollapsed} subtitle={subtitle} />
      </SidebarHeader>
      <SidebarContent className="gap-[18px] py-2 group-data-[collapsible=icon]:gap-2">
        <NavMain
          currentView={samplingActive ? 'sampling' : currentView}
          qrPrototypeLabel={qrPrototypeLabel}
          qrOperatorEnabled={qrOperatorEnabled}
          onSwitchView={onSwitchView}
          renames={renames}
        />
      </SidebarContent>
      <SidebarFooter>
        <NavUser samplingUnresolved={samplingUnresolved} qrUnresolved={qrUnresolved} />
      </SidebarFooter>
      {/* Desktop: klik tepi sidebar untuk buka/tutup. Mobile memakai trigger di App. */}
      <SidebarRail />
    </Sidebar>
  );
}
