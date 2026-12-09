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
BEGIN;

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

COMMIT;
