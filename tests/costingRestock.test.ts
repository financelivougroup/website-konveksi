import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { costingCandidates, costingValues } from '../src/lib/costingRestock.ts';

const batch = (n: number) => ({
  id: `order-${n}`, brand: 'Cassca', productId: 'CSC-TOP-12', product: 'Rhea Top',
  productionCode: `PDFF_CSC-TOP-12_B-0${n - 1}_PRDN`, clientProductionCode: `PO/02-CSC/2609/P006/B0${n}/G0031`,
  status: 'PULLED' as const, createdAt: '2026-10-26T00:00:00Z', priceComplete: false, totalPerPiece: 27000,
});

test('reversed legacy PO columns: order by internal batch even with tied import timestamps, not P or client B', () => {
  const current = batch(8);
  const previous = batch(7);
  const older = { ...batch(6), productionCode: 'PDFF_CSC-TOP-12_B-90_PRDN' };
  const invalid = [current, batch(9), { ...batch(5), brand: 'Livou' }, { ...batch(4), productId: 'CSC-TOP-99' },
    { ...batch(3), status: 'CANCELLED' as const }, { ...batch(2), totalPerPiece: 0 }];
  assert.deepEqual(costingCandidates(current, [older, ...invalid, previous]), [previous, older]);
  assert.deepEqual(costingCandidates(batch(1), [older]), []);
});

test('missing IDs require an unambiguous client product code; date fallback never includes future or unknown dates', () => {
  const current = { ...batch(8), clientProductionCode: null, productId: null };
  const older = { ...batch(7), clientProductionCode: null, productId: null, createdAt: '2026-10-20' };
  assert.deepEqual(costingCandidates(current, [older, { ...older, productionCode: 'P006' },
    { ...older, createdAt: 'bad' }, { ...older, createdAt: '2026-11-20' }, { ...older, createdAt: current.createdAt }]), [older]);
  assert.deepEqual(costingCandidates({ ...current, brand: '' }, [older]), []);
  assert.deepEqual(costingCandidates({ ...current, productionCode: 'P006' }, [older]), []);
});

test('partial legacy pricing is usable without complete/submission, never synthesize missing components', () => {
  const jahit = { key: 'jahit', value: 20000 };
  const values = costingValues([jahit, { key: 'obras', value: 0 }, { key: 'material_basic', value: 900 }]);
  assert.deepEqual([...values], [['jahit', 20000], ['obras', 0]]);
  assert.equal(costingValues([jahit, jahit]).size, 0);
  for (const value of [null, NaN, -1, 1.5, 2147483648, 0]) assert.equal(costingValues([{ key: 'jahit', value }]).size, 0);
  assert.equal(costingValues([{ key: 'unknown', value: 2 }]).size, 0);
});

test('service reads only matching details newest first, rechecks identity and accepts jahit-only legacy prices', async () => {
  const source = readFileSync(new URL('../src/services/costingRestock.ts', import.meta.url), 'utf8');
  const calls: string[] = [];
  const exports = {} as typeof import('../src/services/costingRestock.ts');
  const rows = [batch(4), batch(7), batch(8), batch(6), { ...batch(5), brand: 'Livou' }];
  const orders = {
    fetchAll: async () => ({ data: rows }),
    fetchOrderEntry: async (id: string) => {
      calls.push(id);
      const row = rows.find(order => order.id === id)!;
      const pricing = { complete: false, totalPerPiece: 20000, components: [{ key: 'jahit', value: id === 'order-7' ? -1 : 20000 }] };
      return { data: { ...row, brand: id === 'order-8' ? 'Livou' : row.brand, pricing } };
    },
  };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, require(name: string) {
      if (name === '@/lib/costingRestock') return { costingCandidates, costingValues };
      if (name === './productionOrders') return orders;
      throw new Error(name);
    },
  });
  const prices = await exports.fetchRestockPrices(batch(9), new AbortController().signal);
  assert.deepEqual(calls, ['order-8', 'order-7', 'order-6']);
  assert.deepEqual([...prices!], [['jahit', 20000]]);
});
