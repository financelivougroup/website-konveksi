import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('standalone Order Entry is absent from navigation, page composition, and price-register jumps', () => {
  const nav = read('data/navigation.ts').split('export const sidebarModules')[1];
  assert.ok(nav);
  assert.doesNotMatch(nav, /id: 'order-entry'/);
  assert.doesNotMatch(read('App.tsx'), /<OrderEntry\s|import OrderEntry from/);
  assert.doesNotMatch(read('pages/RegisterHargaPage.tsx'), /id: 'order-entry'/);
});

test('production NEW column exposes creation and retained drafts using the existing guarded dialog', () => {
  const page = read('pages/ProductionMonitoring.tsx');
  assert.match(page, /col.status === 'REQUEST'[\s\S]*Create New Order/);
  assert.match(page, /order.status === 'DRAFT'/);
  assert.match(page, /sourceOrderId: order.id[\s\S]*status: 'NEW', workOrders: \[\]/);
  assert.match(page, /<OrderEntryDialog/);
  assert.match(page, /startSavedProductionOrder\(detail.id, currentDisplayName, workOrderSvc.pullFromProductionOrder\)/);
});
