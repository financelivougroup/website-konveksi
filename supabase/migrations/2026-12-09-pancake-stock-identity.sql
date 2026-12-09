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
BEGIN;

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

COMMIT;
