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

function loadNavigation() {
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/data/navigation.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, module: { exports } },
  );
  return exports as any;
}

const nav = loadNavigation();
const produksi = nav.sidebarModules.find((module: { id: string }) => module.id === 'produksi');

function loadNavMain(): Record<string, (props: Record<string, unknown>) => Element> {
  const exports: Record<string, unknown> = {};
  const component = (name: string) => (props: Record<string, unknown>) => jsx.jsx(name, props);
  const stub = (names: string[]) => Object.fromEntries(names.map((name) => [name, component(name)]));
  vm.runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/Layout/NavMain.tsx', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      module: { exports },
      require(name: string) {
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'react') return { useState: (initial: unknown) => [initial, () => {}], useRef: (initial: unknown) => ({ current: initial }), useEffect: () => {} };
        if (name === '@/data/navigation') return nav;
        if (name === '@/lib/utils') return { cn: (...values: unknown[]) => values.filter(Boolean).join(' ') };
        if (name === '@/components/ui/badge') return stub(['Badge']);
        if (name === 'lucide-react') return new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? component(`Icon:${key}`) : undefined) });
        return new Proxy({}, { get: (_t, key) => component(String(key)) });
      },
    },
  );
  return exports as never;
}

/** Isi popover modul Produksi dirender langsung lewat NavMain. */
function renderMenu(props: Record<string, unknown>) {
  const switches: string[] = [];
  const navigated: string[] = [];
  const tree = nodes(
    loadNavMain().NavMain({
      module: produksi,
      currentView: 'production-monitoring',
      onSwitchView: (view: string) => switches.push(view),
      onNavigate: (view: string) => navigated.push(view),
      renames: {},
      ...props,
    }),
  );
  const buttons = tree.filter((node) => node.type === 'button' && typeof node.props['data-nav-item'] === 'string');
  return { tree, switches, navigated, buttons };
}

const labels = (buttons: Element[]) => buttons.map((node) => String(node.props['aria-label']));

test('Sampling sits in the Produksi popover exactly once, behind Production Order', () => {
  const { buttons, tree } = renderMenu({ samplingActive: false });
  assert.deepEqual(labels(buttons), [
    'Production Order',
    'Sampling',
    'Planning Produksi',
    'Target Jahit',
    'Receive Material',
  ]);
  assert.equal(tree.find((node) => node.props['data-module-menu-title'])?.props.children, 'Produksi');
});

test('samplingActive highlights Sampling instead of Production Order', () => {
  const { buttons, switches, navigated } = renderMenu({ currentView: 'sampling' });
  assert.equal(buttons.filter((node) => node.props['data-active'] === 'true').length, 1);
  assert.equal(buttons.find((node) => node.props['data-nav-item'] === 'sampling')?.props['data-active'], 'true');
  assert.equal(buttons.find((node) => node.props['data-nav-item'] === 'production-monitoring')?.props['data-active'], 'false');
  const sampling = buttons.find((node) => node.props['data-nav-item'] === 'sampling')!;
  (sampling.props.onClick as () => void)();
  assert.deepEqual(switches, ['sampling']);
  assert.deepEqual(navigated, ['sampling']);
});

test('Production Order is active again after leaving Sampling', () => {
  const { buttons } = renderMenu({ currentView: 'production-monitoring' });
  assert.equal(buttons.find((node) => node.props['data-nav-item'] === 'sampling')?.props['data-active'], 'false');
  assert.equal(buttons.find((node) => node.props['data-nav-item'] === 'production-monitoring')?.props['data-active'], 'true');
});

test('Stasiun QR follows the old enable rule, demo label included when provided', () => {
  const disabled = renderMenu({ qrOperatorEnabled: false });
  assert.ok(!labels(disabled.buttons).includes('Stasiun QR'));

  const enabled = renderMenu({ qrOperatorEnabled: true, qrPrototypeLabel: 'Stasiun QR (Demo)' });
  assert.deepEqual(labels(enabled.buttons), [
    'Production Order',
    'Sampling',
    'Planning Produksi',
    'Target Jahit',
    'Stasiun QR',
    'Stasiun QR (Demo)',
    'Receive Material',
  ]);
});

test('samplingUnresolved still reaches the user block for the logout guard', () => {
  const sidebar = readFileSync(new URL('../src/components/Layout/AppSidebar.tsx', import.meta.url), 'utf8');
  assert.match(sidebar, /<NavUser samplingUnresolved=\{samplingUnresolved\}/);
  const navUser = readFileSync(new URL('../src/components/Layout/NavUser.tsx', import.meta.url), 'utf8');
  assert.match(navUser, /samplingUnresolved = false/);
});
