import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { ChevronsUpDown, DollarSign } from 'lucide-react';

interface TeamSwitcherProps {
  isCollapsed: boolean;
  subtitle?: string;
}

export function TeamSwitcher({ isCollapsed, subtitle = 'Production Order' }: TeamSwitcherProps) {
  const team = {
    name: 'Konveksi',
    subtitle,
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton size="lg" asChild className="h-10 px-1.5 py-1">
          <a href="#" aria-label={isCollapsed ? team.name : undefined}>
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-neutral-900 text-white">
              <DollarSign className="size-4" aria-hidden="true" />
            </div>
            {!isCollapsed && (
              <>
                <div className="grid min-w-0 flex-1 text-left leading-tight">
                  <span className="truncate text-sm font-semibold text-foreground">{team.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{team.subtitle}</span>
                </div>
                <ChevronsUpDown className="ml-auto text-foreground" aria-hidden="true" />
              </>
            )}
          </a>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
