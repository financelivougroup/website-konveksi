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
function renderSidebar(collapsed: boolean, samplingActive: boolean) {
  const switches: string[] = [];
  function load(file: string): Record<string, (props: object) => Element> {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../src/components/Layout/${file}.tsx`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText, {
      exports,
      require(name: string) {
        if (name === 'react/jsx-runtime') return jsx;
        if (name === 'react') return { useState: () => [{}, () => {}] };
        if (name === './NavMain') return load('NavMain');
        if (name === '@/lib/utils') return { cn: (...values: unknown[]) => values.filter(Boolean).join(' ') };
        if (name === '@/data/mockData') return { navGroups: [
          { label: 'Produksi', items: [{ id: 'production-monitoring', label: 'Production Order', icon: 'Layers' }] },
          { label: 'Master Data', items: [{ id: 'contact', label: 'Contacts', icon: 'Contact' }] },
        ] };
        if (name === '@/components/ui/sidebar') return new Proxy({ useSidebar: () => ({ state: collapsed ? 'collapsed' : 'expanded' }) }, { get: (target, key) => key in target ? target[key as keyof typeof target] : String(key) });
        return new Proxy({}, { get: (_, key) => String(key) });
      },
    });
    return exports;
  }
  return {
    tree: nodes(load('AppSidebar').AppSidebar({ currentView: 'production-monitoring', samplingActive, samplingUnresolved: true, onSwitchView: (view: string) => switches.push(view) })),
    switches,
  };
}

for (const collapsed of [false, true]) {
  test(`Sampling shares Production Order menu and icon alignment when ${collapsed ? 'collapsed' : 'expanded'}`, () => {
    const { tree, switches } = renderSidebar(collapsed, true);
    const menus = tree.filter(node => node.type === 'SidebarMenu');
    const firstButtons = nodes(menus[0]).filter(node => node.type === 'SidebarMenuButton');
    assert.deepEqual(firstButtons.map(node => node.props.tooltip), ['Sampling', 'Production Order']);
    const allButtons = tree.filter(node => node.type === 'SidebarMenuButton');
    assert.equal(allButtons.filter(node => node.props.tooltip === 'Sampling').length, 1);
    assert.equal(tree.filter(node => node.type === 'SidebarGroup').length, 2);
    const [sampling, production] = firstButtons;
    const iconWrapper = (button: Element) => nodes(button).find(node => node.type === 'div')!;
    assert.equal(iconWrapper(sampling).props.className, iconWrapper(production).props.className);
    assert.match(String(iconWrapper(sampling).props.className), /size-4.*group-data-\[collapsible=icon\]:size-7/);
    assert.equal(nodes(sampling).find(node => node.type === 'FlaskConical')?.props.className, 'size-4');
    assert.equal(sampling.props.isActive, true);
    assert.equal(production.props.isActive, false);
    (sampling.props.onClick as () => void)();
    (production.props.onClick as () => void)();
    assert.deepEqual(switches, ['sampling', 'production-monitoring']);
    assert.equal(tree.find(node => node.type === 'NavUser')?.props.samplingUnresolved, true);
  });
}

test('Production Order is active instead of Sampling after leaving Sampling', () => {
  const { tree } = renderSidebar(false, false);
  const buttons = tree.filter(node => node.type === 'SidebarMenuButton');
  assert.equal(buttons.find(node => node.props.tooltip === 'Sampling')?.props.isActive, false);
  assert.equal(buttons.find(node => node.props.tooltip === 'Production Order')?.props.isActive, true);
});
