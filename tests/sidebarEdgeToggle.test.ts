import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('desktop sidebar is rail-only: no collapse toggle, no permanent panel', () => {
  const sidebar = read('../src/components/Layout/AppSidebar.tsx');
  assert.doesNotMatch(sidebar, /\bSidebarTrigger\b/);
  assert.doesNotMatch(sidebar, /\bSidebarRail\b/);
  assert.doesNotMatch(sidebar, /data-module-panel-shell/);
  assert.doesNotMatch(sidebar, /group-data-\[collapsible=icon\]:hidden/);
  // Panel hanya dirender di Sheet mobile, bukan menetap di desktop.
  assert.match(sidebar, /\{isMobile && activeModuleDef && \(/);
});

test('rail keeps its 64px width and hosts the team switcher + user block', () => {
  const rail = read('../src/components/Layout/NavRail.tsx');
  assert.match(rail, /className="flex w-16 shrink-0 flex-col items-center gap-1 border-r/);
  const sidebar = read('../src/components/Layout/AppSidebar.tsx');
  assert.match(sidebar, /<TeamSwitcher isCollapsed\b/);
  assert.match(sidebar, /<NavUser samplingUnresolved=\{samplingUnresolved\}[^>]*\bcompact\b/);
});

test('sidebar width is the rail width, so main content uses the full remaining width', () => {
  const primitives = read('../src/components/ui/sidebar.tsx');
  assert.match(primitives, /const SIDEBAR_WIDTH = "64px"/);
  assert.match(primitives, /const SIDEBAR_WIDTH_ICON = "64px"/);
});

test('module items live in a floating popover primitive, not a sidebar panel', () => {
  const popover = read('../src/components/Layout/ModulePopover.tsx');
  assert.match(popover, /from '@\/components\/ui\/popover'/);
  assert.match(popover, /<PopoverContent/);
  assert.match(popover, /side="right"/);
  assert.match(popover, /POPOVER_CLOSE_DELAY = 150/);
  // Hover bridge: pointer-enter on another icon must move the popover to
  // that icon via the parent's single openModule (no click, no pre-leave).
  const rail = read('../src/components/Layout/NavRail.tsx');
  assert.match(rail, /openModuleId=\{openModule\}/);
  assert.match(popover, /openModuleId/);
  assert.match(popover, /const shouldOpenOnGesture/);
  assert.match(popover, /if \(openModuleId === module\.id\) return false;/);
  assert.match(popover, /if \(openModuleId !== null\) return true;/);
  const navMain = read('../src/components/Layout/NavMain.tsx');
  assert.doesNotMatch(navMain, /data-module-panel/);
  assert.doesNotMatch(navMain, /data-module-count/);
  assert.doesNotMatch(navMain, /data-nav-dot/);
  assert.doesNotMatch(navMain, /data-module-menu-title[^>]*text-\[11px\]/);
  assert.match(navMain, /data-module-menu-title[^>]*text-\[13px\]/);
  assert.match(navMain, /h-\[34px\]/);
  assert.match(navMain, /text-\[13px\]/);
});

test('mobile opener is the page title, not a standalone h-11 bar', () => {
  const app = read('../src/App.tsx');
  assert.doesNotMatch(app, /<header[^>]*md:hidden/);
  assert.doesNotMatch(app, /<SidebarTrigger\b/);
  assert.doesNotMatch(app, /import \{[^}]*\bSidebarTrigger\b/);
  assert.match(app, /<MobilePageTitleProvider>/);
  assert.match(app, /<MobilePageTitleFallback\s*\/>/);
});

test('mobile page title is an accessible shadcn button with a small chevron', () => {
  const title = read('../src/components/Layout/MobilePageTitle.tsx');
  assert.match(title, /from '@\/components\/ui\/button'/);
  assert.match(title, /<Button\b/);
  assert.match(title, /type="button"/);
  assert.match(title, /ChevronDown/);
  assert.match(title, /aria-haspopup="dialog"/);
  assert.match(title, /aria-expanded=\{context\.openMobile\}/);
  assert.match(title, /onClick=\{context\.toggleSidebar\}/);
  // Desktop tidak berubah: hanya teks judul, tanpa tombol.
  assert.match(title, /if \(!context \|\| !context\.isMobile\) return <>\{children\}<\/>;/);
  // Aman dirender di luar provider (harness/test).
  assert.match(title, /createContext<MobilePageTitleContextValue \| null>\(null\)/);
});

test('fallback row only shows when no page title is mounted', () => {
  const title = read('../src/components/Layout/MobilePageTitle.tsx');
  assert.match(title, /if \(!context \|\| !context\.isMobile \|\| context\.titleCount > 0\) return null;/);
  assert.match(title, /data-mobile-title-fallback=""/);
  assert.match(title, /registerTitle/);
  const provider = read('../src/components/Layout/MobilePageTitle.tsx');
  assert.match(provider, /useSidebar\(\)/);
  assert.match(provider, /toggleSidebar/);
});

test('kepala halaman bersama menaruh MobilePageTitle di dalam h1', () => {
  assert.match(read('../src/components/Layout/PageHeader.tsx'), /<h1[^>]*>\s*<MobilePageTitle>\{title\}<\/MobilePageTitle>\s*<\/h1>/);
  assert.match(read('../src/pages/ProductionMonitoring.tsx'), /<PageHeader title="Production Order"/);
});
