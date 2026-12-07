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
  currentView: ModuleId;
  onSwitchView: (view: string) => void;
  renames?: Record<string, string>;
  samplingActive?: boolean;
  samplingUnresolved?: boolean;
}

export function AppSidebar({
  currentView,
  onSwitchView,
  renames = {},
  samplingActive = false,
  samplingUnresolved = false,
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
      className="px-2.5 pb-2 pt-4 group-data-[collapsible=icon]:px-2 [&>[data-sidebar=sidebar]]:!rounded-xl [&>[data-sidebar=sidebar]]:!shadow-sm"
    >
      <SidebarHeader>
        <TeamSwitcher isCollapsed={isCollapsed} />
      </SidebarHeader>
      <SidebarContent className="gap-3 py-2 group-data-[collapsible=icon]:gap-2">
        <NavMain
          currentView={samplingActive ? 'sampling' : currentView}
          onSwitchView={onSwitchView}
          renames={renames}
        />
      </SidebarContent>
      <SidebarFooter>
        <NavUser samplingUnresolved={samplingUnresolved} />
      </SidebarFooter>
      {/* Desktop: klik tepi sidebar untuk buka/tutup. Mobile memakai trigger di App. */}
      <SidebarRail />
    </Sidebar>
  );
}
