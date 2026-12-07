import assert from 'node:assert/strict';
import test from 'node:test';
import { startSavedProductionOrder } from '../src/lib/startSavedProductionOrder.ts';

test('starts the saved order, and retries the same ID after a partial failure without creating again', async () => {
  const calls: string[] = [];
  const pull = async (id: string, actor: string) => {
    calls.push(`${id}:${actor}`);
    return { error: calls.length === 1 ? new Error('Network unavailable') : null };
  };
  await assert.rejects(startSavedProductionOrder('PO-saved', 'Inventory', pull), /PO-saved.*tersimpan.*Coba lagi.*Network unavailable/);
  await startSavedProductionOrder('PO-saved', 'Inventory', pull);
  assert.deepEqual(calls, ['PO-saved:Inventory', 'PO-saved:Inventory']);
});
