import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
function harness(reply: unknown, error: unknown = null) {
  const calls: { name: string; args: unknown }[] = [];
  const exports: Record<string, (input: unknown) => Promise<{ data: unknown; error: { code?: string } | null }>> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/materialInventory.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, Error, require(name: string) {
    if (name === 'zod') return { z };
    if (name === '@/lib/supabase') return { supabase: { rpc: async (name: string, args: unknown) => { calls.push({ name, args }); return { data: reply, error }; } } };
    throw new Error(name);
  } });
  return { service: exports, calls };
}
const lotId = '11111111-1111-4111-8111-111111111111';
const actionKey = '22222222-2222-4222-8222-222222222222';
const balance = { orderId: 'ORD-01', lotId, material: 'Cotton', owner: 'Client', lot: 'A', unit: 'm',
  onHand: 10, reserved: 2, available: 8, wip: 1, waste: 0, consumed: 0 };
const receipt = { actionKey, lotId, kind: 'RESERVE' };
const input = { ...receipt, quantity: 1.25, orderId: 'ORD-01', note: null };
const movement = { ...input, kind: 'RECEIVE', at: '2026-10-29T12:30:00+07:00' };
const page = { counts: [], requirements: [], balances: [balance, { ...balance, lotId: actionKey }], movements: [movement], total: 3 };

test('read pages only movements and preserves all balances and history kinds', async () => {
  const { service, calls } = harness(page);
  const result = await service.read({ limit: 1, offset: 2 });
  assert.equal(result.error, null);
  assert.deepEqual(result.data, page);
  assert.deepEqual(structuredClone(calls), [{ name: 'material_inventory_read', args: { p_limit: 1, p_offset: 2 } }]);
});
test('read rejects invalid pagination before RPC', async () => {
  const { service, calls } = harness(page);
  for (const [limit, offset] of [[0, 0], [201, 0], [1.5, 0], [1, -1], [1, 0.5]]) {
    assert.equal((await service.read({ limit, offset })).error?.code, 'INVALID_INPUT');
  }
  assert.equal(calls.length, 0);
});

test('read accepts requirements with optional bomUnit and stage, including null or absent', async () => {
  const base = { orderId: 'ORD-01', material: 'Cotton', unit: 'roll', required: 64, actual: 0, waste: 0 };
  for (const requirement of [base, { ...base, bomUnit: 'm', stage: 'PROGRESS' },
    { ...base, bomUnit: null, stage: null }]) {
    const { service } = harness({ ...page, requirements: [requirement] });
    const result = await service.read({ limit: 1, offset: 2 });
    assert.equal(result.error, null);
    assert.deepEqual(result.data.requirements[0], requirement);
  }
  for (const requirement of [{ ...base, bomUnit: 1 }, { ...base, stage: 1 }]) {
    const { service } = harness({ ...page, requirements: [requirement] });
    assert.equal((await service.read({ limit: 1, offset: 2 })).error?.code, 'INVALID_RPC_RESPONSE');
  }
});

test('read rejects malformed balances, timestamps and inconsistent totals', async () => {
  for (const change of [{ balances: [{ ...balance, reserved: '2' }] },
    { movements: [{ ...movement, at: 'yesterday' }] }, { total: 0 }]) {
    const { service } = harness({ ...page, ...change });
    assert.equal((await service.read({ limit: 200, offset: 0 })).error?.code, 'INVALID_RPC_RESPONSE');
  }
});
test('move sends a single exact payload and verifies its receipt', async () => {
  const { service, calls } = harness(receipt);
  assert.deepEqual((await service.move(input)).data, receipt);
  assert.deepEqual(structuredClone(calls), [{ name: 'material_inventory_move', args: { p_input: input } }]);
  for (const change of [{ actionKey: lotId }, { lotId: actionKey }, { kind: 'ISSUE' }, { extra: true }]) {
    const h = harness({ ...receipt, ...change });
    assert.equal((await h.service.move(input)).error?.code, 'INVALID_RPC_RESPONSE');
    assert.equal(h.calls.length, 1);
  }
});

test('move refuses invalid commands before RPC', async () => {
  const { service, calls } = harness(receipt);
  for (const change of [{ quantity: 0 }, { quantity: -1 }, { quantity: Infinity }, { quantity: '1' },
    { lotId: 'x' }, { actionKey: null }, { kind: 'RECEIVE' }, { orderId: 1 }, { note: false }]) {
    assert.equal((await service.move({ ...input, ...change })).error?.code, 'INVALID_INPUT');
  }
  assert.equal(calls.length, 0);
});

test('move returns RPC errors without retrying', async () => {
  const error = { message: 'Denied', code: '42501' };
  const { service, calls } = harness(null, error);
  assert.equal((await service.move(input)).error, error);
  assert.equal(calls.length, 1);
});

test('countStock sends one exact payload and requires a true receipt', async () => {
  const countInput = { id: actionKey, lotId, expected: 10, actual: 9, reason: 'Hitung fisik' };
  const { service, calls } = harness(true);
  assert.deepEqual(structuredClone(await service.countStock(countInput)), { data: true, error: null });
  assert.deepEqual(structuredClone(calls), [{ name: 'material_count_stock', args: { p_input: countInput } }]);

  const rejected = harness(false);
  assert.equal((await rejected.service.countStock(countInput)).error?.code, 'INVALID_RPC_RESPONSE');

  for (const change of [{ reason: ' ' }, { reason: '' }, { actual: -1 }, { expected: -1 }, { id: 'x' }, { extra: true }]) {
    const invalid = harness(true);
    assert.equal((await invalid.service.countStock({ ...countInput, ...change })).error?.code, 'INVALID_INPUT');
    assert.equal(invalid.calls.length, 0);
  }
});

test('decideCount sends only the decision payload and validates its shape', async () => {
  const decision = { id: actionKey, approve: false };
  const { service, calls } = harness(true);
  assert.deepEqual(structuredClone(await service.decideCount(decision)), { data: true, error: null });
  assert.deepEqual(structuredClone(calls), [{ name: 'material_decide_count', args: { p_input: decision } }]);

  for (const change of [{ id: 'x' }, { approve: 'yes' }, { approve: null }, { extra: true }]) {
    const invalid = harness(true);
    assert.equal((await invalid.service.decideCount({ ...decision, ...change })).error?.code, 'INVALID_INPUT');
    assert.equal(invalid.calls.length, 0);
  }
});
