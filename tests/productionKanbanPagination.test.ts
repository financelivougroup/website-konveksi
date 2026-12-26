import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';

const source = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
const column = source.slice(source.indexOf('// ===== KanbanColumn'), source.indexOf('// ===== Filter & Sort'));
const script = ts.transpileModule(column, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText;

test('production Kanban cover shows the product without a sample subtitle', () => {
  const card = source.slice(source.indexOf('function BoardCardContent('), source.indexOf('function KanbanCard('));
  assert.match(card, /<OrderCardCover product=\{group.product\}/);
  assert.doesNotMatch(card, /otherName=|Sample:/);
});

function mountLane() {
  let page = 1;
  const render = runInNewContext(`${script}; KanbanColumn`, {
    React, BOARD_DOTS: {}, cn: () => '', KanbanPagination: 'pagination', Button: 'button',
    KanbanCard: 'card', BoardCardContent: 'draft', productionDesign: () => undefined,
    useState: () => [page, (next: number) => { page = next; }],
  });
  return (count = 11) => {
    const groups = Array.from({ length: count - 1 }, (_, i) => ({
      productNote: `G${i}`, workOrders: [{ createdAt: `2026-11-${20 - i}T12:00:00Z` }],
    }));
    const drafts = [{ id: 'draft', productionCode: 'D', createdAt: '2026-11-19T15:00:00Z' }];
    const [header, list, footer] = render({ groups, drafts, label: 'Request', children: 'Create', sampleName: () => null }).props.children;
    const cards = React.Children.toArray(list.props.children).filter(React.isValidElement<{ group?: { productNote: string }; children: React.ReactElement<{ group: { productNote: string } }> }>);
    return {
      total: header.props.children.at(-1).props.children,
      codes: cards.map(card => (card.props.group ?? card.props.children.props.group).productNote),
      listKey: list.key, pager: footer.props,
    };
  };
}

test('production paginates drafts and groups together, newest first, independently per lane', () => {
  const a = mountLane(), b = mountLane();
  const first = a();
  assert.equal(first.total, 11);
  assert.equal(first.pager.total, 11);
  assert.deepEqual(first.codes, ['G0', 'D', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8']);
  first.pager.onPageChange(2);
  assert.deepEqual(a().codes, ['G9']);
  assert.notEqual(a().listKey, first.listKey, 'new page starts with a fresh scroll container');
  assert.equal(b().pager.page, 1);
  assert.equal(a(10).pager.page, 1);
  assert.equal(a().pager.page, 1, 'a moved card does not leave a stale page behind');
});
