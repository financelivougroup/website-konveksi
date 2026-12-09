-- Brand identity for the Pancake mirror.
--
-- The product payload only carries `brand_id` (a uuid). The human-readable name
-- lives in GET /shops/{shop}/brand, so it is resolved at sync time instead of
-- being stored as an id. `brand_id` keeps the uuid verbatim; `brand_name` holds
-- the resolved name and stays NULL when the id is missing or unknown — never a
-- uuid.
BEGIN;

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

COMMIT;
