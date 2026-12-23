import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';

const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
const card = page.slice(page.indexOf('function BoardCardContent'), page.indexOf('function KanbanCard'));
const script = ts.transpileModule(card, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText;

type ElementProps = { children?: React.ReactNode; className?: string; [key: string]: unknown };
type Element = React.ReactElement<ElementProps>;

function walk(node: React.ReactNode, visit: (element: Element) => void): void {
  if (Array.isArray(node)) return node.forEach(child => walk(child, visit));
  if (!React.isValidElement(node)) return;
  visit(node as Element);
  walk((node.props as ElementProps).children, visit);
}

function text(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  if (!React.isValidElement(node)) return '';
  return text((node.props as ElementProps).children);
}

function render(history: { restock: number | null; repeat: number | null }, plannedQuantity = 150) {
  const calls: Array<[string, string | null]> = [];
  const BoardCardContent = runInNewContext(`${script}; BoardCardContent`, {
    React,
    OrderCardCover: 'OrderCardCover',
    ProductionDesignImage: 'ProductionDesignImage',
    ChevronDown: 'ChevronDown',
    productionCardSizes: () => 'S/M',
    cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
    T_CODE: 'font-sans',
    formatCardDate: () => '22 Feb 2027',
    kanbanOrderHistory: (konveksiCode: string, clientCode: string | null) => {
      calls.push([konveksiCode, clientCode]);
      return history;
    },
  });
  const group = {
    productNote: 'PO/03-JCR/2702/P001/B04/G0018',
    clientProductionCode: 'JCR-DRS-02_B-03',
    product: 'Lily Dress',
    brand: 'Jojocara',
    totalQty: plannedQuantity,
    photoUrl: null,
    status: 'NEW',
    workOrders: [],
  };
  const element = BoardCardContent({ group, plans: [{ plannedQuantity }] }) as React.ReactNode;
  const elements: Element[] = [];
  walk(element, item => elements.push(item));
  return { element, elements, calls };
}

function labels(elements: Element[]): string[] {
  return elements
    .filter(item => item.type === 'div' && typeof item.props.children === 'string')
    .map(item => item.props.children as string)
    .filter(value => ['Produksi', 'Restock', 'Order client', 'Repeat order', 'Qty Planning'].includes(value));
}

test('Kanban card uses kanbanOrderHistory and renders three equal metric cells', () => {
  assert.match(page, /import \{ kanbanOrderHistory \} from '@\/lib\/kanbanOrderHistory';/);
  assert.match(card, /kanbanOrderHistory\(group\.productNote, group\.clientProductionCode\)/);
  assert.match(card, /className="mt-2\.5 grid grid-cols-3 items-start divide-x divide-border text-center"/);
  assert.equal(card.match(/className="min-w-0 px-px"/g)?.length, 3);
  assert.equal(card.match(/whitespace-nowrap text-\[10px\] leading-4 tracking-tight/g)?.length, 3);
});

test('history values map zero to Pertama, positive to Ke-N, and null to dash', () => {
  const first = render({ restock: 0, repeat: 0 });
  assert.deepEqual(first.calls, [['PO/03-JCR/2702/P001/B04/G0018', 'JCR-DRS-02_B-03']]);
  assert.deepEqual(labels(first.elements), ['Produksi', 'Qty Planning', 'Order client']);
  assert.equal(text(first.element).match(/Pertama/g)?.length, 2);

  const repeat = render({ restock: 3, repeat: 1 });
  assert.deepEqual(labels(repeat.elements), ['Restock', 'Qty Planning', 'Repeat order']);
  assert.match(text(repeat.element), /Ke-3/);
  assert.match(text(repeat.element), /Ke-1/);

  const unknown = render({ restock: null, repeat: null });
  assert.deepEqual(labels(unknown.elements), ['Restock', 'Qty Planning', 'Repeat order']);
  assert.equal(text(unknown.element).match(/—/g)?.length, 2);
});

test('Qty Planning is larger with a small PCS suffix and Date Request is centered below a divider', () => {
  const { elements, element } = render({ restock: 1, repeat: 2 }, 1250);
  const pcs = elements.find(item => item.type === 'span' && text(item) === 'PCS');
  assert.ok(pcs);
  assert.match(pcs.props.className, /text-\[11px\]/);
  const qty = elements.find(item => item.type === 'div' && item.props.className?.includes('text-[16px]') && text(item).includes('1.250 PCS'));
  assert.ok(qty);
  assert.match(qty.props.className, /text-\[16px\]/);
  const date = elements.find(item => item.type === 'div' && text(item).startsWith('Date Request'));
  assert.ok(date);
  assert.match(date.props.className, /justify-center/);
  assert.match(date.props.className, /border-t/);
  assert.equal(text(element).includes('Qty Planning.'), false);
  assert.equal(text(element).includes('Date Request.'), false);
});

test('full codes stay inside a centered Lihat kode disclosure that isolates pointer, keyboard, and drag events', () => {
  const { elements, element } = render({ restock: 1, repeat: 2 });
  const details = elements.find(item => item.type === 'details');
  assert.ok(details);
  for (const handler of ['onClick', 'onPointerDown', 'onKeyDown', 'onDragStart']) {
    let stopped = 0;
    const listener = details.props[handler] as (event: { stopPropagation: () => void }) => void;
    listener({ stopPropagation: () => { stopped += 1; } });
    assert.equal(stopped, 1, handler);
  }
  const summary = elements.find(item => item.type === 'summary');
  assert.ok(summary);
  assert.match(summary.props.className, /justify-center/);
  assert.equal(text(summary), 'Lihat kode');
  assert.match(text(details), /PO\/03-JCR\/2702\/P001\/B04\/G0018/);
  assert.match(text(details), /JCR-DRS-02_B-03/);
  assert.ok(text(element).indexOf('Kode Konveksi') > text(element).indexOf('Lihat kode'));
});
