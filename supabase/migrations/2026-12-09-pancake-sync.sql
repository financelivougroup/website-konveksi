-- Local mirror of Pancake POS (pos.pages.fm) inventory data.
--
-- Scope: products, variations, stock-in (purchases) and their line items.
-- The mirror is refreshed by scripts/pancake-sync.mjs every 60s via the
-- pancake-sync.timer systemd unit. Every row keeps the verbatim API payload in
-- `raw` so later schema additions never need a re-fetch.
--
-- Deleting in Pancake is a soft delete here too: products/variations that stop
-- being returned get `deleted_at` set (rows reappearing clear it again). Purchase
-- history is never removed, so stock-in history survives upstream cleanups.
--
-- Pancake timestamps are Indonesian local time with no offset, so they are kept
-- as `timestamp` (no time zone) exactly as received. Sync bookkeeping columns
-- (`synced_at`, `updated_at`, `deleted_at`) are timestamptz.
BEGIN;

CREATE TABLE IF NOT EXISTS public.pancake_products (
  id text PRIMARY KEY,
  name text,
  custom_id text,
  display_id bigint,
  is_published boolean,
  note text,
  categories jsonb NOT NULL DEFAULT '[]'::jsonb,
  product_attributes jsonb NOT NULL DEFAULT '[]'::jsonb,
  pancake_inserted_at timestamp,
  raw jsonb NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS pancake_products_updated_at_idx
  ON public.pancake_products (updated_at);
CREATE INDEX IF NOT EXISTS pancake_products_display_id_idx
  ON public.pancake_products (display_id);
CREATE INDEX IF NOT EXISTS pancake_products_custom_id_idx
  ON public.pancake_products (custom_id);

CREATE TABLE IF NOT EXISTS public.pancake_variations (
  id text PRIMARY KEY,
  product_id text,
  product_name text,
  display_id text,
  barcode text,
  retail_price numeric(20, 4),
  last_imported_price numeric(20, 4),
  remain_quantity numeric(20, 4),
  weight numeric(20, 4),
  is_hidden boolean,
  is_composite boolean,
  fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  warehouses jsonb NOT NULL DEFAULT '[]'::jsonb,
  pancake_inserted_at timestamp,
  pancake_updated_at timestamp,
  raw jsonb NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS pancake_variations_updated_at_idx
  ON public.pancake_variations (updated_at);
CREATE INDEX IF NOT EXISTS pancake_variations_product_id_idx
  ON public.pancake_variations (product_id);
CREATE INDEX IF NOT EXISTS pancake_variations_barcode_idx
  ON public.pancake_variations (barcode);

CREATE TABLE IF NOT EXISTS public.pancake_purchases (
  id text PRIMARY KEY,
  display_id bigint,
  custom_id text,
  type_of_transaction text,
  status integer,
  supplier_id bigint,
  supplier_name text,
  warehouse_id text,
  warehouse_name text,
  transaction_id text,
  total_price numeric(20, 4),
  total_quantity numeric(20, 4),
  total_gross_price numeric(20, 4),
  transport_fee numeric(20, 4),
  discount numeric(20, 4),
  pancake_inserted_at timestamp,
  pancake_updated_at timestamp,
  raw jsonb NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pancake_purchases_updated_at_idx
  ON public.pancake_purchases (updated_at);
CREATE INDEX IF NOT EXISTS pancake_purchases_pancake_updated_at_idx
  ON public.pancake_purchases (pancake_updated_at DESC);
CREATE INDEX IF NOT EXISTS pancake_purchases_type_idx
  ON public.pancake_purchases (type_of_transaction);

CREATE TABLE IF NOT EXISTS public.pancake_stock_items (
  id text PRIMARY KEY,
  purchase_id text NOT NULL REFERENCES public.pancake_purchases (id) ON DELETE CASCADE,
  variation_id text,
  product_name text,
  quantity numeric(20, 4),
  remain_quantity numeric(20, 4),
  gross_price numeric(20, 4),
  discount numeric(20, 4),
  tax_rate numeric(20, 4),
  tax_amount numeric(20, 4),
  variation_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  pancake_inserted_at timestamp,
  raw jsonb NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pancake_stock_items_purchase_id_idx
  ON public.pancake_stock_items (purchase_id);
CREATE INDEX IF NOT EXISTS pancake_stock_items_variation_id_idx
  ON public.pancake_stock_items (variation_id);
CREATE INDEX IF NOT EXISTS pancake_stock_items_updated_at_idx
  ON public.pancake_stock_items (updated_at);

-- Singleton progress row: exactly one row, id = 1.
CREATE TABLE IF NOT EXISTS public.pancake_sync_state (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  last_started_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  items_synced integer NOT NULL DEFAULT 0,
  products_synced integer NOT NULL DEFAULT 0,
  variations_synced integer NOT NULL DEFAULT 0,
  purchases_synced integer NOT NULL DEFAULT 0,
  stock_items_synced integer NOT NULL DEFAULT 0,
  duration_ms integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.pancake_sync_state (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- The mirror holds supplier costs and stock levels: authenticated readers only.
ALTER TABLE public.pancake_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pancake_variations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pancake_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pancake_stock_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pancake_sync_state ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'pancake_products', 'pancake_variations', 'pancake_purchases',
    'pancake_stock_items', 'pancake_sync_state'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_select_authenticated', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated, service_role USING (true)',
      tbl || '_select_authenticated', tbl
    );
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated, service_role', tbl);
  END LOOP;
END $$;

COMMENT ON TABLE public.pancake_products IS
  'Mirror of Pancake POS products; deleted_at marks rows no longer returned by the API.';
COMMENT ON TABLE public.pancake_variations IS
  'Mirror of Pancake POS variations incl. stock levels; deleted_at marks removed variations.';
COMMENT ON TABLE public.pancake_purchases IS
  'Mirror of Pancake POS stock-in transactions (purchases/adjustments); never deleted.';
COMMENT ON TABLE public.pancake_stock_items IS
  'Line items of pancake_purchases, one row per Pancake purchase item id.';
COMMENT ON TABLE public.pancake_sync_state IS
  'Singleton (id = 1) sync heartbeat written by scripts/pancake-sync.mjs.';

COMMIT;
