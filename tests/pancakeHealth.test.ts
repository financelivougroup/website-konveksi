import test from 'node:test';
import assert from 'node:assert/strict';
import { checkHealth } from '../scripts/pancake-health.mjs';

const local = 'http://127.0.0.1:54421/mcp';
const db = 'konveksi_local';
const healthy = {
  db, products: 3, variations: 8, jan_products: 2, jan_variations: 5, jan_known: 4,
  jan_low: 0, orphans: 0, purchases: 2, named: 2, stock_items: 9,
  age_seconds: 180, failed: false, totals_match: true,
};

function mockMcp(rows: object[]) {
  return async (url: string, options: RequestInit) => {
    assert.equal(url, 'http://127.0.0.1:54421/mcp');
    assert.equal(options.redirect, 'error');
    const { method, params } = JSON.parse(String(options.body));
    assert.equal(method, 'tools/call');
    assert.equal(params.name, 'execute_sql');
    assert.match(params.arguments.query, /^\s*select /i);
    assert.doesNotMatch(params.arguments.query, /;|\b(insert|delete|update|alter|drop|truncate)\b/i);
    const result = `before\n<untrusted-data-abc>\n${JSON.stringify([rows.shift()])}\n</untrusted-data-abc>\nafter`;
    const content = [{ type: 'text', text: JSON.stringify({ result }) }];
    return new Response(`event: message\ndata: ${JSON.stringify({ id: 1, result: { content } })}\n\n`);
  };
}

test('only local SELECTs; fresh after three ticks even with no low-stock variants', async () => {
  const report = await checkHealth(mockMcp([{ db }, { ...healthy, unexpected: 'private' }]), local);
  assert.equal(report.ok, true);
  assert.equal(report.metrics.jan_known, 4);
  assert.doesNotMatch(JSON.stringify(report), /private/);
});

test('rejects a nonlocal config before transport and a wrong database before catalog reads', async () => {
  const pending = [{ db: 'other' }, healthy];
  await assert.rejects(checkHealth(mockMcp(pending), 'https://example.invalid/mcp'));
  assert.equal(pending.length, 2);
  await assert.rejects(checkHealth(mockMcp(pending), local));
  assert.equal(pending.length, 1);
  await assert.rejects(checkHealth(mockMcp([{ db }, { ...healthy, db: 'other' }]), local));
});

test('reports stale, absent and future success, mismatches and failures without error text', async () => {
  for (const age_seconds of [181, null, -1]) {
    const row = { ...healthy, age_seconds, failed: true, totals_match: false, last_error: 'private' };
    const report = await checkHealth(mockMcp([{ db }, row]), local);
    assert.equal(report.ok, false);
    assert.deepEqual(report.issues, ['unverified_sync_totals', 'sync_error',
      age_seconds === null ? 'missing_success' : 'check_sync_clock_or_timer']);
    assert.doesNotMatch(JSON.stringify(report), /private/);
  }
});

test('flags absent catalog, supplier links, sellable coverage and purchase names', async () => {
  const row = { ...healthy, products: 0, orphans: 8, jan_products: 0, jan_variations: 0, jan_known: 0, named: 1 };
  const report = await checkHealth(mockMcp([{ db }, row]), local);
  assert.deepEqual(report.issues, ['empty_catalog', 'orphan_variations', 'missing_supplier_5119',
    'no_known_sellable', 'check_purchase_suppliers']);
});

test('fails closed on malformed or error responses', async () => {
  await assert.rejects(checkHealth(mockMcp([{ db }, { ...healthy, products: 'private' }]), local));
  await assert.rejects(checkHealth(async () => Response.json({ id: 1, error: { message: 'private' } }), local));
});
