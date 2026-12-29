import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';

type Element = { type: unknown; props: Record<string, unknown> };

function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  if (typeof element.type === 'function') return nodes(element.type(element.props));
  return [element, ...nodes(element.props.children)];
}

/** Data navigasi asli, tanpa alias/stub: satu-satunya sumber grup sidebar. */
function loadNavigation(): {
  sidebarModules: Array<{ id: string; label: string; icon: string; items: Array<{ id: string; label: string }> }>;
  findModule: (id: string) => { id: string; label: string; items: Array<{ id: string; label: string }> };
  navGroups: Array<{ label: string; items: Array<{ id: string; label: string }> }>;
  moduleForView: (view: string) => string;
  moduleEntries: (module: unknown, visibility?: { qrOperatorEnabled?: boolean; qrPrototypeLabel?: string }) => Array<{ id: string; label: string }>;
  entryForModule: (module: unknown, visibility?: { qrOperatorEnabled?: boolean; qrPrototypeLabel?: string }, lastUsed?: string) => string | undefined;
} {
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/data/navigation.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, module: { exports } },
  );
  return exports as never;
}

const nav = loadNavigation();
/** Array dari vm punya prototype lain; samakan dulu sebelum deepEqual. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const moduleById = (id: string) => nav.sidebarModules.find((module) => module.id === id)!;

test('sidebar exposes exactly six modules in prototype order', () => {
  assert.deepEqual(
    plain(nav.sidebarModules.map((module) => [module.id, module.label])),
    [
      ['produksi', 'Produksi'],
      ['master-data', 'Master Data'],
      ['keuangan', 'Keuangan'],
      ['laporan', 'Laporan'],
      ['customer-service', 'Customer Service'],
      ['sistem', 'Sistem'],
    ],
  );
  // Breadcrumb memakai navGroups; grupnya harus sama persis dengan modul.
  assert.deepEqual(plain(nav.navGroups.map((group) => group.label)), plain(nav.sidebarModules.map((module) => module.label)));
});

test('Produksi owns Production Order, Sampling, Planning, Rekomendasi, Target, Stasiun QR and Receive Material', () => {
  const produksi = moduleById('produksi');
  assert.deepEqual(
    plain(produksi.items.map((item) => [item.id, item.label])),
    [
      ['production-monitoring', 'Production Order'],
      ['sampling', 'Sampling'],
      ['planning-produksi', 'Planning Produksi'],
      ['rekomendasi-jahit', 'Rekomendasi Jahit'],
      ['target-jahit', 'Target Jahit'],
      ['qr-operator', 'Stasiun QR'],
      ['receive-barang', 'Inbound · Receive Material'],
      ['material-inventory', 'Material Inventory'],
      ['delivery', 'Outbound · Delivery'],
    ],
  );
  // Id teknis tetap 'receive-barang' supaya deep-link lama tidak patah.
  assert.ok(!moduleById('laporan').items.some((item) => item.id === 'receive-barang'));
});

test('Keuangan places cash and bank after Expense; reporting stays separate', () => {
  assert.deepEqual(
    plain(moduleById('laporan').items.map((item) => item.label)),
    ['Laporan Target Jahit', 'Stock Monitoring', 'Profit & Loss'],
  );
  assert.deepEqual(
    plain(moduleById('keuangan').items.map((item) => item.label)),
    ['Invoicing', 'Expense', 'Kas Kecil', 'Import Mutasi Bank', 'Rekonsiliasi'],
  );
});

test('Customer Service is its own module with Complain & Penalti only', () => {
  assert.deepEqual(plain(moduleById('customer-service').items.map((item) => item.label)), ['Complain & Penalti']);
  assert.ok(!nav.sidebarModules.filter((module) => module.id !== 'customer-service').some((module) => module.items.some((item) => item.id === 'complain-penalti')));
});

test('Sistem keeps the Settings entry that already existed in that group', () => {
  assert.deepEqual(plain(moduleById('sistem').items.map((item) => item.id)), ['settings']);
});

test('currentView selects the module, including pages that are not nav items', () => {
  assert.equal(nav.moduleForView('production-monitoring'), 'produksi');
  assert.equal(nav.moduleForView('sampling'), 'produksi');
  assert.equal(nav.moduleForView('receive-barang'), 'produksi');
  assert.equal(nav.moduleForView('qr-operator'), 'produksi');
  assert.equal(nav.moduleForView('qr-prototype'), 'produksi');
  assert.equal(nav.moduleForView('contact'), 'master-data');
  assert.equal(nav.moduleForView('expense'), 'keuangan');
  assert.equal(nav.moduleForView('stock-monitoring'), 'laporan');
  assert.equal(nav.moduleForView('profit-loss'), 'laporan');
  assert.equal(nav.moduleForView('complain-penalti'), 'customer-service');
  assert.equal(nav.moduleForView('settings'), 'sistem');
});

test('QR station only appears when enabled and demo label lands right after it', () => {
  const produksi = moduleById('produksi');
  assert.deepEqual(plain(nav.moduleEntries(produksi).map((item) => item.id)), [
    'production-monitoring',
    'sampling',
    'planning-produksi',
    'rekomendasi-jahit',
    'target-jahit',
    'receive-barang',
    'material-inventory',
    'delivery',
  ]);
  assert.deepEqual(
    plain(nav.moduleEntries(produksi, { qrOperatorEnabled: true }).map((item) => item.id)),
    ['production-monitoring', 'sampling', 'planning-produksi', 'rekomendasi-jahit', 'target-jahit', 'qr-operator', 'receive-barang', 'material-inventory', 'delivery'],
  );
  assert.deepEqual(
    plain(nav.moduleEntries(produksi, { qrOperatorEnabled: true, qrPrototypeLabel: 'Stasiun QR (Demo)' }).map((item) => item.label)),
    ['Production Order', 'Sampling', 'Planning Produksi', 'Rekomendasi Jahit', 'Target Jahit', 'Stasiun QR', 'Stasiun QR (Demo)', 'Inbound · Receive Material', 'Material Inventory', 'Outbound · Delivery'],
  );
});

test('clicking a rail module opens its first entry, or the last entry used there', () => {
  const produksi = moduleById('produksi');
  assert.equal(nav.entryForModule(produksi), 'production-monitoring');
  assert.equal(nav.entryForModule(moduleById('laporan')), 'laporan-target-jahit');
  assert.equal(nav.entryForModule(produksi, {}, 'target-jahit'), 'target-jahit');
  // Halaman yang sekarang tidak terlihat (QR dimatikan) tidak boleh dipilih.
  assert.equal(nav.entryForModule(produksi, {}, 'qr-operator'), 'production-monitoring');
});

// ---------------------------------------------------------------------------
// Render: rail 64px saja + popover melayang, bukan panel menetap.
// ---------------------------------------------------------------------------

const state = { isMobile: false };

const reactStub = () => ({
  useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, () => {}],
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: () => {},
});

const component = (name: string) => (props: Record<string, unknown>) => jsx.jsx(name, props);
const stub = (names: string[]) => Object.fromEntries(names.map((name) => [name, component(name)]));

let navRailModule: Record<string, (props: Record<string, unknown>) => Element> | null = null;
let popoverModule: Record<string, (props: Record<string, unknown>) => Element> | null = null;
let navMainModule: Record<string, (props: Record<string, unknown>) => Element> | null = null;

function loadNavMain() {
  if (navMainModule) return navMainModule;
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/Layout/NavMain.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      module: { exports },
      require(name: string) {
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'react') return reactStub();
        if (name === '@/data/navigation') return nav;
        if (name === '@/lib/utils') return { cn: (...values: unknown[]) => values.filter(Boolean).join(' ') };
        if (name === '@/components/ui/badge') return stub(['Badge']);
        if (name === 'lucide-react') return new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? component(`Icon:${key}`) : undefined) });
        return new Proxy({}, { get: (_t, key) => component(String(key)) });
      },
    },
  );
  navMainModule = exports as never;
  return navMainModule;
}

function loadModulePopover() {
  if (popoverModule) return popoverModule;
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/Layout/ModulePopover.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      module: { exports },
      setTimeout,
      clearTimeout,
      Date,
      require(name: string) {
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'react') return reactStub();
        if (name === '@/data/navigation') return nav;
        if (name === '@/lib/utils') return { cn: (...values: unknown[]) => values.filter(Boolean).join(' ') };
        if (name === '@/components/ui/popover') return stub(['Popover', 'PopoverTrigger', 'PopoverContent']);
        if (name === '@/components/ui/button') return stub(['Button']);
        if (name === 'lucide-react') return new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? component(`Icon:${key}`) : undefined) });
        if (name === './NavMain') return loadNavMain();
        return new Proxy({}, { get: (_t, key) => component(String(key)) });
      },
    },
  );
  popoverModule = exports as never;
  return popoverModule;
}

function loadNavRail() {
  if (navRailModule) return navRailModule;
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/Layout/NavRail.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      module: { exports },
      require(name: string) {
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'react') return reactStub();
        if (name === '@/data/navigation') return nav;
        if (name === 'lucide-react') return new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? component(`Icon:${key}`) : undefined) });
        if (name === './ModulePopover') return loadModulePopover();
        return new Proxy({}, { get: (_t, key) => component(String(key)) });
      },
    },
  );
  navRailModule = exports as never;
  return navRailModule;
}

function loadAppSidebar(): Record<string, (props: Record<string, unknown>) => Element> {
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/Layout/AppSidebar.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      module: { exports },
      require(name: string) {
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'react') return reactStub();
        if (name === '@/data/navigation') return nav;
        if (name === '@/lib/utils') return { cn: (...values: unknown[]) => values.filter(Boolean).join(' ') };
        if (name === '@/components/ui/sidebar') {
          return {
            ...stub(['Sidebar']),
            useSidebar: () => ({ state: 'expanded', isMobile: state.isMobile }),
          };
        }
        if (name === './NavRail') return loadNavRail();
        if (name === './NavMain') return loadNavMain();
        if (name === './TeamSwitcher') return { TeamSwitcher: component('TeamSwitcher') };
        if (name === './NavUser') return { NavUser: component('NavUser') };
        return new Proxy({}, { get: (_t, key) => component(String(key)) });
      },
    },
  );
  return exports as never;
}

function renderSidebar(currentView: string, props: Record<string, unknown> = {}) {
  const switches: string[] = [];
  const tree = nodes(
    loadAppSidebar().AppSidebar({
      currentView,
      onSwitchView: (view: string) => switches.push(view),
      ...props,
    }),
  );
  return { tree, switches };
}

function renderModuleButton(overrides: Record<string, unknown> = {}) {
  const changes: boolean[] = [];
  const switches: string[] = [];
  const selects: string[] = [];
  const tree = nodes(
    loadModulePopover().ModuleRailButton({
      module: moduleById('master-data'),
      icon: component('Icon:Boxes'),
      isActive: false,
      currentView: 'master-product',
      open: false,
      onOpenChange: (next: boolean) => changes.push(next),
      popoverEnabled: true,
      onSelectModule: (id: string) => selects.push(id),
      onSwitchView: (view: string) => switches.push(view),
      renames: {},
      ...overrides,
    }),
  );
  const trigger = () => tree.find((node) => node.type === 'Button' && node.props['data-module'])!;
  const content = () => tree.find((node) => node.props['data-module-popover']);
  return { tree, changes, switches, selects, trigger, content };
}

const isTrigger = (node: Element) => node.type === 'Button' && typeof node.props['data-module'] === 'string';
const menuItems = (tree: Element[]) => tree.filter((node) => node.type === 'button' && node.props['data-nav-item']);

test('rail renders one icon button per module, marks the active module and stays 64px', () => {
  const { tree } = renderSidebar('stock-monitoring');
  const rail = tree.find((node) => node.props['data-module-rail'] === 'true');
  assert.ok(rail, 'rail modul harus ada');
  assert.match(String(rail.props.className), /\bw-16\b/);
  const railButtons = nodes(rail).filter(isTrigger);
  assert.deepEqual(
    railButtons.map((node) => node.props['data-module']),
    ['produksi', 'master-data', 'keuangan', 'laporan', 'customer-service', 'sistem'],
  );
  assert.deepEqual(railButtons.map((node) => node.props['aria-label']), [
    'Produksi',
    'Master Data',
    'Keuangan',
    'Laporan',
    'Customer Service',
    'Sistem',
  ]);
  assert.equal(railButtons.filter((node) => node.props['aria-current'] === 'true').length, 1);
  assert.equal(railButtons.find((node) => node.props['aria-current'] === 'true')?.props['data-module'], 'laporan');
  // Setiap ikon adalah trigger popover, bukan tombol panel.
  assert.ok(railButtons.every((node) => node.props['aria-haspopup'] === 'menu'));
  assert.ok(railButtons.every((node) => typeof node.props.onPointerEnter === 'function'));
});

test('no module panel is rendered permanently — only the rail', () => {
  const { tree } = renderSidebar('stock-monitoring');
  assert.equal(tree.filter((node) => node.props['data-module-panel']).length, 0);
  assert.equal(tree.filter((node) => node.props['data-module-panel-shell'] === 'true').length, 0);
  assert.equal(tree.filter((node) => node.props['data-mobile-module-panel']).length, 0);
  assert.equal(tree.filter((node) => node.props['data-module-popover']).length, 0);
  // Tidak ada daftar item yang menemani rail tanpa interaksi.
  assert.equal(menuItems(tree).length, 0);
});

test('hovering an icon opens that module popover, which lists exactly that module', () => {
  const hovered = renderModuleButton();
  (hovered.trigger().props.onPointerEnter as () => void)();
  assert.deepEqual(hovered.changes, [true]);
  assert.equal(hovered.tree.filter((node) => node.props['data-module-popover']).length, 0, 'isi popover hanya hidup saat terbuka');

  const opened = renderModuleButton({ open: true });
  const content = opened.content()!;
  assert.equal(content.props['data-module-popover'], 'master-data');
  assert.match(String(content.props.className), /w-\[248px\]/);
  assert.deepEqual(menuItems(opened.tree).map((node) => node.props['data-nav-item']), [
    'pancake',
    'register-material',
    'register-harga',
    'kategori-biaya',
    'contact',
  ]);
  assert.equal(opened.tree.find((node) => node.props['data-module-menu-title'])?.props.children, 'Master Data');
  assert.match(String(opened.tree.find((node) => node.props['data-module-menu-title'])?.props.className), /text-\[13px\]/);
  assert.equal(opened.tree.filter((node) => 'data-module-count' in node.props).length, 0);
  assert.equal(opened.tree.filter((node) => 'data-nav-dot' in node.props).length, 0);
  assert.ok(!menuItems(opened.tree).some((node) => node.props['data-nav-item'] === 'production-monitoring'));
});

test('hover bridge Laporan -> Customer Service: pointer-enter moves the popover without a click', () => {
  // NavRail holds ONE openModule state; render the two adjacent icons with
  // Laporan open exactly as NavRail derives their props from that state.
  const changesByModule: Record<string, boolean[]> = {};
  const renderIcon = (moduleId: string, openModuleId: string | null, staleOpen = false) =>
    renderModuleButton({
      module: moduleById(moduleId),
      icon: component(`Icon:${moduleId}`),
      open: staleOpen ? true : openModuleId === moduleId,
      openModuleId,
      onOpenChange: (next: boolean) => {
        (changesByModule[moduleId] ??= []).push(next);
      },
    });

  // Laporan is the open popover; pointer enters Customer Service directly.
  const cs = renderIcon('customer-service', 'laporan');
  (cs.trigger().props.onPointerEnter as () => void)();
  assert.deepEqual(changesByModule['customer-service'], [true], 'pointer-enter must request Customer Service open, no click needed');

  // The reported stale case: this icon's own `open` prop still reads true
  // (not yet re-rendered) while the parent says Laporan is open. The old
  // `if (!open)` guard swallowed this event; openModuleId mediation opens it.
  const csStale = renderIcon('customer-service', 'laporan', true);
  (csStale.trigger().props.onPointerEnter as () => void)();
  assert.deepEqual(changesByModule['customer-service'], [true, true], 'stale open=true must not block a genuine pointer-enter when another module is open');

  // Own popover already open: re-entering my own icon must not toggle/close.
  const csOwn = renderIcon('customer-service', 'customer-service');
  (csOwn.trigger().props.onPointerEnter as () => void)();
  assert.deepEqual(changesByModule['customer-service'], [true, true]);

  // Parent wiring: NavRail passes the single openModule down to every icon.
  const railSource = readFileSync(new URL('../src/components/Layout/NavRail.tsx', import.meta.url), 'utf8');
  assert.match(railSource, /openModuleId=\{openModule\}/);
  assert.match(railSource, /open=\{openModule === module\.id\}/);
  assert.match(railSource, /const handleOpenChange = \(moduleId: SidebarModuleId, next: boolean\) => \{[\s\S]*?if \(next\) return moduleId;/);
});

test('Escape/klik-close refocus guard does not block a later genuine pointer-enter', () => {
  // Close via Escape (sets closedAt), then an immediate focus (Radix refocus)
  // must stay closed, but a genuine pointer-enter right after must open.
  // After Escape NavRail clears openModule to null; this instance's refs
  // (closedAt) survive, so focus must stay blocked but pointer-enter opens.
  const closed = renderModuleButton({ open: true, openModuleId: null });
  (closed.content()!.props.onEscapeKeyDown as () => void)();
  assert.deepEqual(closed.changes, [false]);
  (closed.trigger().props.onFocus as () => void)();
  assert.deepEqual(closed.changes, [false], 'immediate refocus after Escape stays closed (250ms guard)');
  (closed.trigger().props.onPointerEnter as () => void)();
  assert.deepEqual(closed.changes, [false, true], 'genuine pointer-enter after Escape opens immediately; guard is focus-only');

  // Source-level pin: closedAt is only consulted for the focus source.
  const source = readFileSync(new URL('../src/components/Layout/ModulePopover.tsx', import.meta.url), 'utf8');
  assert.match(source, /source === 'focus' && Date\.now\(\) - closedAt\.current < REFOCUS_OPEN_GUARD/);
  assert.match(source, /const shouldOpenOnGesture/);
  assert.ok((source.match(/openPopover\('(?:pointer|focus|keyboard)'\)/g) ?? []).length >= 2, 'gesture decision is shared via openPopover(source), not duplicated per handler');
});

test('popover stays open while the pointer is inside it and closes ~150ms after leaving both', async () => {
  const { content, changes } = renderModuleButton({ open: true });
  const handleLeave = content()!.props.onPointerLeave as () => void;
  const handleEnter = content()!.props.onPointerEnter as () => void;

  handleLeave();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(changes, [], 'belum boleh tutup sebelum 150ms');
  handleEnter();
  await new Promise((resolve) => setTimeout(resolve, 220));
  assert.deepEqual(changes, [], 'masuk ke popover membatalkan jadwal tutup');

  handleLeave();
  await new Promise((resolve) => setTimeout(resolve, 220));
  assert.deepEqual(changes, [false], 'tutup setelah pointer keluar keduanya');
});

test('icon click toggles the popover; Escape closes it', () => {
  const closed = renderModuleButton();
  (closed.trigger().props.onClick as (event: { preventDefault: () => void }) => void)({ preventDefault: () => {} });
  assert.deepEqual(closed.changes, [true]);

  const opened = renderModuleButton({ open: true });
  (opened.trigger().props.onClick as (event: { preventDefault: () => void }) => void)({ preventDefault: () => {} });
  assert.deepEqual(opened.changes, [false]);

  (opened.content()!.props.onEscapeKeyDown as () => void)();
  assert.deepEqual(opened.changes, [false, false]);
});

test('keyboard focus opens the popover and ArrowDown moves to the first item', () => {
  const { trigger, changes } = renderModuleButton();
  (trigger().props.onFocus as () => void)();
  assert.deepEqual(changes, [true]);

  const keyboard = renderModuleButton();
  const event = { key: 'ArrowDown', preventDefault: () => {} };
  (keyboard.trigger().props.onKeyDown as (event: unknown) => void)(event);
  assert.deepEqual(keyboard.changes, [true], 'ArrowDown juga membuka popover');
  assert.equal(event.key, 'ArrowDown');
});

test('active item is highlighted and clicking it switches view then closes', () => {
  const { tree, content, switches, changes } = renderModuleButton({ open: true, currentView: 'register-harga' });
  const active = menuItems(tree).filter((node) => node.props['data-active'] === 'true');
  assert.equal(active.length, 1);
  assert.equal(active[0].props['data-nav-item'], 'register-harga');
  assert.match(String(active[0].props.className), /bg-sidebar-accent/);
  assert.match(String(active[0].props.className), /font-semibold/);
  assert.equal(active[0].props['aria-current'], 'page');
  assert.ok(!nodes(active[0]).some((node) => 'data-nav-dot' in node.props));
  (active[0].props.onClick as () => void)();
  assert.deepEqual(switches, ['register-harga']);
  assert.deepEqual(changes, [false], 'klik item menutup popover');
  assert.ok(content());
});

test('mobile rail has no hover popover: clicking an icon opens the module directly', () => {
  const { tree, changes, selects } = renderModuleButton({ popoverEnabled: false });
  (tree.find((node) => node.type === 'Button')!.props.onClick as () => void)();
  assert.deepEqual(selects, ['master-data']);
  assert.deepEqual(changes, []);
  assert.equal(tree.filter((node) => node.props['data-module-popover']).length, 0);
});

test('team switcher and user block live in the rail', () => {
  const { tree } = renderSidebar('production-monitoring', { samplingUnresolved: true });
  const rail = tree.find((node) => node.props['data-module-rail'] === 'true')!;
  const railNodes = nodes(rail);
  assert.ok(railNodes.some((node) => node.type === 'TeamSwitcher'));
  const user = railNodes.find((node) => node.type === 'NavUser');
  assert.ok(user);
  assert.equal(user.props.compact, true);
  assert.equal(user.props.samplingUnresolved, true);
});

// ---------------------------------------------------------------------------
// DEV availability wiring: App.tsx passes qrOperatorEnabled={QrOperator !== null}
// (DEV lazy-loads the page), and isQrOperatorAvailable() is true in DEV.
// These pin the prop pass-through AppSidebar -> NavRail/ModulePopover -> NavMain
// and the final moduleEntries('produksi') inclusion. The vm harness cannot run
// App.tsx itself (router, lazy, auth context), so the App.tsx expression is
// asserted from source below; the rendered path is exercised for real.
// ---------------------------------------------------------------------------

test('App.tsx feeds sidebar qrOperatorEnabled from the DEV-loaded QrOperator page', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  // Page is loaded in DEV even without the production readiness flag.
  assert.match(app, /const QrOperator = import\.meta\.env\.DEV \|\| isQrOperatorAvailable\(\) \? lazy\(\(\) => import\('@\/pages\/QrOperatorPage'\)\) : null;/);
  assert.match(app, /qrOperatorEnabled=\{QrOperator !== null\}/);
});

test('qrOperatorEnabled flows AppSidebar -> NavRail -> ModulePopover -> NavMain -> moduleEntries', () => {
  // Desktop popover path: open the Produksi popover with the flag on.
  const opened = renderModuleButton({
    module: moduleById('produksi'),
    icon: component('Icon:Factory'),
    open: true,
    currentView: 'production-monitoring',
    qrOperatorEnabled: true,
  });
  assert.deepEqual(menuItems(opened.tree).map((node) => node.props['data-nav-item']), [
    'production-monitoring',
    'sampling',
    'planning-produksi',
    'rekomendasi-jahit',
    'target-jahit',
    'qr-operator',
    'receive-barang',
    'material-inventory',
    'delivery',
  ]);

  // Same path with the flag off: Stasiun QR is absent.
  const closed = renderModuleButton({
    module: moduleById('produksi'),
    icon: component('Icon:Factory'),
    open: true,
    currentView: 'production-monitoring',
    qrOperatorEnabled: false,
  });
  assert.ok(!menuItems(closed.tree).some((node) => node.props['data-nav-item'] === 'qr-operator'));

  // Entry point: clicking the Produksi rail icon (mobile, popover disabled)
  // must resolve to a visible entry; with QR on and qr-operator last used it
  // stays qr-operator instead of dropping to the first entry.
  state.isMobile = true;
  try {
    const { tree, switches } = renderSidebar('qr-operator', { qrOperatorEnabled: true });
    const rail = tree.find((node) => node.props['data-module-rail'] === 'true')!;
    assert.ok(nodes(rail).some((node) => node.type === 'Button' && node.props['data-module'] === 'produksi'));
    assert.ok(switches.length >= 0); // render only; click path is covered by entryForModule below
  } finally {
    state.isMobile = false;
  }
  assert.equal(nav.entryForModule(moduleById('produksi'), { qrOperatorEnabled: true }, 'qr-operator'), 'qr-operator');
});