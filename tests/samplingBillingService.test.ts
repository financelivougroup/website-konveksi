import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
const id = '11111111-1111-4111-8111-111111111111';
const attemptId = '22222222-2222-4222-8222-222222222222';
const invoice = { id, invoiceCode: 'SINV-1', clientId: '12', totalRupiah: 15000, issuedBy: id, issuedAt: '2026-11-08T10:00:00+00:00', items: [{ attemptId, requestId: id, sampleCode: 'SMP-1', amountRupiah: 15000 }] };
const input = { actionKey: id, clientId: '12', items: [{ attemptId, amountRupiah: 15000 }] };
function harness(reply: (name: string) => unknown = () => invoice) {
  const calls: { name: string; args: unknown }[] = [];
  const exports: Record<string, (input: unknown) => Promise<{ data: unknown; error: { code?: string } | null }>> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/samplingBilling.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, Error, Date, require(name: string) {
    if (name === 'zod') return { z };
    if (name === '@/lib/supabase') return { supabase: { rpc: async (name: string, args: unknown) => { calls.push({ name, args }); return { data: reply(name), error: null }; } } };
    throw new Error(name);
  } });
  return { service: exports, calls };
}
test('issue requires exact invoice readback and preserves caller key with p_input only', async () => {
  const { service, calls } = harness();
  const result = await service.issue(input);
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), invoice);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ name: 'sampling_invoice_issue', args: { p_input: input } }, { name: 'sampling_invoice_get', args: { p_input: { invoiceId: id } } }]);
});
for (const invalid of [
  { ...input, issuedBy: id }, { ...input, clientId: '012' }, { ...input, clientId: '9223372036854775808' },
  { ...input, items: [input.items[0], input.items[0]] },
  ...[0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1].map(amountRupiah => ({ ...input, items: [{ attemptId, amountRupiah }] })),
]) test('invalid issue input never reaches transport: ' + JSON.stringify(invalid), async () => {
  const { service, calls } = harness();
  assert.equal((await service.issue(invalid)).error?.code, 'INVALID_INPUT');
  assert.equal(calls.length, 0);
});
for (const changed of [
  { ...invoice, clientId: '13' }, { ...invoice, totalRupiah: 1 }, { ...invoice, issuedAt: 'yesterday' },
  { ...invoice, status: 'PAID' }, { ...invoice, items: [{ ...invoice.items[0], amountRupiah: 1 }], totalRupiah: 1 },
]) test('invalid/mismatched receipt is not success: ' + JSON.stringify(changed), async () => {
  const { service } = harness(() => changed);
  assert.ok((await service.issue(input)).error);
});
test('exact readback with changed immutable content remains unresolved', async () => {
  const { service } = harness(name => name === 'sampling_invoice_get' ? { ...invoice, invoiceCode: 'SINV-2' } : invoice);
  assert.equal((await service.issue(input)).error?.code, 'READBACK_UNAVAILABLE');
});
test('invoice get rejects different identity', async () => {
  const { service } = harness(() => ({ ...invoice, id: attemptId }));
  assert.equal((await service.invoiceGet(id)).error?.code, 'INVALID_RPC_RESPONSE');
});
test('request scoped candidate loader accepts unbilled real attempts but rejects foreign candidates', async () => {
  const candidate = { attemptId, requestId: id, sampleCode: 'SMP-1', clientId: '12', amountRupiah: 0, billed: false };
  const good = harness(() => ({ candidates: [candidate], invoices: [] }));
  assert.equal((await good.service.get(id)).error, null);
  const bad = harness(() => ({ candidates: [{ ...candidate, requestId: attemptId }], invoices: [] }));
  assert.equal((await bad.service.get(id)).error?.code, 'INVALID_RPC_RESPONSE');
});
test('billed candidates must match persisted invoice amount and identity', async () => {
  const candidate = { attemptId, requestId: id, sampleCode: 'SMP-1', clientId: '12', amountRupiah: 15000, billed: true };
  const good = harness(() => ({ candidates: [candidate], invoices: [invoice] }));
  assert.equal((await good.service.get(id)).error, null);
  const bad = harness(() => ({ candidates: [{ ...candidate, amountRupiah: 2 }], invoices: [invoice] }));
  assert.ok((await bad.service.get(id)).error);
});
test('invoice and candidate preserve the billed attempt code', async () => {
  const sampleCode = 'SMPL_CSC-14_AT-8';
  const item = { ...invoice.items[0], sampleCode };
  const h = harness(() => ({ candidates: [{ ...item, clientId: '12', billed: true }], invoices: [{ ...invoice, items: [item] }] }));
  const result = await h.service.get(id);
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)).invoices[0].items, [item]);
});
