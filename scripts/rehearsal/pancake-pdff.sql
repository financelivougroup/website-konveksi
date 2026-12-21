-- ROLLBACK ONLY: run as a single MCP call. Expected exception ROLLBACK_TEST_OK.
DO $rollout$ BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '172.22.0.3'::inet OR to_regclass('public.dashboard_access_roles') IS NULL OR to_regclass('public.production_orders') IS NULL THEN RAISE EXCEPTION 'target mismatch'; END IF;
 PERFORM set_config('lock_timeout','2s',true);
IF EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relname LIKE 'pancake_%') OR to_regprocedure('public.order_entry_available_pdff()') IS NOT NULL THEN RAISE EXCEPTION 'expected empty mirror'; END IF;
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


-- Denormalized stock totals + product identity for the Pancake mirror.
--
-- The raw payloads carry the per-warehouse stock detail in
-- variations_warehouses (array) and the brand/publish state on the product.
-- These columns are the flat, queryable projection the UI consumes; they are
-- recomputed from `raw` by scripts/pancake-sync.mjs on every upsert.
--
-- `returning` is a reserved keyword in PostgreSQL, so it must stay quoted.
-- A variation whose variations_warehouses array is empty has no warehouse
-- stock: every total stays NULL (never 0), which is distinct from "sold out".


ALTER TABLE public.pancake_variations
  ADD COLUMN IF NOT EXISTS stock integer,
  ADD COLUMN IF NOT EXISTS incoming integer,
  ADD COLUMN IF NOT EXISTS sellable integer,
  ADD COLUMN IF NOT EXISTS shipping integer,
  ADD COLUMN IF NOT EXISTS pending_shipment integer,
  ADD COLUMN IF NOT EXISTS "returning" integer,
  ADD COLUMN IF NOT EXISTS total_received integer;

ALTER TABLE public.pancake_products
  ADD COLUMN IF NOT EXISTS brand_name text,
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS status_product text;

-- Backfill the flat totals from the payload already mirrored in `raw`.
UPDATE public.pancake_variations v
SET stock = s.stock,
    incoming = s.incoming,
    sellable = s.sellable,
    shipping = s.shipping,
    pending_shipment = s.pending_shipment,
    "returning" = s.returning,
    total_received = s.total_received
FROM (
  SELECT v2.id,
         round(sum(CASE WHEN jsonb_typeof(w -> 'remain_quantity') = 'number'
                        THEN (w ->> 'remain_quantity')::numeric END))::int AS stock,
         round(sum(CASE WHEN jsonb_typeof(w -> 'waiting_quantity') = 'number'
                        THEN (w ->> 'waiting_quantity')::numeric END))::int AS incoming,
         round(sum(CASE WHEN jsonb_typeof(w -> 'actual_remain_quantity') = 'number'
                        THEN (w ->> 'actual_remain_quantity')::numeric END))::int AS sellable,
         round(sum(CASE WHEN jsonb_typeof(w -> 'pending_quantity') = 'number'
                        THEN (w ->> 'pending_quantity')::numeric END))::int AS shipping,
         round(sum(CASE WHEN jsonb_typeof(w -> 'pending_quantity') = 'number'
                        THEN (w ->> 'pending_quantity')::numeric END))::int AS pending_shipment,
         round(sum(CASE WHEN jsonb_typeof(w -> 'returning_quantity') = 'number'
                        THEN (w ->> 'returning_quantity')::numeric END))::int AS returning,
         round(sum(CASE WHEN jsonb_typeof(w -> 'total_quantity') = 'number'
                        THEN (w ->> 'total_quantity')::numeric END))::int AS total_received
  FROM public.pancake_variations v2
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(v2.warehouses) = 'array' THEN v2.warehouses ELSE '[]'::jsonb END
  ) AS w
  GROUP BY v2.id
) s
WHERE s.id = v.id;

-- Brand: brand_id verbatim when present, else a `brand`/`Brand` attribute.
UPDATE public.pancake_products p
SET brand_name = CASE
      WHEN p.raw ->> 'brand_id' <> '' THEN p.raw ->> 'brand_id'
      WHEN jsonb_typeof(p.product_attributes) = 'object'
        THEN COALESCE(p.product_attributes ->> 'brand', p.product_attributes ->> 'Brand')
      WHEN jsonb_typeof(p.product_attributes) = 'array'
        THEN (
          SELECT COALESCE(a ->> 'value', a -> 'values' ->> 0)
          FROM jsonb_array_elements(p.product_attributes) AS a
          WHERE lower(COALESCE(a ->> 'name', a ->> 'key')) = 'brand'
          LIMIT 1
        )
    END,
    source = 'pancake',
    status_product = CASE
      WHEN p.is_published IS TRUE THEN 'Published'
      WHEN p.is_published IS FALSE THEN 'Draft'
    END;

COMMENT ON COLUMN public.pancake_variations.stock IS
  'SUM(variations_warehouses.remain_quantity); NULL when the variation has no warehouse rows.';
COMMENT ON COLUMN public.pancake_variations.incoming IS
  'SUM(variations_warehouses.waiting_quantity).';
COMMENT ON COLUMN public.pancake_variations.sellable IS
  'SUM(variations_warehouses.actual_remain_quantity).';
COMMENT ON COLUMN public.pancake_variations.shipping IS
  'SUM(variations_warehouses.pending_quantity).';
COMMENT ON COLUMN public.pancake_variations.pending_shipment IS
  'SUM(variations_warehouses.pending_quantity).';
COMMENT ON COLUMN public.pancake_variations."returning" IS
  'SUM(variations_warehouses.returning_quantity).';
COMMENT ON COLUMN public.pancake_variations.total_received IS
  'SUM(variations_warehouses.total_quantity).';
COMMENT ON COLUMN public.pancake_products.brand_name IS
  'Pancake brand_id verbatim, else the brand/Brand product attribute.';
COMMENT ON COLUMN public.pancake_products.source IS
  'Origin system of the row; always pancake for this mirror.';
COMMENT ON COLUMN public.pancake_products.status_product IS
  'Published/Draft derived from is_published; NULL when the flag is absent.';


-- Brand identity for the Pancake mirror.
--
-- The product payload only carries `brand_id` (a uuid). The human-readable name
-- lives in GET /shops/{shop}/brand, so it is resolved at sync time instead of
-- being stored as an id. `brand_id` keeps the uuid verbatim; `brand_name` holds
-- the resolved name and stays NULL when the id is missing or unknown — never a
-- uuid.


ALTER TABLE public.pancake_products
  ADD COLUMN IF NOT EXISTS brand_id text;

-- Backfill the id from the payload already mirrored in `raw`.
UPDATE public.pancake_products AS p
SET brand_id = NULLIF(p.raw ->> 'brand_id', '')
WHERE p.brand_id IS NULL;

-- Older rows stored the raw uuid in brand_name; clear it so no id is ever read
-- as a brand. scripts/pancake-sync.mjs repopulates the real names.
UPDATE public.pancake_products
SET brand_name = NULL
WHERE brand_name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

CREATE INDEX IF NOT EXISTS pancake_products_brand_id_idx
  ON public.pancake_products (brand_id);

COMMENT ON COLUMN public.pancake_products.brand_id IS
  'Pancake brand id verbatim (uuid); resolved to brand_name via /shops/{shop}/brand.';
COMMENT ON COLUMN public.pancake_products.brand_name IS
  'Human-readable brand name resolved from the Pancake brand list; NULL when brand_id is absent or unknown. Never a uuid.';


-- Stock In (pancake_stock_items) detail columns.
--
-- Purchase line items only carry ids, so everything a Stock In table needs to be
-- readable is projected here: the product behind the variation (id, note and
-- resolved brand name), the two variation dimensions split into their own
-- columns, the variation's sellable stock at sync time, and the parent
-- purchase's total quantity + request date.
--
-- colour/size come from the variation fields (Colour|Color|Warna, Size|Ukuran).
-- A variation with a single dimension leaves the other column NULL — never an
-- empty string. No combined "variation information" column is kept.


ALTER TABLE public.pancake_stock_items
  ADD COLUMN IF NOT EXISTS product_id text,
  ADD COLUMN IF NOT EXISTS product_note text,
  ADD COLUMN IF NOT EXISTS brand_name text,
  ADD COLUMN IF NOT EXISTS colour text,
  ADD COLUMN IF NOT EXISTS size text,
  ADD COLUMN IF NOT EXISTS sellable integer,
  ADD COLUMN IF NOT EXISTS purchase_total_quantity numeric(20, 4),
  ADD COLUMN IF NOT EXISTS date_request timestamp;

-- Backfill the parts that need no API: ids, dimensions, sellable stock, and the
-- parent purchase aggregates. brand_name/product_note are filled by
-- scripts/pancake-sync.mjs, which owns the brand-list lookup.
UPDATE public.pancake_stock_items AS s
SET product_id = v.product_id,
    colour = v.colour,
    size = v.size,
    product_note = NULLIF(v.note, ''),
    sellable = v.sellable,
    purchase_total_quantity = v.purchase_total_quantity,
    date_request = v.date_request
FROM (
  SELECT s2.id,
         NULLIF(s2.raw -> 'variation' ->> 'product_id', '') AS product_id,
         (SELECT NULLIF(btrim(f ->> 'value'), '')
            FROM jsonb_array_elements(
                   CASE WHEN jsonb_typeof(s2.raw -> 'variation' -> 'fields') = 'array'
                        THEN s2.raw -> 'variation' -> 'fields' ELSE '[]'::jsonb END) AS f
           WHERE lower(f ->> 'name') IN ('colour', 'color', 'warna')
             AND COALESCE(f ->> 'value', '') <> ''
           LIMIT 1) AS colour,
         (SELECT NULLIF(btrim(f ->> 'value'), '')
            FROM jsonb_array_elements(
                   CASE WHEN jsonb_typeof(s2.raw -> 'variation' -> 'fields') = 'array'
                        THEN s2.raw -> 'variation' -> 'fields' ELSE '[]'::jsonb END) AS f
           WHERE lower(f ->> 'name') IN ('size', 'ukuran')
             AND COALESCE(f ->> 'value', '') <> ''
           LIMIT 1) AS size,
         NULLIF(COALESCE(s2.raw -> 'variation' -> 'product' ->> 'note',
                         NULLIF(s2.raw -> 'variation' -> 'product' ->> 'note_product', '')), '') AS note,
         (SELECT round(sum((w ->> 'actual_remain_quantity')::numeric))::int
            FROM jsonb_array_elements(
                   CASE WHEN jsonb_typeof(s2.raw -> 'variation' -> 'variations_warehouses') = 'array'
                        THEN s2.raw -> 'variation' -> 'variations_warehouses' ELSE '[]'::jsonb END) AS w
           WHERE jsonb_typeof(w -> 'actual_remain_quantity') = 'number') AS sellable,
         p.total_quantity AS purchase_total_quantity,
         p.pancake_inserted_at AS date_request
  FROM public.pancake_stock_items s2
  JOIN public.pancake_purchases p ON p.id = s2.purchase_id
) v
WHERE v.id = s.id;

CREATE INDEX IF NOT EXISTS pancake_stock_items_product_id_idx
  ON public.pancake_stock_items (product_id);
CREATE INDEX IF NOT EXISTS pancake_stock_items_date_request_idx
  ON public.pancake_stock_items (date_request DESC);

COMMENT ON COLUMN public.pancake_stock_items.product_id IS
  'Product id behind the variation (variation.product_id).';
COMMENT ON COLUMN public.pancake_stock_items.product_note IS
  'Product note (note, else note_product); NULL when blank.';
COMMENT ON COLUMN public.pancake_stock_items.brand_name IS
  'Resolved human-readable brand of the product; NULL when unknown. Never a uuid.';
COMMENT ON COLUMN public.pancake_stock_items.colour IS
  'Variation field Colour/Color/Warna value; NULL when the variation has no colour dimension.';
COMMENT ON COLUMN public.pancake_stock_items.size IS
  'Variation field Size/Ukuran value; NULL when the variation has no size dimension.';
COMMENT ON COLUMN public.pancake_stock_items.sellable IS
  'SUM(variation.variations_warehouses.actual_remain_quantity) at sync time.';
COMMENT ON COLUMN public.pancake_stock_items.purchase_total_quantity IS
  'Parent purchase total_quantity.';
COMMENT ON COLUMN public.pancake_stock_items.date_request IS
  'Parent purchase inserted_at (request/receipt date).';


-- Stock In identity + note correction.
--
-- product_id stays the opaque Pancake product uuid (kept as the join key);
-- product_custom_id is the human-readable code staff actually read (e.g.
-- CSC-TOP-12), resolved from pancake_products.custom_id.
--
-- product_note was previously filled from product.note, which is usually blank
-- or repeats the product name. The note that matters on a purchase line is the
-- item's own note_purchase (e.g. PDFF_CSC-TOP-12_B-04_PRDN); a blank one stays
-- NULL and the product name is never copied in.
--
-- Idempotent: every statement is guarded, so a second run writes 0 rows.


ALTER TABLE public.pancake_stock_items
  ADD COLUMN IF NOT EXISTS product_custom_id text;

-- Backfill the readable product code from the mirrored product.
UPDATE public.pancake_stock_items AS s
SET product_custom_id = p.custom_id
FROM public.pancake_products AS p
WHERE p.id = s.product_id
  AND NULLIF(btrim(p.custom_id), '') IS NOT NULL
  AND s.product_custom_id IS DISTINCT FROM p.custom_id;

-- Replace the product-level note with the purchase line's own note.
UPDATE public.pancake_stock_items AS s
SET product_note = NULLIF(btrim(s.raw ->> 'note_purchase'), '')
WHERE s.product_note IS DISTINCT FROM NULLIF(btrim(s.raw ->> 'note_purchase'), '');

CREATE INDEX IF NOT EXISTS pancake_stock_items_product_custom_id_idx
  ON public.pancake_stock_items (product_custom_id);

COMMENT ON COLUMN public.pancake_stock_items.product_custom_id IS
  'Human-readable product code (pancake_products.custom_id, e.g. CSC-TOP-12); NULL when the product is not mirrored.';
COMMENT ON COLUMN public.pancake_stock_items.product_note IS
  'Purchase line note (item.note_purchase); NULL when blank. Never the product name.';


-- Stop mirroring per-warehouse status buckets that the POS export cannot be
-- trusted for. Only stock, sellable and total_received stay: they are the three
-- totals the stock pages actually read.
--
-- Idempotent: DROP COLUMN IF EXISTS is a no-op on a database that never had the
-- column, and safe to re-run after the first apply.


ALTER TABLE public.pancake_variations
  DROP COLUMN IF EXISTS incoming,
  DROP COLUMN IF EXISTS shipping,
  DROP COLUMN IF EXISTS pending_shipment,
  DROP COLUMN IF EXISTS "returning";


DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['pancake_products','pancake_purchases','pancake_variations','pancake_stock_items','pancake_sync_state'] LOOP
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
  EXECUTE format($pol$CREATE POLICY dashboard_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT coalesce((public.dashboard_access_me()->'rules'->>'pancake'),'full') <> 'none' AND public.dashboard_access_me() IS NOT NULL))$pol$,t);
 END LOOP;
END;
CREATE FUNCTION public.order_entry_available_pdff()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  perform public.dashboard_access_require('production-monitoring',false);
 perform public.sampling_require_role(false);
 return (
  with matched as (
   select upper(btrim(i.product_note)) code, i.purchase_id, i.id, i.quantity,
     nullif(btrim(i.product_custom_id),'') sku, nullif(btrim(i.product_name),'') product,
     coalesce(i.date_request,i.pancake_inserted_at) requested,
     coalesce(nullif(btrim(p.custom_id::text),''),p.display_id::text,i.purchase_id::text) order_no
   from public.pancake_stock_items i left join public.pancake_purchases p on p.id=i.purchase_id
   where upper(btrim(i.product_note)) ~ '^PDFF_(LVU|CSC)-'
     and not exists(select 1 from public.production_orders o where lower(btrim(i.product_note)) in (lower(btrim(o.product_note)),lower(btrim(o.client_production_code))))
  ), lines as (
   select code,purchase_id,max(requested) requested,max(order_no) order_no,
     min(sku) sku,min(product) product,sum(quantity) qty,
     count(distinct sku)=1 and count(distinct product)=1 and count(sku)=count(*) and count(product)=count(*) ok
   from matched group by code,purchase_id
  ), latest as (
   select distinct on (code) * from lines order by code,requested desc nulls last,purchase_id desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'code',l.code,'clientId',c.id::text,'clientCode',c.kode_client,'brand',c.nama_client,
    'productId',l.sku,'product',l.product,'quantity',coalesce(l.qty,0),'orderNumber',l.order_no,
    'date',coalesce(to_char(l.requested,'YYYY-MM-DD'),'')) order by l.requested desc nulls last,l.code),'[]'::jsonb)
  from latest l join public.register_client c on upper(btrim(c.kode_client))=case substring(l.code from 6 for 3) when 'CSC' then '02-CSC' when 'LVU' then '01-LVU' end
  where l.ok and upper(l.sku)=split_part(l.code,'_',2)
 );
end $function$
;
REVOKE ALL ON FUNCTION public.order_entry_available_pdff() FROM PUBLIC,anon;GRANT EXECUTE ON FUNCTION public.order_entry_available_pdff() TO authenticated;
create unique index production_orders_client_pdff_unique on public.production_orders(lower(btrim(client_production_code))) where upper(btrim(client_production_code)) ~ '^PDFF_(CSC|LVU)-';
create function public.order_pdff_not_imported() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if upper(btrim(new.client_production_code)) ~ '^PDFF_(CSC|LVU)-' and exists(select from public.production_orders o where o.id<>new.id and lower(btrim(o.product_note))=lower(btrim(new.client_production_code))) then
  raise exception 'PDFF_ALREADY_USED' using errcode='23505';
 end if;
 return new;
end $$;
revoke all on function public.order_pdff_not_imported() from public,anon,authenticated;
create trigger production_pdff_import_guard before insert or update of client_production_code on public.production_orders for each row execute function public.order_pdff_not_imported();
notify pgrst,'reload schema';DECLARE u uuid; BEGIN SELECT id INTO STRICT u FROM public.profiles WHERE role='owner' LIMIT 1; PERFORM set_config('request.jwt.claim.sub',u::text,true); PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true); SET LOCAL ROLE authenticated;
PERFORM public.order_entry_available_pdff(); PERFORM v.display_id,v.fields,v.sellable,p.custom_id,p.brand_name FROM public.pancake_products p JOIN public.pancake_variations v ON v.product_id=p.id WHERE p.raw @> '{"supplier_product_ids":[5119]}' AND v.sellable<20;
IF has_table_privilege('anon','public.pancake_products','select') OR has_table_privilege('authenticated','public.pancake_products','insert') THEN RAISE EXCEPTION 'mirror grants'; END IF;
RESET ROLE; END;

 RAISE EXCEPTION 'ROLLBACK_TEST_OK'; END $rollout$;
