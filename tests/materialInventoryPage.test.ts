import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';
import * as inventoryModule from '../src/components/MaterialInventory/inventory.ts';
import {
  USED_STAGES, clientInventory, deliveryProofFor, formatDateDMY, loadInventory, lotRows, permissions,
  physicalCount, receivedQty, retryKeys, sisaQty, terpakaiQty, qty,
} from '../src/components/MaterialInventory/inventory.ts';

const pending = { status: 'PENDING', mine: false } as const;
test('only inventory and owner write; only a different owner decides pending counts', () => {
  for (const role of ['staff', 'finance', 'supervisor'] as const) assert.equal(permissions(role, 'full').write, false);
  assert.equal(permissions('owner', 'view').decide(pending), false);
  assert.equal(permissions('inventory', 'none').write, false);
  assert.equal(permissions('inventory', 'edit').write, true);
  assert.equal(permissions('inventory', 'full').decide(pending), false);
  const owner = permissions('owner', 'full');
  assert.equal(owner.write, true);
  assert.equal(owner.decide(pending), true);
  assert.equal(owner.decide({ ...pending, mine: true }), false);
  assert.equal(owner.decide({ ...pending, status: 'APPROVED' }), false);
  assert.equal(owner.decide({ ...pending, status: 'REJECTED' }), false);
});

const lot = { lotId: 'a', orderId: 'PO1', lot: 'A', owner: 'Client A', material: 'Katun', unit: 'm',
  onHand: 10, reserved: 3, available: 7, wip: 2, consumed: 0, waste: 0 };

function sample() {
  const second = { ...lot, lotId: 'b', orderId: 'PO2', lot: 'B', owner: 'Client B', material: 'Kain', onHand: 5, reserved: 0, available: 5 };
  const loose = { ...lot, lotId: 'c', orderId: null, lot: 'C', owner: 'Client A', material: 'Benang', unit: 'roll', onHand: 4, reserved: 0, available: 4 };
  const movement = (actionKey: string, lotId: string, kind: string, quantity: number, orderId: string | null, at: string) =>
    ({ actionKey, lotId, kind, quantity, orderId, at, note: null });
  return {
    balances: [lot, second, loose],
    movements: [
      movement('m1', 'a', 'RECEIVE', 10, 'PO1', '2026-09-01T00:00:00Z'),
      movement('m2', 'a', 'RECEIVE', 2, 'PO1', '2026-09-02T00:00:00Z'),
      movement('m3', 'a', 'ISSUE', 5, 'PO1', '2026-09-03T00:00:00Z'),
      movement('m4', 'b', 'RECEIVE', 5, 'PO2', '2026-09-04T00:00:00Z'),
      movement('m5', 'c', 'RECEIVE', 4, null, '2026-09-05T00:00:00Z'),
    ],
    counts: [
      { id: 'c1', lotId: 'a', expected: 10, actual: 8, reason: 'Hitung fisik', status: 'PENDING', mine: false },
      { id: 'c2', lotId: 'a', expected: 10, actual: 7, reason: 'Hitung fisik', status: 'REJECTED', mine: true },
      { id: 'c3', lotId: 'b', expected: 5, actual: 5, reason: 'Hitung fisik', status: 'APPROVED', mine: false },
    ],
    requirements: [
      { orderId: 'PO1', material: 'Katun', unit: 'm', required: 13, bomUnit: 'm', stage: 'CUTTING', actual: 0, waste: 0 },
      { orderId: 'PO2', material: 'Kain', unit: 'm', required: null, bomUnit: 'm', stage: 'PROGRESS', actual: 0, waste: 0 },
    ],
    total: 5,
  };
}

test('received only totals RECEIVE movements for the lot, including every page of history', () => {
  const movements = [
    { lotId: 'a', kind: 'RECEIVE', quantity: 10 },
    { lotId: 'a', kind: 'RECEIVE', quantity: 2.5 },
    { lotId: 'a', kind: 'ISSUE', quantity: 5 },
    { lotId: 'a', kind: 'ADJUST_IN', quantity: 3 },
    { lotId: 'b', kind: 'RECEIVE', quantity: 7 },
  ];
  assert.equal(receivedQty('a', movements), 12.5);
  assert.equal(receivedQty('b', movements), 7);
  assert.equal(receivedQty('missing', movements), 0);
});

test('usage starts at CUTTING and falls back to received when the lot unit differs', () => {
  const requirement = { required: 13, unit: 'm', bomUnit: 'm', stage: 'CUTTING' };
  assert.equal(USED_STAGES.has('CUTTING'), true);
  assert.equal(USED_STAGES.has('PREPARE'), false);
  assert.equal(terpakaiQty(requirement, 5), 13);
  assert.equal(terpakaiQty({ ...requirement, stage: 'PROGRESS' }, 5), 13);
  assert.equal(terpakaiQty({ ...requirement, stage: 'COMPLETED' }, 5), 13);
  assert.equal(terpakaiQty({ ...requirement, stage: 'PREPARE' }, 5), 0);
  assert.equal(terpakaiQty({ ...requirement, stage: 'RECEIVE' }, 5), 0);
  assert.equal(terpakaiQty({ ...requirement, stage: undefined }, 5), 0);
  assert.equal(terpakaiQty({ required: 64, unit: 'roll', bomUnit: 'm', stage: 'CUTTING' }, 1), 1);
  assert.equal(terpakaiQty({ required: 64, unit: 'roll', bomUnit: null, stage: 'PROGRESS' }, 1), 64);
  assert.equal(terpakaiQty({ required: 64, unit: 'roll', stage: 'PROGRESS' }, 1), 64);
  assert.equal(terpakaiQty({ ...requirement, required: null }, 5), 0);
  assert.equal(terpakaiQty(null, 5), 0);
  assert.equal(terpakaiQty(undefined, 0), 0);
  assert.equal(sisaQty(12, 13), -1);
  assert.equal(sisaQty(12, 0), 12);
  assert.equal(sisaQty(0, 0), 0);
});

test('lot rows merge balances, BOM requirements, received movements and newest counts per lot', () => {
  const data = sample();
  const clientA = lotRows(data, 'Client A');
  assert.deepEqual(clientA.map(row => row.lot.lotId), ['a', 'c']);
  assert.equal(clientA[0].received, 12);
  assert.equal(clientA[0].terpakai, 13);
  assert.equal(clientA[0].sisa, -1);
  assert.equal(clientA[0].count?.id, 'c1');
  assert.equal(clientA[1].received, 4);
  assert.equal(clientA[1].terpakai, 0);
  assert.equal(clientA[1].sisa, 4);
  assert.equal(clientA[1].count, null);

  const clientB = lotRows(data, 'Client B');
  assert.deepEqual(clientB.map(row => row.lot.lotId), ['b']);
  assert.equal(clientB[0].received, 5);
  assert.equal(clientB[0].terpakai, 0, 'required null means nothing used yet');
  assert.equal(clientB[0].sisa, 5);
  assert.equal(clientB[0].count?.id, 'c3');

  assert.deepEqual(lotRows(data, '').map(row => row.lot.lotId), ['a', 'b', 'c']);
});

test('lot rows use received for CUTTING when lot unit differs from bomUnit and ignore PREPARE', () => {
  const rollLot = { ...lot, lotId: 'd', orderId: 'PO3', lot: 'D', material: 'Kain', unit: 'roll' };
  const prepareLot = { ...lot, lotId: 'e', orderId: 'PO4', lot: 'E', material: 'Benang', unit: 'roll' };
  const movement = (actionKey: string, lotId: string, quantity: number) =>
    ({ actionKey, lotId, kind: 'RECEIVE', quantity, orderId: null, at: '2026-12-01T00:00:00Z', note: null });
  const data = {
    balances: [rollLot, prepareLot],
    movements: [movement('m1', 'd', 2), movement('m2', 'e', 3)],
    counts: [],
    requirements: [
      { orderId: 'PO3', material: 'Kain', unit: 'roll', required: 64, bomUnit: 'm', stage: 'CUTTING', actual: 0, waste: 0 },
      { orderId: 'PO4', material: 'Benang', unit: 'roll', required: 50, bomUnit: 'm', stage: 'PREPARE', actual: 0, waste: 0 },
    ],
    total: 2,
  };
  const rows = lotRows(data, '');
  assert.equal(rows[0].received, 2);
  assert.equal(rows[0].terpakai, 2);
  assert.equal(rows[0].sisa, 0);
  assert.equal(rows[1].received, 3);
  assert.equal(rows[1].terpakai, 0);
  assert.equal(rows[1].sisa, 3);
});

test('Client scope joins exact lots and orders, retains unmatched units and newest movements first', () => {
  const second = { ...lot, lotId: 'b', owner: 'Client B', orderId: 'PO2' };
  const movement = { lotId: 'a', actionKey: 'm', quantity: 1, kind: 'ISSUE', note: null, orderId: 'PO1', at: '2026-09-02T00:00:00Z' };
  const count = { id: 'c', lotId: 'a', expected: 10, actual: 9, reason: 'tes', ...pending };
  const report = { orderId: 'PO1', material: 'Katun', unit: 'roll', required: null, actual: 1, waste: 0 };
  const filtered = clientInventory({ balances: [lot, second], movements: [movement,
    { ...movement, actionKey: 'm2', at: '2026-09-02T08:00:00+07:00' }, { ...movement, actionKey: 'm3', lotId: 'b' }],
    counts: [count, { ...count, id: 'c2', lotId: 'b' }], total: 3,
    requirements: [report, { ...report, orderId: 'PO2' }] }, 'Client A');
  assert.deepEqual(filtered.balances, [lot]);
  assert.deepEqual(filtered.movements.map(m => m.actionKey), ['m2', 'm']);
  assert.deepEqual(filtered.counts, [count]);
  assert.deepEqual(filtered.requirements, [report]);
});

test('delivery proof maps orders to their latest receipt and distinguishes unsent or unreceived stock', () => {
  const receipt = (id: string, date: string, hasPhoto: boolean, hasSignature: boolean) =>
    ({ id, date, receiver: 'Rina', lines: [{ woId: 'W1', qty: 1 }], hasPhoto, hasSignature });
  const shipment = (id: string, orderId: string, receipts: unknown[]) =>
    ({ id, number: 'SJ', client: 'Client A', date: '2026-12-01', sender: 'Gudang', address: 'A', receiver: null,
      receivedDate: null, lines: [{ orderId }], receipts });
  const snapshot = { lines: [], shipments: [
    shipment('s1', 'PO1', [receipt('r1', '2026-12-01', true, false)]),
    shipment('s2', 'PO1', [receipt('r2', '2026-12-09', false, true)]),
    shipment('s3', 'PO2', []),
    shipment('s4', 'PO9', [receipt('r9', '2026-12-20', true, true)]),
  ] };
  assert.deepEqual(deliveryProofFor(null, snapshot), { status: 'none' });
  assert.deepEqual(deliveryProofFor('PO1', null), { status: 'none' });
  assert.deepEqual(deliveryProofFor('PO3', snapshot), { status: 'none' });
  assert.deepEqual(deliveryProofFor('PO2', snapshot), { status: 'sent' });
  const proof = deliveryProofFor('PO1', snapshot);
  assert.equal(proof.status, 'received');
  if (proof.status === 'received') {
    assert.equal(proof.receipt.id, 'r2');
    assert.equal(proof.date, '2026-12-09');
    assert.equal(proof.photo, false);
    assert.equal(proof.signature, true);
  }
  assert.equal(formatDateDMY('2026-12-09'), '09/12/2026');
  assert.equal(formatDateDMY('2026-12-09T10:00:00Z'), '09/12/2026');
  assert.equal(formatDateDMY('unknown'), 'unknown');
});

test('physical count validates numeric range, reservation and difference from system stock', () => {
  const check = physicalCount(lot, '9');
  assert.deepEqual(check, { input: { lotId: 'a', expected: 10, actual: 9, reason: 'Hitung fisik' } });
  assert.deepEqual(physicalCount(lot, ' 3 '), { input: { lotId: 'a', expected: 10, actual: 3, reason: 'Hitung fisik' } });
  assert.deepEqual(physicalCount(lot, '9,5'), { input: { lotId: 'a', expected: 10, actual: 9.5, reason: 'Hitung fisik' } });
  assert.deepEqual(physicalCount({ ...lot, reserved: 0, onHand: 2 }, '0'), { input: { lotId: 'a', expected: 2, actual: 0, reason: 'Hitung fisik' } });

  for (const raw of ['', ' ', 'abc', 'NaN', '-1', '1e3', '0x10']) {
    const result = physicalCount(lot, raw);
    assert.ok('error' in result, `rejects ${JSON.stringify(raw)}`);
  }
  const tooSmall = physicalCount(lot, '2');
  assert.ok('error' in tooSmall && tooSmall.error.includes('minimal 3'));
  const same = physicalCount(lot, '10');
  assert.ok('error' in same && same.error.includes('berbeda'));
  for (const raw of ['1000000000', '1000000001']) {
    const result = physicalCount(lot, raw);
    assert.ok('error' in result, `rejects ${raw}`);
  }
  assert.equal(qty(12.5), '12,5');
});

test('same payload retries the same key, changed intent does not', () => {
  const key = retryKeys();
  const request = { lotId: 'a', expected: 10, actual: 9, reason: 'Hitung fisik' };
  const first = key(request);
  assert.notEqual(key({ ...request, actual: 8 }), first);
  assert.equal(key({ ...request }), first);
  assert.notEqual(retryKeys()(request), first);
});

test('history walks every RPC page before filtering and rejects incomplete reads', async () => {
  const offsets: number[] = [];
  const first = { lotId: 'a', actionKey: 'm', quantity: 1, kind: 'ISSUE', note: null, orderId: 'PO1', at: '2026-09-02T00:00:00Z' };
  const read = async ({ offset }: { offset: number }) => {
    offsets.push(offset);
    return { data: { total: 2, balances: [lot], requirements: [], counts: [],
      movements: [{ ...first, actionKey: String(offset) }] }, error: null };
  };
  const result = await loadInventory(read, true);
  assert.deepEqual(offsets, [0, 1]);
  assert.equal(result.movements.length, 2);
  assert.equal(result.balances.length, 1);
  await assert.rejects(loadInventory(() => read({ offset: 0 }), true));
});

test('page source has one table without tabs, mutation dialogs or old columns', () => {
  const page = readFileSync(new URL('../src/pages/MaterialInventoryPage.tsx', import.meta.url), 'utf8');
  for (const removed of ['Mutasi', 'Stok opname', 'Pemakaian', 'Catat mutasi', 'StockDialog', 'Tabs', 'TabsList', 'TabsTrigger']) {
    assert.equal(page.includes(removed), false, `page should not contain ${removed}`);
  }
  assert.match(page, /const headers = \['Client', 'Order', 'Material', 'Satuan', 'Diterima', 'Terpakai', 'Sisa', 'Fisik', 'Bukti Keluar'\]/);
  assert.match(page, /loadInventory\(read, true, signal\)/);
  assert.match(page, /row\.sisa < 0 \? 'text-destructive'/);
  assert.doesNotMatch(page, /Sisa bahan dikirim/, 'tanpa teks penjelas');
  assert.match(page, /Simpan hitung fisik/);
  assert.equal(page.includes('Lihat bukti'), false);
  assert.equal(page.includes('max-h-24'), false);
  assert.match(page, /Foto penerimaan/);
  assert.match(page, /Tanda tangan penerima/);
  assert.match(page, /max-h-44/);
  assert.match(page, /Memuat…/);
  assert.match(page, /variant="link" size="sm" className="h-auto w-fit p-0 text-xs"/);
  assert.match(page, /role="alert" className="text-xs text-destructive"/);
  assert.match(page, /received\.receipt\.receiver/);
  assert.match(page, /Belum dikirim/);
  assert.match(page, /Dikirim, belum diterima/);
});

interface Element { type: unknown; props: Record<string, unknown> }
function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [element, ...nodes(element.props.children)];
}
function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (node && typeof node === 'object' && 'props' in node) return text((node as Element).props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
function expand(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== 'object' || !('props' in node)) return node;
  const element = node as Element;
  if (typeof element.type === 'function') {
    return expand((element.type as (props: unknown) => unknown)(element.props));
  }
  if (element.props.children === undefined) return node;
  return { ...element, props: { ...element.props, children: expand(element.props.children) } };
}

function proofSnapshot() {
  const receipt = (id: string, date: string, hasPhoto: boolean, hasSignature: boolean) =>
    ({ id, date, receiver: 'Rina', lines: [{ woId: 'W1', qty: 1 }], hasPhoto, hasSignature });
  const shipment = (id: string, orderId: string, receipts: unknown[]) =>
    ({ id, number: 'SJ', client: 'Client A', date: '2026-12-01', sender: 'Gudang', address: 'A', receiver: null,
      receivedDate: null, lines: [{ orderId }], receipts });
  return { lines: [], shipments: [
    shipment('s1', 'PO1', [receipt('r1', '2026-12-01', true, false)]),
    shipment('s2', 'PO1', [receipt('r2', '2026-12-09', false, true)]),
    shipment('s3', 'PO2', []),
  ] };
}

type Orders = { data: { id: string; productionCode: string }[] | null };
const knownOrders = async (): Promise<Orders> => ({ data: [{ id: 'PO1', productionCode: 'PO/01-LVU/1' }] });

async function renderPage(options: { role?: string; access?: string; initialCount?: string; deliveryError?: boolean; orders?: () => Promise<Orders> } = {}) {
  const { role = 'owner', access = 'full', initialCount, deliveryError = false, orders = knownOrders } = options;
  const data = sample();
  const states: unknown[] = [];
  const effects: (() => void)[] = [];
  let cursor = 0;
  const countCalls: unknown[] = [];
  const decisionCalls: unknown[] = [];
  const exports: Record<string, (props: { access: string; initialCount?: string }) => unknown> = {};

  function useState(initial: unknown) {
    const index = cursor++;
    if (!(index in states)) states[index] = initial;
    return [states[index], (next: unknown) => {
      states[index] = typeof next === 'function' ? (next as (current: unknown) => unknown)(states[index]) : next;
    }];
  }
  function useRef(initial: unknown) {
    const index = cursor++;
    if (!(index in states)) states[index] = { current: initial };
    return states[index] as { current: unknown };
  }
  function useEffect(effect: () => void, deps?: unknown[]) {
    const index = cursor++;
    const previous = states[index] as { deps?: unknown[] } | undefined;
    const changed = !previous || !deps || !previous.deps || deps.length !== previous.deps.length ||
      deps.some((dep, position) => !Object.is(dep, previous.deps?.[position]));
    states[index] = { deps };
    if (changed) effects.push(effect);
  }

  const modules: Record<string, Record<string, unknown>> = {
    '@/components/Layout/PageHeader': { PageHeader: ({ title, filters, children }: Record<string, unknown>) => ({ type: 'PageHeader', props: { children: [title, filters, children] } }) },
    '@/components/LoadError': { LoadError: 'LoadError' },
    '@/components/Table/TableSkeleton': { TableSkeleton: 'TableSkeleton' },
    '@/lib/notify': { notify: { success: () => undefined } },
    '@/services/productionOrders': { fetchAll: orders },
    '@/components/AppSelect': { AppSelect: 'AppSelect' },
    '@/components/Table/ProductionListGrid': { ProductionListGrid: 'Grid' },
    '@/components/ui/badge': { Badge: 'Badge' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/input': { Input: 'Input' },
    '@/components/ui/skeleton': { Skeleton: 'Skeleton' },
    '@/components/MaterialInventory/inventory': inventoryModule,
    '@/contexts/AuthContext': { useAuth: () => ({ profile: { id: 'u1', role } }) },
    '@/lib/utils': { randomUuid: () => '33333333-3333-4333-8333-333333333333' },
    '@/services/materialInventory': {
      read: async () => ({ data, error: null }),
      countStock: async (input: unknown) => { countCalls.push(input); return { data: true, error: null }; },
      decideCount: async (input: unknown) => { decisionCalls.push(input); return { data: true, error: null }; },
    },
    '@/services/delivery': {
      readDelivery: async () => {
        if (deliveryError) throw new Error('Akses ditolak');
        return proofSnapshot();
      },
      receiptEvidence: async () => 'data:image/png;base64,AQID',
    },
  };

  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/pages/MaterialInventoryPage.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    exports, Error, AbortController,
    require: (name: string) => {
      if (name === 'react') return { useState, useEffect, useRef };
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => String(key) });
      if (modules[name]) return modules[name];
      throw new Error(name);
    },
  });

  function render() {
    cursor = 0;
    return expand(exports.MaterialInventoryPage({ access, initialCount }));
  }
  let tree: unknown = render();
  for (let round = 0; round < 6; round++) {
    effects.splice(0).forEach(effect => effect());
    await new Promise(resolve => setImmediate(resolve));
    tree = render();
  }
  return { tree, countCalls, decisionCalls };
}

test('page renders one merged table with inline physical input and delivery proof cells', async () => {
  const { tree } = await renderPage();
  const content = text(tree);
  assert.match(content, /Material Inventory/);
  for (const removed of ['Mutasi', 'Stok opname', 'Pemakaian', 'Catat mutasi']) {
    assert.equal(content.includes(removed), false, `render should not include ${removed}`);
  }
  const all = nodes(tree);
  for (const removed of ['Tabs', 'TabsList', 'TabsTrigger', 'StockDialog']) {
    assert.equal(all.some(node => node.type === removed), false);
  }
  const grid = all.find(node => node.type === 'Grid');
  assert.ok(grid);
  assert.deepEqual(structuredClone(grid.props.headers), ['Client', 'Order', 'Material', 'Satuan', 'Diterima', 'Terpakai', 'Sisa', 'Fisik', 'Bukti Keluar']);
  const rows = structuredClone(grid.props.rows) as ReturnType<typeof lotRows>;
  assert.deepEqual(rows.map(row => row.lot.lotId), ['a', 'b', 'c']);
  const cells = (grid.props.cells as (row: unknown) => unknown[])(rows[0]);
  assert.equal(cells[0], 'Client A');
  assert.equal(cells[1], 'PO/01-LVU/1', 'kode produksi konveksi, bukan id internal');
  assert.equal(cells[4], '12');
  assert.equal(cells[5], '13');
  assert.equal(text(cells[6]), '-1');
  assert.equal((cells[6] as Element).props.className, 'text-destructive');
  const fisik = cells[7] as Element;
  assert.equal((fisik.type as { name?: string }).name, 'PhysicalCell');
  assert.equal((fisik.props.row as { count: { id: string } }).count.id, 'c1');
  assert.equal((fisik.props.rights as { write: boolean }).write, true);
  const bukti = cells[8] as Element;
  assert.equal((bukti.type as { name?: string }).name, 'ProofCell');
  const proof = bukti.props.proof as { status: string; date?: string };
  assert.equal(proof.status, 'received');
  assert.equal(proof.date, '2026-12-09');

  const sentCells = (grid.props.cells as (row: unknown) => unknown[])(rows[1]);
  assert.equal(((sentCells[8] as Element).props.proof as { status: string }).status, 'sent');
  const noneCells = (grid.props.cells as (row: unknown) => unknown[])(rows[2]);
  assert.equal(((noneCells[8] as Element).props.proof as { status: string }).status, 'none');
});

test('page keeps the table usable when delivery access fails and respects view-only roles', async () => {
  const failed = await renderPage({ deliveryError: true });
  const failedGrid = nodes(failed.tree).find(node => node.type === 'Grid');
  assert.ok(failedGrid, 'delivery failure must not take the stock table down');
  const rows = structuredClone(failedGrid.props.rows) as ReturnType<typeof lotRows>;
  const cells = (failedGrid.props.cells as (row: unknown) => unknown[])(rows[0]);
  assert.equal((cells[8] as Element).props.proof, null);

  const viewer = await renderPage({ role: 'finance', access: 'view' });
  const viewerGrid = nodes(viewer.tree).find(node => node.type === 'Grid');
  assert.ok(viewerGrid);
  const viewerRows = structuredClone(viewerGrid.props.rows) as ReturnType<typeof lotRows>;
  const viewerCells = (viewerGrid.props.cells as (row: unknown) => unknown[])(viewerRows[0]);
  assert.equal((((viewerCells[7] as Element).props.rights as { write: boolean }).write), false);
});

test('id internal tidak berkedip sebelum Kode Produksi datang', async () => {
  const orderCell = async (orders: () => Promise<Orders>) => {
    const { tree } = await renderPage({ orders });
    const grid = nodes(tree).find(node => node.type === 'Grid')!;
    return (grid.props.cells as (row: unknown) => unknown[])((grid.props.rows as unknown[])[0])[1];
  };
  assert.equal((await orderCell(() => new Promise(() => undefined)) as Element).type, 'Skeleton');
  assert.equal(await orderCell(() => Promise.reject(new Error('putus'))), 'PO1', 'gagal memuat kode tetap bisa dilacak');
});
