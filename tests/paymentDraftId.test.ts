import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Exercise the real draft initializer without mounting Auth or accessing Supabase.
function loadDraftInitializer() {
  const source = readFileSync(new URL('../src/components/Modals/PaymentModal.tsx', import.meta.url), 'utf8');
  const initializer = source.match(/const newDraftRow = [\s\S]*?\n\}\);/)?.[0];
  assert.ok(initializer, 'PaymentModal draft initializer exists');
  const script = ts.transpileModule(`${initializer}\nglobalThis.makeDraft = newDraftRow;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  // HTTP origins expose getRandomValues, but not randomUUID.
  const context = vm.createContext({ crypto: { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) } });
  vm.runInContext(script, context);
  return context.makeDraft as () => { localId: string; paymentId: null; amount: string };
}

test('payment drafts initialize with unique IDs on HTTP without crypto.randomUUID', () => {
  const makeDraft = loadDraftInitializer();
  const drafts = Array.from({ length: 1000 }, () => makeDraft());
  assert.equal(new Set(drafts.map(row => row.localId)).size, drafts.length);
  for (const row of drafts) {
    assert.match(row.localId, /^[0-9a-f]{32}$/);
    assert.equal(row.paymentId, null);
    assert.equal(row.amount, '');
  }
});
