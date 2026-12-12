import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(
  new URL('../supabase/migrations/2026-12-18-costing-save-register-harga-snapshot.sql', import.meta.url),
  'utf8',
);
const service = readFileSync(new URL('../src/services/productionOrders.ts', import.meta.url), 'utf8');
const costingPanel = readFileSync(new URL('../src/components/Production/CostingPanel.tsx', import.meta.url), 'utf8');

test('migration replaces production_order_price_save with the unchanged jsonb signature', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.production_order_price_save\(p_input jsonb\)/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.production_order_price_save\(jsonb\) FROM PUBLIC, anon/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.production_order_price_save\(jsonb\) TO authenticated/);
});

test('snapshot writes register_harga from just-written components in the historical shape', () => {
  assert.match(migration, /INSERT INTO public\.register_harga \(/);
  assert.match(
    migration,
    /jsonb_build_object\('key', pc\.component_key, 'label', pc\.label, 'value', pc\.amount_per_piece\)/,
  );
  assert.match(migration, /ORDER BY pc\.sort_order/);
  // Latest-row comparison decides UPDATE (same total+components) vs INSERT (new history row).
  assert.match(migration, /ORDER BY rh\.saved_at DESC, rh\.id DESC/);
  assert.match(migration, /v_last_total = v_total::integer/);
  assert.match(migration, /v_last_components = v_register_components/);
  assert.match(migration, /UPDATE public\.register_harga/);
});

test('snapshot is skipped entirely when no component survives the delete-sync', () => {
  assert.match(migration, /IF v_register_count > 0 THEN/);
  assert.match(migration, /SELECT count\(\*\) INTO v_register_count/);
});

test('existing tranche-A validation and total logic is carried over verbatim', () => {
  for (const fragment of [
    'INVALID_INPUT: too many components',
    'INVALID_INPUT: duplicate component',
    'INVALID_INPUT: total overflow',
    'DELETE FROM public.production_order_price_components c',
  ]) {
    assert.ok(migration.includes(fragment), `migration keeps tranche-A fragment: ${fragment}`);
  }
});

test('backfill is idempotent and only covers priced orders without a register row', () => {
  assert.match(migration, /'backfill-2026-12-18'/);
  assert.match(migration, /NOT EXISTS \(\s*SELECT 1 FROM public\.register_harga rh WHERE rh\.production_order_id = po\.id\s*\)/);
  assert.match(migration, /EXISTS \(\s*SELECT 1\s*FROM public\.production_order_price_components pc/);
  assert.match(migration, /p\.updated_at/);
});

test('client contract is unchanged: Costing save still goes through the same RPC payload', () => {
  assert.match(service, /supabase\.rpc\('production_order_price_save', \{/);
  assert.match(service, /components: components\s*\.filter\(component => component\.value != null/);
  assert.match(service, /value: Math\.round\(component\.value as number\)/);
  assert.match(costingPanel, /saveOrderPrice\(orderId/);
  // The migration must not widen the payload contract (no new identity params).
  assert.doesNotMatch(migration, /CREATE OR REPLACE FUNCTION public\.production_order_price_save\(p_input jsonb, p_/);
});
