-- Stop mirroring per-warehouse status buckets that the POS export cannot be
-- trusted for. Only stock, sellable and total_received stay: they are the three
-- totals the stock pages actually read.
--
-- Idempotent: DROP COLUMN IF EXISTS is a no-op on a database that never had the
-- column, and safe to re-run after the first apply.
BEGIN;

ALTER TABLE public.pancake_variations
  DROP COLUMN IF EXISTS incoming,
  DROP COLUMN IF EXISTS shipping,
  DROP COLUMN IF EXISTS pending_shipment,
  DROP COLUMN IF EXISTS "returning";

COMMIT;
