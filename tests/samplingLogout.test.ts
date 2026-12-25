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
  return [element, ...nodes(element.props.children)];
}
function harness(unresolved: boolean, confirm: boolean, roleTitle?: string) {
  const states: unknown[] = [];
  let cursor = 0;
  let signOuts = 0;
  const warnings: string[] = [];
  const exports: { NavUser?: (props: object) => Element } = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/Layout/NavUser.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, window: { confirm: (message: string) => { warnings.push(message); return confirm; } },
    require(name: string) {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return { useState(initial: unknown) { const index = cursor++; if (!(index in states)) states[index] = initial; return [states[index], (next: unknown) => { states[index] = next; }]; } };
      if (name === '@/contexts/AuthContext') return { useAuth: () => ({ profile: { displayName: 'TEST', role: 'owner' }, signOut: async () => { signOuts++; } }) };
      return new Proxy({}, { get: (_, key) => String(key) });
    },
  });
  const item = () => { cursor = 0; return nodes(exports.NavUser!({ samplingUnresolved: unresolved })).find(node => node.type === 'DropdownMenuItem')!; };
  const menu = () => { cursor = 0; return nodes(exports.NavUser!({ roleTitle })); };
  return { menu, click: () => (item().props.onClick as () => void)(), disabled: () => item().props.disabled, warnings, signOuts: () => signOuts };
}

test('cancelled voluntary logout preserves unresolved Sampling and keeps logout usable', async () => {
  const h = harness(true, false);
  h.click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.signOuts(), 0);
  assert.equal(h.disabled(), false);
  assert.equal(h.warnings.length, 1);
  assert.match(h.warnings[0], /Sampling/);
  assert.match(h.warnings[0], /server/);
});

test('explicit confirmation permits logout despite unresolved Sampling', async () => {
  const h = harness(true, true);
  h.click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.warnings.length, 1);
  assert.equal(h.signOuts(), 1);
});

test('ordinary logout does not prompt', async () => {
  const h = harness(false, false);
  h.click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.warnings.length, 0);
  assert.equal(h.signOuts(), 1);
});

test('only Sampling unresolved state is wired from App through sidebar to voluntary logout', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const sidebar = readFileSync(new URL('../src/components/Layout/AppSidebar.tsx', import.meta.url), 'utf8');
  assert.match(app, /<AppSidebar[\s\S]*?samplingUnresolved=\{samplingUnresolved\}/);
  assert.match(sidebar, /<NavUser samplingUnresolved=\{samplingUnresolved\}/);
});

test('menu akun menyebut siapa yang masuk dan perannya', () => {
  const text = (roleTitle?: string) => {
    const label = harness(false, false, roleTitle).menu().find(node => node.type === 'DropdownMenuLabel')!;
    return nodes(label.props.children).map(node => String(node.props.children)).join(' · ');
  };
  assert.equal(text('Leader'), 'TEST · Leader');
  assert.equal(text(), 'TEST · Owner', 'tanpa nama peran dari server memakai peran dasarnya');
});
