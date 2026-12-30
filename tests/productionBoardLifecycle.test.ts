import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { moduleLimit } from '../src/lib/dashboardAccess.ts';
import ts from 'typescript';
import {
  PRODUCTION_LIFECYCLE_WRITE_ROLES,
  legacyProductionBoardStage,
  productionBalances,
  productionBoardStageForGroup,
  canAdvanceProductionToCosting,
  canApproveProductionCosting,
  canApproveProductionReceipt,
  productionAdvanceErrorMessage,
  requestMaterialsIncomplete,
} from '../src/lib/productionBoardLifecycle.ts';
import { resolveProductionLifecycleStage } from '../src/lib/productionLifecycle.ts';
import type { KanbanGroup } from '../src/lib/kanban.ts';

const group = (status = 'NEW', totals = {}): KanbanGroup => ({ status, workOrders: Object.keys(totals).length ? [totals] : [] } as KanbanGroup);
test('receipt refresh only applies server-confirmed Receive → Prepare, leaving edits and stale reads alone', async () => {
  const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
  const callback = page.slice(page.indexOf('const reconcileReceipts ='), page.indexOf('}, []);', page.indexOf('const reconcileReceipts =')) + 7);
  let stages = { a: 'RECEIVE', b: 'RECEIVE', c: 'COSTING' };
  const lifecycleRequest = { current: 1 };
  const refresh = vm.runInNewContext(`${callback} reconcileReceipts`, {
    useCallback: (fn: unknown) => fn, lifecycleRequest,
    productionOrderSvc: { fetchLifecycleStages: async () => ({ data: { a: 'PREPARE', b: 'RECEIVE', c: 'PREPARE' } }) },
    setLifecycleStages: (update: (previous: typeof stages) => typeof stages) => { stages = update(stages); },
  });
  const stale = refresh();
  lifecycleRequest.current++;
  await stale;
  assert.equal(stages.a, 'RECEIVE');
  await refresh();
  assert.deepEqual({ ...stages }, { a: 'PREPARE', b: 'RECEIVE', c: 'COSTING' });
});

/** A group that already has Work Orders: production has started. */
const started = (status = 'NEW', totals = {}): KanbanGroup => ({
  ...group(status, totals),
  sourceOrderId: 'order-1',
  workOrders: [{ id: 'wo-1', sourceOrderId: 'order-1', ...totals }],
} as KanbanGroup);
/** The snapshot Request saves together with the order, before any Pull. */
const snapshot = { snapshot: {}, marker: null, readiness: null };

test('legacy mapping does not manufacture execution from a sample or legacy progress label', () => {
  assert.equal(legacyProductionBoardStage(group('PROGRESS')), 'REQUEST');
  assert.equal(legacyProductionBoardStage(group(), snapshot), 'REQUEST');
  assert.equal(legacyProductionBoardStage(group('PROGRESS', { cuttingTotal: 10 })), 'CUTTING');
  assert.equal(legacyProductionBoardStage(group('PROGRESS', { sewingTotal: 1 })), 'PROGRESS');
  assert.equal(legacyProductionBoardStage(group('FINISHED')), 'PROGRESS');
  assert.equal(legacyProductionBoardStage(group('INVOICED')), 'PROGRESS');
});

test('saved readiness can expose Cutting without inventing any actual output', () => {
  const g = started();
  const readiness = { fabric: { ready: true }, material: { ready: true }, marker: { ready: true } };
  assert.equal(legacyProductionBoardStage(g, { snapshot: {}, marker: {}, readiness }), 'CUTTING');
  assert.deepEqual(g.workOrders.map(wo => wo.id), ['wo-1']);
});

test('a Request-stage draft with a preparation snapshot stays Request, in the lane and when opened', () => {
  const draft = { ...group('NEW'), sourceOrderId: 'order-draft', workOrders: [] } as KanbanGroup;
  const preparations = { 'order-draft': snapshot };
  // Lane placement and the opened detail read the same function, so both must say Request.
  assert.equal(productionBoardStageForGroup(draft, preparations), 'REQUEST');
  assert.equal(legacyProductionBoardStage(draft, preparations['order-draft']), 'REQUEST');
});

test('a started order with the same snapshot remains Prepare: lane composition does not move', () => {
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }), 'PREPARE');
});

test('the preparation lookup follows sourceOrderId before the first Work Order link', () => {
  const viaWorkOrder = { ...group('NEW'), sourceOrderId: undefined, workOrders: [{ id: 'wo-9', sourceOrderId: 'order-9' }] } as KanbanGroup;
  assert.equal(productionBoardStageForGroup(viaWorkOrder, { 'order-9': snapshot }), 'PREPARE');
  const viaOrder = { ...viaWorkOrder, sourceOrderId: 'order-1' } as KanbanGroup;
  assert.equal(productionBoardStageForGroup(viaOrder, {
    'order-1': { snapshot: {}, marker: null, readiness: null },
    'order-9': snapshot,
  }), 'PREPARE');
});

test('switching from a Prepare card to a Request card resets the shown stage', () => {
  // EDIT_ANY_STAGE aktif: pilihan tahap tetap dihormati walau berbeda dari tahap tersimpan.
  assert.equal(resolveProductionLifecycleStage('REQUEST', { stage: 'PREPARE', current: 'PREPARE' }), 'PREPARE');
  assert.equal(resolveProductionLifecycleStage('REQUEST', null), 'REQUEST');
});

test('page derives lane placement and the opened card from one shared helper', () => {
  const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
  assert.equal(page.split('productionBoardStageForGroup(').length - 1, 2);
  assert.doesNotMatch(page, /legacyProductionBoardStage\(/);
  assert.match(page, /const currentLifecycleStage = selectedGroup \? productionBoardStageForGroup\(selectedGroup, preparations, lifecycleStages\) : 'REQUEST'/);
  assert.match(page, /productionBoardStageForGroup\(g, preparations, lifecycleStages\) === status/);
  assert.match(page, /setViewingStage\(null\)/);
});

test('stage details have separate Prepare/Cutting slots and financial info is not a lane', () => {
  const detail = readFileSync(new URL('../src/components/Production/KanbanCardDetail.tsx', import.meta.url), 'utf8');
  assert.match(detail, /lifecycleStage === 'PREPARE'/);
  assert.match(detail, /lifecycleStage === 'CUTTING'/);
  assert.match(detail, /invoiced=\{group.status === 'INVOICED'\}/);
  const prep = readFileSync(new URL('../src/components/Production/PreparationPanel.tsx', import.meta.url), 'utf8');
  assert.match(prep, /const locked = readOnly \|\|/);
  // Semua blok Prepare memakai satu status kunci yang sama (read-only saat stage lewat).
  assert.match(prep, /<GelarKainCard orderId=\{orderId\} rows=\{rows\} picId=\{picId\} date=\{date\} people=\{people\} locked=\{locked\}/);
});

test('board stage header counts every rendered lane including Completed', () => {
  const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
  assert.match(page, /\{productionLifecycleSteps\.length\} tahap/);
  assert.match(page, /title=\{productionLifecycleSteps\.map\(step => step\.label\)\.join\(' → '\)\}/);
  assert.doesNotMatch(page, />7 tahap</);
});

test('page renders every lifecycle lane even empty, creation only in Request and no drag mutation', () => {
  const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
  assert.match(page, /productionLifecycleSteps\.map\(col =>/);
  assert.match(page, /grid-cols-8/);
  assert.match(page, /col\.status === 'REQUEST'/);
  assert.match(page, /Belum ada kartu/);
  assert.doesNotMatch(page, /handleDragEnd|DndContext|useDraggable/);
  assert.match(page, /lifecycleCurrent=\{currentLifecycleStage\}/);
  assert.match(page, /setViewingStage\(null\)/);
  assert.match(page, /onBusyChange=\{setLifecycleBusy\}/);
  // Badge Invoiced di kartu kanban dihapus atas permintaan user.
  assert.doesNotMatch(page, /group\.status === 'INVOICED'/);
});

test('an explicit server stage wins over the derived mapping for the same order', () => {
  // Derived alone says Prepare (started order + saved snapshot). The explicit
  // stage is the server's record, so it decides the lane and the opened step.
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }), 'PREPARE');
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }, { 'order-1': 'REQUEST' }), 'REQUEST');
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }, { 'order-1': 'CUTTING' }), 'CUTTING');
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }, { 'order-1': 'PROGRESS' }), 'PROGRESS');
  assert.equal(productionBoardStageForGroup(started('PROGRESS', { finishingTotal: 1 }), { 'order-1': snapshot }, { 'order-1': 'DELIVERY' }), 'DELIVERY');
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }, { 'order-1': 'COMPLETED' }), 'COMPLETED');
});

test('absent, unknown or malformed explicit stages keep the legacy mapping intact', () => {
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }, {}), 'PREPARE');
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }, { 'order-1': 'SHIPPED' }), 'PREPARE');
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }, { 'order-other': 'REQUEST' }), 'PREPARE');
  // Missing RPC data cannot prove closure.
  assert.equal(productionBoardStageForGroup(group('PROGRESS', { cuttingTotal: 10 }), {}, undefined), 'CUTTING');
  assert.equal(productionBoardStageForGroup(group('FINISHED'), {}, {}), 'PROGRESS');
});

test('Delivery mounts only the selected source order within role, module and stage limits', () => {
  const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
  const detail = readFileSync(new URL('../src/components/Production/KanbanCardDetail.tsx', import.meta.url), 'utf8');
  assert.match(detail, /lifecycleStage === 'DELIVERY'.*\{deliveryContent\}/);
  const limits = page.split('\n').find(line => line.includes('const canViewFinance ='));
  const content = page.split('deliveryContent={')[1].split('}\n                costingContent=')[0];
  const script = ts.transpileModule(`${limits} const element = ${content}; element;`, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  function render(role: import('../src/types/pipeline.ts').AppRole, overrides: { deliveryAccess?: string; readOnly?: boolean; currentLifecycleStage?: string; requestOrderId?: string } = {}) {
    return vm.runInNewContext(script, {
      PRODUCTION_LIFECYCLE_WRITE_ROLES, profile: { role }, readOnly: false, deliveryAccess: moduleLimit({ role, rules: {} }, 'delivery'),
      selectedGroup: started(), requestOrderId: 'order-1', currentLifecycleStage: 'DELIVERY',
      DeliveryPage: 'DeliveryPage', React: { createElement: (type: string, props: object) => ({ type, ...props }) }, ...overrides,
    });
  }
  for (const role of ['owner', 'inventory'] as const) {
    const element = render(role);
    assert.equal(element.type, 'DeliveryPage');
    assert.equal(element.orderId, 'order-1');
    assert.equal(element.access, 'full');
  }
  assert.equal(render('inventory', { deliveryAccess: 'edit' }).access, 'edit');
  assert.equal(render('inventory', { readOnly: true }).access, 'view');
  assert.equal(render('inventory', { deliveryAccess: 'none' }).type, 'p');
  assert.equal(render('finance').access, 'view');
  for (const role of ['staff', 'supervisor'] as const) assert.equal(render(role, { deliveryAccess: 'full' }).type, 'p');
  assert.equal(render('inventory', { currentLifecycleStage: 'PROGRESS', deliveryAccess: 'edit' }).access, 'edit');
  assert.equal(render('owner', { currentLifecycleStage: 'PROGRESS' }).access, 'full');
  assert.equal(render('inventory', { currentLifecycleStage: 'PROGRESS', readOnly: true }).access, 'view');
  assert.equal(render('finance', { currentLifecycleStage: 'PROGRESS' }).access, 'view');
  assert.equal(render('inventory', { currentLifecycleStage: 'PROGRESS', deliveryAccess: 'none' }).type, 'p');
  for (const currentLifecycleStage of ['CUTTING', 'COMPLETED']) assert.equal(render('owner', { currentLifecycleStage }).access, 'view');
  for (const requestOrderId of [undefined, 'other']) assert.equal(render('owner', { requestOrderId }).type, 'p');
});

test('Gena Pants: clamp per variation; dispatched pcs do not reduce either production gap', () => {
  const rows = [
    { orderId: 'gena', cutting: 300, sewing: 300, finished: 300, delivered: 300 },
    { orderId: 'gena', cutting: 51, sewing: 21, finished: 21, delivered: 21 },
    { orderId: 'other', cutting: 10, sewing: 10, finished: 5, delivered: 4 },
  ];
  const balances = productionBalances(rows);
  assert.deepEqual(balances.get('gena'), { sewing: 30, finishing: 30, sent: 321 });
  assert.deepEqual(balances.get('other'), { sewing: 0, finishing: 5, sent: 4 });
  rows.push({ orderId: 'gena', cutting: 0, sewing: 30, finished: 30, delivered: 0 });
  assert.deepEqual(productionBalances(rows).get('gena'), balances.get('gena'));
});

test('Delivery changes reload lifecycle and unsubscribe on unmount', () => {
  const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
  const start = page.lastIndexOf('useEffect(', page.indexOf("window.addEventListener('konveksi:delivery-changed'"));
  const effect = page.slice(start, page.indexOf('}, [reloadLifecycleStages]);', start) + '}, [reloadLifecycleStages]);'.length);
  const window = new EventTarget();
  let calls = 0;
  const cleanup = vm.runInNewContext(effect, { window, useEffect: (fn: () => unknown) => fn(), reloadLifecycleStages: () => calls++ });
  window.dispatchEvent(new Event('konveksi:delivery-changed'));
  assert.equal(calls, 1);
  cleanup();
  window.dispatchEvent(new Event('konveksi:delivery-changed'));
  assert.equal(calls, 1);
});

test('the explicit stage follows sourceOrderId before the first Work Order link', () => {
  const viaWorkOrder = { ...group('NEW'), sourceOrderId: undefined, workOrders: [{ id: 'wo-9', sourceOrderId: 'order-9' }] } as KanbanGroup;
  assert.equal(productionBoardStageForGroup(viaWorkOrder, {}, { 'order-9': 'PREPARE' }), 'PREPARE');
  const viaOrder = { ...viaWorkOrder, sourceOrderId: 'order-1' };
  assert.equal(productionBoardStageForGroup(viaOrder, {}, { 'order-1': 'CUTTING', 'order-9': 'PREPARE' }), 'CUTTING');
});

test('Costing is offered only on Request to a production-write role', () => {
  for (const role of ['owner', 'inventory', 'finance'] as const) {
    assert.equal(canAdvanceProductionToCosting('REQUEST', role), true, role);
  }
  for (const role of ['admin', 'viewer', 'staff', null, undefined] as unknown as (string | null | undefined)[]) {
    assert.equal(canAdvanceProductionToCosting('REQUEST', role as never), false, String(role));
  }
  for (const stage of ['COSTING', 'RECEIVE', 'PREPARE', 'CUTTING', 'PROGRESS', 'DELIVERY', 'COMPLETED', 'NEW', '']) {
    assert.equal(canAdvanceProductionToCosting(stage, 'owner'), false, stage);
  }
});

test('owner or supervisor approves Costing, only while the order waits in Costing', () => {
  assert.equal(canApproveProductionCosting('COSTING', 'owner'), true);
  assert.equal(canApproveProductionCosting('COSTING', 'supervisor'), true);
  assert.equal(canApproveProductionCosting('COSTING', 'finance'), true);
  for (const role of ['inventory', 'staff', 'admin', null, undefined] as unknown as (string | null | undefined)[]) {
    assert.equal(canApproveProductionCosting('COSTING', role as never), false, String(role));
  }
  for (const stage of ['REQUEST', 'RECEIVE', 'PREPARE', 'CUTTING', 'PROGRESS', 'DELIVERY', 'COMPLETED']) {
    assert.equal(canApproveProductionCosting(stage, 'owner'), false, stage);
  }
});

test('owner or supervisor approves receipt, only while the order waits in Receive', () => {
  assert.equal(canApproveProductionReceipt('RECEIVE', 'owner'), true);
  assert.equal(canApproveProductionReceipt('RECEIVE', 'supervisor'), true);
  assert.equal(canApproveProductionReceipt('RECEIVE', 'finance'), true);
  for (const role of ['inventory', 'staff', 'admin', null, undefined] as unknown as (string | null | undefined)[]) {
    assert.equal(canApproveProductionReceipt('RECEIVE', role as never), false, String(role));
  }
  for (const stage of ['REQUEST', 'COSTING', 'PREPARE', 'CUTTING', 'PROGRESS', 'DELIVERY', 'COMPLETED']) {
    assert.equal(canApproveProductionReceipt(stage, 'owner'), false, stage);
  }
});

test('server refusals become actionable Indonesian sentences', () => {
  assert.match(productionAdvanceErrorMessage('INCOMPLETE_PLANS: variation without planned quantity'), /Qty Planning[\s\S]*setiap variasi/);
  assert.match(productionAdvanceErrorMessage('REQUEST_SAMPLE_REQUIRED'), /sample Completed/);
  assert.match(productionAdvanceErrorMessage('INELIGIBLE_SAMPLE'), /sample Completed/);
  assert.match(productionAdvanceErrorMessage('PRICE_NOT_APPROVABLE'), /Harga per potong belum lengkap/);
  assert.match(productionAdvanceErrorMessage('MATERIAL_NOT_RECEIVED'), /Penerimaan material client belum lengkap/);
  assert.match(productionAdvanceErrorMessage('PREPARATION_NOT_READY'), /Preparation belum siap/);
  assert.match(productionAdvanceErrorMessage('MARKER_NOT_READY'), /Gelar kain belum diisi[\s\S]*Cutting/);
  assert.doesNotMatch(productionAdvanceErrorMessage('MARKER_NOT_READY'), /marker final/i);
  assert.match(productionAdvanceErrorMessage('FORBIDDEN'), /tidak berwenang/);
  assert.equal(productionAdvanceErrorMessage('boom'), 'boom');
  assert.match(productionAdvanceErrorMessage(undefined), /gagal dipindahkan/);
});

/** Run the page's real click handler with injected state instead of a copy. */
function pageHandler() {
  const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
  const start = page.indexOf('const advanceSelectedStage = async (target:');
  assert.ok(start >= 0, 'page exposes the lifecycle advance handler');
  const open = page.indexOf('{', page.indexOf('=>', start));
  let depth = 0;
  let end = -1;
  for (let index = open; index < page.length; index += 1) {
    if (page[index] === '{') depth += 1;
    else if (page[index] === '}') {
      depth -= 1;
      if (depth === 0) { end = index; break; }
    }
  }
  assert.ok(end > open, 'handler body is balanced');
  const source = `function make(ctx) {
    const { selectedGroup, stageBusy, requestHasSample, lifecycleBusy, currentLifecycleStage, productionOrderSvc, productionAdvanceErrorMessage, setStageBusy, setStageError, setLifecycleStages, setViewingStage, showToast, reloadLifecycleStages, reloadIntake } = ctx;
    const handler = async (target) => {${page.slice(open + 1, end)}};
    return handler;
  }
  exports.make = make;`;
  const exports: { make?: (ctx: unknown) => (target: 'COSTING' | 'RECEIVE' | 'PREPARE') => Promise<void> } = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, Error, requestMaterialsIncomplete });
  assert.ok(exports.make);
  return exports.make;
}

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

function handlerContext(selectedGroup: KanbanGroup, reply: { data: { stage: string } | null; error: Error | null }, requestHasSample = true,
  sourcing: { data: { orderId: string; saved: boolean; rows: Array<{ materialId: string; category: string; unit: string; qtyPerPiece: number | null; providedBy: string | null; unitPrice: number | null }> } | null; error: Error | null } = {
    data: { orderId: 'order-1', saved: true, rows: [{ materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: 1.5, providedBy: 'CLIENT', unitPrice: null }] },
    error: null,
  }) {
  const calls: unknown[] = [];
  const sourcingCalls: string[] = [];
  const stages: Record<string, string>[] = [];
  const errors: (string | null)[] = [];
  const busy: boolean[] = [];
  const viewed: unknown[] = [];
  const toasts: string[] = [];
  let reloaded = 0;
  const handler = pageHandler()({
    selectedGroup,
    stageBusy: false, requestHasSample, lifecycleBusy: false,
    currentLifecycleStage: 'REQUEST',
    productionOrderSvc: {
      advanceLifecycle: async (input: unknown) => { calls.push(input); return reply; },
      fetchMaterialSourcing: async (orderId: string) => { sourcingCalls.push(orderId); return sourcing; },
    },
    productionAdvanceErrorMessage,
    setStageBusy: (value: boolean) => busy.push(value),
    setStageError: (value: string | null) => errors.push(value),
    setLifecycleStages: (updater: (previous: Record<string, string>) => Record<string, string>) => stages.push(updater({})),
    setViewingStage: (value: unknown) => viewed.push(value),
    showToast: (value: string) => toasts.push(value),
    reloadLifecycleStages: async () => { reloaded += 1; },
    reloadIntake: () => {},
  });
  return { handler, calls, sourcingCalls, stages, errors, busy, viewed, toasts, reloaded: () => reloaded };
}

test('clicking Ajukan ke Costing advances the selected order and pins the returned stage', async () => {
  const ctx = handlerContext(started(), { data: { stage: 'COSTING' }, error: null });
  await ctx.handler('COSTING');
  assert.deepEqual(plain(ctx.calls), [{ orderId: 'order-1', target: 'COSTING', expectedStage: 'REQUEST' }]);
  assert.deepEqual(plain(ctx.stages), [{ 'order-1': 'COSTING' }]);
  assert.deepEqual(plain(ctx.errors), [null]);
  assert.deepEqual(ctx.busy, [true, false]);
  assert.deepEqual(plain(ctx.viewed), [null]);
  assert.equal(ctx.reloaded(), 1);
  // The lane moved because the same map feeds productionBoardStageForGroup.
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }, ctx.stages[0]), 'COSTING');
});

test('Costing requires a saved sample, not merely a local selection', async () => {
  const ctx = handlerContext(started(), { data: { stage: 'COSTING' }, error: null }, false);
  await ctx.handler('COSTING');
  assert.deepEqual(ctx.calls, []);
  assert.match(ctx.errors.at(-1) ?? '', /sample.*Costing/i);
});

test('Costing is blocked before the RPC when Request materials are unsaved or blank', async () => {
  const ctx = handlerContext(started(), { data: { stage: 'COSTING' }, error: null }, true, {
    data: { orderId: 'order-1', saved: false, rows: [{ materialId: 'KAIN-01', category: 'fabric', unit: 'm', qtyPerPiece: null, providedBy: null, unitPrice: null }] },
    error: null,
  });
  await ctx.handler('COSTING');
  assert.deepEqual(ctx.calls, []);
  assert.deepEqual(ctx.sourcingCalls, ['order-1']);
  assert.match(ctx.errors.at(-1) ?? '', /sumber material Request/);
  assert.deepEqual(ctx.busy, [true, false]);
});

test('REQUEST_MATERIALS_REQUIRED maps to a Request-material sentence', () => {
  assert.match(productionAdvanceErrorMessage('REQUEST_MATERIALS_REQUIRED'), /sumber material Request/);
});

test('Request material completeness rejects blank rows and accepts positive rates with suppliers', () => {
  assert.equal(requestMaterialsIncomplete([]), true);
  assert.equal(requestMaterialsIncomplete([{ materialId: 'KAIN-01', unit: 'm', qtyPerPiece: null, providedBy: null }]), true);
  assert.equal(requestMaterialsIncomplete([{ materialId: 'KAIN-01', unit: 'm', qtyPerPiece: 1.5, providedBy: null }]), true);
  assert.equal(requestMaterialsIncomplete([{ materialId: 'KAIN-01', unit: 'm', qtyPerPiece: 0, providedBy: 'CLIENT' }]), true);
  assert.equal(requestMaterialsIncomplete([{ materialId: 'KAIN-01', unit: 'm', qtyPerPiece: 1.5, providedBy: 'CLIENT' }]), false);
});

test('an approved receipt advances to Prepare with the stage the user saw', async () => {
  const ctx = handlerContext(started(), { data: { stage: 'PREPARE' }, error: null });
  await ctx.handler('PREPARE');
  assert.deepEqual(plain(ctx.calls), [{ orderId: 'order-1', target: 'PREPARE', expectedStage: 'REQUEST' }]);
});

test('a refused advance surfaces the mapped message and leaves the lane map untouched', async () => {
  const reply = { data: null, error: new Error('MATERIAL_NOT_RECEIVED') };
  const ctx = handlerContext(started(), reply);
  await ctx.handler('PREPARE');
  assert.deepEqual(plain(ctx.stages), []);
  assert.match(ctx.errors.at(-1) ?? '', /Penerimaan material client belum lengkap/);
  assert.deepEqual(ctx.busy, [true, false]);
  assert.equal(ctx.reloaded(), 0);
  assert.equal(productionBoardStageForGroup(started(), { 'order-1': snapshot }, {}), 'PREPARE');
});

test('header has no advance controls; Request auto-advances to Costing and Costing ACC is adjacent', () => {
  const page = readFileSync(new URL('../src/pages/ProductionMonitoring.tsx', import.meta.url), 'utf8');
  const actions = page.split('lifecycleActions={')[1].split('newContent={')[0];
  // Header hanya berisi tombol diskusi; kontrol advance dipindah keluar header.
  assert.doesNotMatch(actions, /Ajukan ke Costing/);
  assert.doesNotMatch(actions, /ACC Costing/);
  assert.doesNotMatch(actions, /ACC Penerimaan/);
  assert.doesNotMatch(actions, /canAdvanceProductionToCosting/);
  assert.doesNotMatch(actions, /canApproveProductionCosting/);
  assert.doesNotMatch(actions, /canApproveProductionReceipt/);
  assert.match(actions, /role="alert"[\s\S]*stageError/);
  // Request submit menyimpan lalu otomatis mengajukan ke Costing.
  assert.match(page, /currentLifecycleStage === 'REQUEST' && !readOnly\) void advanceRequestAfterSave\(detail\.id\)/);
  assert.match(page, /const advanceRequestAfterSave = async[\s\S]*?target: 'COSTING',\s*expectedStage: 'REQUEST'/);
  // Submit Costing menutup detail sehingga kartu kembali ke Kanban.
  assert.match(page, /onSubmitted=\{\(\) => \{ setSelectedGroup\(null\); showToast\('Costing tersimpan\.'\); void refreshAfterOrderSave\(\); \}\}/);
  // ACC Costing milik Owner ada di panel Costing (bersebelahan dengan Submit) dan maju ke Receive.
  assert.match(page, /<CostingPanel[\s\S]*?onApprove=\{async \(\) => \{ await advanceSelectedStage\('RECEIVE'\); \}\}/);
  const costing = readFileSync(new URL('../src/components/Production/CostingPanel.tsx', import.meta.url), 'utf8');
  assert.match(costing, /canApproveProductionCosting\(stage, profile\.role\)/);
  assert.match(costing, /ACC Costing/);
  assert.ok(costing.indexOf('ACC Costing') < costing.indexOf("'Submit'"), 'ACC Costing bersebelahan dengan Submit');
  assert.match(costing, /disabled=\{busy\}/, 'aksi Costing busy-safe');
  assert.doesNotMatch(page, /production_lifecycle_advance/);
  assert.doesNotMatch(page, /randomUUID/);
  assert.match(page, /fetchLifecycleStages\(\)/);
  assert.match(page, /await reloadLifecycleStages\(\)/);
  assert.match(page, /<ReceiveSummary key=\{orderId\} orderId=\{orderId\} clientName=\{selectedGroup\.brand\} onOpen=\{onOpenReceiveBarang\}\s+onReconcile=\{currentLifecycleStage === 'RECEIVE' && !lifecycleBusy && !stageBusy \? reconcileReceipts : undefined\}/);
});