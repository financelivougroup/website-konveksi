import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';

const source = readFileSync(new URL('../src/components/OrderEntry/ClientCombobox.tsx', import.meta.url), 'utf8');

// Render the public component with primitive stand-ins, without loading client IO.
function render() {
  const ast = ts.createSourceFile('ClientCombobox.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const component = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'ClientCombobox');
  assert.ok(component);
  const jsx = (type: unknown, props: Record<string, unknown>) => ({ type, props });
  const context = vm.createContext({
    exports: {}, require: () => ({ jsx, jsxs: jsx, Fragment: 'Fragment' }),
    useState: (initial: unknown) => [initial, () => {}], useMemo: (fn: () => unknown) => fn(),
    cn: (...classes: unknown[]) => classes.filter(Boolean).join(' '),
    ...Object.fromEntries(['Popover', 'PopoverTrigger', 'PopoverContent', 'Button', 'ChevronsUpDown', 'Command', 'CommandInput', 'CommandList', 'CommandEmpty', 'CommandSeparator', 'CommandGroup', 'CommandItem', 'Plus', 'AddClientDialog'].map((name) => [name, name])),
  });
  vm.runInContext(ts.transpileModule(component.getText(ast), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } }).outputText, context);
  return context.exports.ClientCombobox({ value: '', onChange: () => {} });
}

type Element = { type: string; props: { className?: string; children?: Element | Element[] } };
function find(node: Element, type: string): Element | undefined {
  if (node.type === type) return node;
  const children = Array.isArray(node.props.children) ? node.props.children : [node.props.children];
  for (const child of children) {
    if (child && typeof child === 'object') {
      const match = find(child, type);
      if (match) return match;
    }
  }
}

test('client search fits its header and has a contained focus indicator using supported Tailwind CSS', async () => {
  const tree = render();
  const command = find(tree, 'Command');
  const input = find(tree, 'CommandInput');
  assert.ok(command?.props.className, 'search header must have local sizing and focus treatment');
  assert.ok(input?.props.className, 'input must override the taller primitive and unsupported outline-hidden');
  const result = await postcss([tailwindcss({ content: [{ raw: source }], corePlugins: { preflight: false } })]).process('@tailwind utilities;', { from: undefined });
  const rules: { selector: string; declarations: Record<string, string> }[] = [];
  result.root.walkRules((rule) => {
    const declarations: Record<string, string> = {};
    rule.walkDecls((decl) => { declarations[decl.prop] = decl.value; });
    rules.push({ selector: rule.selector, declarations });
  });
  assert.ok(rules.some((rule) => rule.selector.includes('command-input-wrapper') && rule.declarations.height === '2.75rem'));
  assert.ok(rules.some((rule) => rule.selector.includes('command-input-wrapper') && rule.declarations['flex-shrink'] === '0'));
  assert.ok(rules.some((rule) => rule.selector.includes('command-input-wrapper') && rule.selector.includes(':focus-within') && rule.declarations['--tw-ring-inset'] === 'inset'));
  assert.match(input.props.className, /\bh-9\b/);
  assert.match(input.props.className, /\bpy-0\b/);
  assert.ok(rules.some((rule) => rule.selector === '.outline-none' && rule.declarations.outline === '2px solid transparent'));
  assert.ok(rules.some((rule) => rule.declarations.width === 'var(--radix-popover-trigger-width)'), 'trigger-width utility must compile on installed Tailwind');
});
