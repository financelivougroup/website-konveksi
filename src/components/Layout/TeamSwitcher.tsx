import { cn } from '@/lib/utils';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { ChevronsUpDown } from 'lucide-react';

interface TeamSwitcherProps {
  isCollapsed: boolean;
  subtitle?: string;
}

export function TeamSwitcher({ isCollapsed, subtitle = 'Production Order' }: TeamSwitcherProps) {
  const team = {
    name: 'Konveksi Livou',
    subtitle,
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton size="lg" asChild className={cn('h-10 py-1', isCollapsed ? 'justify-center px-0' : 'px-1.5')}>
          <a href="#" aria-label={isCollapsed ? team.name : undefined}>
            <img src="/logo.svg" alt="" className="size-8 shrink-0" />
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
