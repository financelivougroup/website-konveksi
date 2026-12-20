// node scripts/pancake-health.mjs — exit 0 healthy, 1 unhealthy, 2 not verified.
// This checks the local mirror only, not provider completeness or API permissions.
import { readFile } from 'node:fs/promises';

const endpoint = 'http://127.0.0.1:54421/mcp';
const database = 'konveksi_local';
const maxAgeSeconds = 180; // Three pancake-sync.timer intervals.

// Use the same numeric JSON membership and sellable predicate as services/lowStock.
// Per-row synced_at can be old on unchanged rows; use the committed singleton instead.
const snapshot = `select current_database() as db, c.*, v.*, p.*, i.*,
  floor(extract(epoch from now() - s.last_success_at))::bigint as age_seconds,
  s.last_error is not null as failed,
  (s.products_synced, s.variations_synced, s.purchases_synced, s.stock_items_synced)
    = (c.products, v.variations, p.purchases, i.stock_items) as totals_match
from (select count(*) products,
        count(*) filter (where raw @> '{"supplier_product_ids":[5119]}') jan_products
      from public.pancake_products where deleted_at is null) c
cross join (select count(*) variations, count(*) filter (where a.id is null) orphans,
        count(*) filter (where a.jan) jan_variations,
        count(b.sellable) filter (where a.jan) jan_known,
        count(*) filter (where a.jan and b.sellable < 20) jan_low
      from public.pancake_variations b
      left join (select id, raw @> '{"supplier_product_ids":[5119]}' as jan
                 from public.pancake_products where deleted_at is null) a on a.id = b.product_id
      where b.deleted_at is null) v
cross join (select count(*) purchases, count(nullif(trim(supplier_name), '')) named
            from public.pancake_purchases) p
cross join (select count(*) stock_items from public.pancake_stock_items) i
left join public.pancake_sync_state s on s.id = 1
where current_database() = 'konveksi_local'`;

async function select(fetcher, query) {
  const response = await fetcher(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'execute_sql', arguments: { query } } }),
  });
  if (!response.ok) throw new Error();
  const body = await response.text();
  const rpc = JSON.parse(body.match(/^data: (.+)$/m)?.[1] ?? body);
  if (rpc.id !== 1 || rpc.error || rpc.result.isError) throw new Error();
  const { result } = JSON.parse(rpc.result.content[0].text);
  const rows = JSON.parse(result.match(/<(untrusted-data-[\da-f-]+)>\s*(\[.*?\])\s*<\/\1>/s)[2]);
  if (rows.length !== 1 || rows[0].db !== database) throw new Error();
  return rows[0];
}

export async function checkHealth(fetcher, configuredUrl) {
  if (configuredUrl !== endpoint) throw new Error('Local MCP required');
  await select(fetcher, 'select current_database() as db');
  const row = await select(fetcher, snapshot);
  const counts = ['products', 'variations', 'jan_products', 'jan_variations', 'jan_known',
    'jan_low', 'orphans', 'purchases', 'named', 'stock_items'];
  const metrics = {};
  for (const key of counts) {
    if (!Number.isSafeInteger(row[key]) || row[key] < 0) throw new Error('Invalid count');
    metrics[key] = row[key];
  }
  metrics.age_seconds = Number.isSafeInteger(row.age_seconds) ? row.age_seconds : null;
  const issues = [];
  if (!row.products || !row.variations) issues.push('empty_catalog');
  if (row.orphans) issues.push('orphan_variations');
  if (!row.jan_products || !row.jan_variations) issues.push('missing_supplier_5119');
  if (!row.jan_known) issues.push('no_known_sellable');
  if (!row.purchases || !row.stock_items || row.named !== row.purchases) issues.push('check_purchase_suppliers');
  if (row.totals_match !== true) issues.push('unverified_sync_totals');
  if (row.failed !== false) issues.push('sync_error');
  if (metrics.age_seconds === null) issues.push('missing_success');
  else if (metrics.age_seconds < 0 || metrics.age_seconds > maxAgeSeconds) issues.push('check_sync_clock_or_timer');
  return { ok: !issues.length, database, maxAgeSeconds, metrics, issues };
}

if (import.meta.main) {
  try {
    const config = JSON.parse(await readFile(new URL('../.mcp.json', import.meta.url), 'utf8'));
    const report = await checkHealth(fetch, config.mcpServers.supabase.url);
    console.log(JSON.stringify(report));
    process.exitCode = report.ok ? 0 : 1;
  } catch {
    // Never echo a server response, SQL error, config value or transport exception.
    console.error('Cannot verify konveksi_local. Check .mcp.json, local Supabase MCP and Pancake schema.');
    process.exitCode = 2;
  }
}
