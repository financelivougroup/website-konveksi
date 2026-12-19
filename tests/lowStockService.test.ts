import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { createClient } from '@supabase/supabase-js';
import * as pages from '../src/lib/readKeysetPages.ts';
import * as stock from '../src/lib/lowStock.ts';
import type { LowStockSnapshot } from '../src/types/lowStock.ts';

function service(fetch: typeof globalThis.fetch) {
  const supabase = createClient('https://example.invalid', 'test-only', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch },
  });
  const modules: Record<string, unknown> = {
    '@/lib/supabase': { supabase }, '@/lib/readKeysetPages': pages, '@/lib/lowStock': stock,
  };
  const source = readFileSync(new URL('../src/services/lowStock.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {} as { fetchLowStock: () => Promise<LowStockSnapshot> };
  runInNewContext(outputText, { exports, require: (name: string) => modules[name] });
  return exports.fetchLowStock;
}

test('query Produk memeriksa keanggotaan supplier numerik, bukan Stock In atau kesamaan array', async () => {
  const requests: URL[] = [];
  const fetchLowStock = service(async input => {
    const url = new URL(String(input));
    requests.push(url);
    return Response.json(url.pathname.endsWith('/pancake_products') && !url.searchParams.has('id') ? [{ id: 'p' }] : []);
  });
  await fetchLowStock();
  const query = (name: string) => requests.find(url => url.pathname.endsWith('/' + name))!.searchParams;
  const products = query('pancake_products');
  assert.equal(products.get('raw'), 'cs.{"supplier_product_ids":[5119]}');
  assert.equal(products.get('deleted_at'), 'is.null');
  const variants = query('pancake_variations');
  assert.equal(variants.get('deleted_at'), 'is.null');
  assert.equal(variants.get('sellable'), 'lt.20');
  assert.equal(variants.get('product_id'), 'in.(p)');
  assert.ok(requests.every(url => !/raw_product_monitoring|stock_items|purchases/.test(url.pathname)));
});

test('gagal membaca jahit bukan berarti antrean kosong', async () => {
  const fetchLowStock = service(async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/sewing_records')) return Response.json({ message: 'denied' }, { status: 403 });
    return Response.json(url.pathname.endsWith('/work_orders') && !url.searchParams.has('id') ? [{ id: 'w' }] : []);
  });
  await assert.rejects(fetchLowStock(), /sewing_records: denied/);
});
