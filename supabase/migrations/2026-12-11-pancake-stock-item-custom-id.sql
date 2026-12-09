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
BEGIN;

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

COMMIT;
