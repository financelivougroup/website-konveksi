import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import * as expenseCategories from '../src/lib/expenseCategories.ts';
import * as selectionLib from '../src/lib/expenseCategorySelection.ts';
import type { ExpenseCategory } from '../src/lib/expenseCategories.ts';

const cat = (
  id: number,
  level: ExpenseCategory['level'],
  parentId: number | null,
  name: string,
  sortOrder = id,
  isActive = true,
): ExpenseCategory => ({ id, level, parentId, name, sortOrder, isActive });

// Hiding the Type control does not activate archived branches for new requests.
const rows: ExpenseCategory[] = [
  cat(1, 'type', null, 'EXPENSE', 1, true),
  cat(2, 'type', null, 'ARCHIVE', 2, false),
  cat(3, 'main', 1, 'MANPOWER', 1, true),
  cat(4, 'main', 2, 'LEGACY', 1, true),
  cat(5, 'main', 1, 'OLD', 2, false),
  cat(6, 'sub', 4, 'LEGACY SUB', 1, true),
  cat(7, 'item', 6, 'LEGACY ITEM', 1, true),
];

interface Element { type: unknown; props: Record<string, unknown> }

function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [element, ...nodes(element.props.children)];
}

function cascadeHarness() {
  const components: Record<string, (props: Record<string, unknown>) => Element> = {};
  const code = ts.transpileModule(
    readFileSync(new URL('../src/components/ExpenseCategoryCascade.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
  ).outputText;
  vm.runInNewContext(code, {
    exports: components,
    require: (name: string) => {
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react') return { useMemo: (factory: () => unknown) => factory() };
      if (name === '@/components/AppSelect') return { AppSelect: 'AppSelect' };
      if (name === '@/lib/expenseCategories') return expenseCategories;
      throw new Error(name);
    },
  });
  return components.ExpenseCategoryCascade;
}

test('hidden Type lists active Main Categories under active Types and derives the parent', () => {
  const ExpenseCategoryCascade = cascadeHarness();
  const changes: unknown[] = [];
  const tree = ExpenseCategoryCascade({
    rows,
    value: selectionLib.EMPTY_SELECTION,
    onChange: (next: unknown) => changes.push(next),
    hiddenLevels: ['type'],
  });

  const selects = nodes(tree).filter((node) => node.type === 'AppSelect');
  assert.deepEqual(selects.map((node) => node.props.label), ['Main Category', 'Sub Category', 'Item']);

  const main = selects[0];
  assert.equal(main.props.disabled, false);
  const options = main.props.options as Array<{ value: string; label: string }>;
  assert.deepEqual(options.map((option) => [option.value, option.label]), [
    ['3', 'MANPOWER'],
  ]);

  (main.props.onValueChange as (value: string) => void)('3');
  assert.deepEqual({ ...(changes[0] as Record<string, unknown>) }, {
    typeId: 1, mainId: 3, subId: null, itemId: null,
  });
});

test('saved trail under a hidden Type still reads back as full IDs and names', () => {
  assert.deepEqual(
    selectionLib.selectionFromEntry(rows, { categoryId: 6, itemId: 7 }),
    { typeId: 2, mainId: 4, subId: 6, itemId: 7 },
  );
  assert.deepEqual(
    selectionLib.selectionFromNames(rows, ['ARCHIVE', 'LEGACY', 'LEGACY SUB', 'LEGACY ITEM']),
    { typeId: 2, mainId: 4, subId: 6, itemId: 7 },
  );
  assert.deepEqual(
    selectionLib.selectionNames(rows, { typeId: 2, mainId: 4, subId: 6, itemId: 7 }),
    { typeName: 'ARCHIVE', mainCategoryName: 'LEGACY', subCategoryName: 'LEGACY SUB', itemName: 'LEGACY ITEM' },
  );
});
