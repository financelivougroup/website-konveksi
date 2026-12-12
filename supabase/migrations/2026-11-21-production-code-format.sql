-- Production code format: PO/<client>/<YYMM>/P###/B##/G####
--
-- Applied live through Supabase MCP on 2026-11-21 in single statements (the
-- connector refuses some multi-statement payloads, so each block below was run
-- separately). This file is the reproducible record of what is installed.
--
-- Semantics:
--   02-CSC  client code from register_client.kode_client, numeric prefix kept
--           to its two rightmost digits (002-CSC -> 02-CSC)
--   2611    YYMM of production_orders.production_date (Asia/Jakarta)
--   P028    per Client + Product ID, assigned once per product and stable
--   B21     per Client + Product ID, increments on every new order
--   G0033   per Client, increments on every new order
-- Codes never reset by month and are never reused.

ALTER TABLE public.production_orders ADD COLUMN IF NOT EXISTS production_date date;
UPDATE public.production_orders
   SET production_date = (created_at AT TIME ZONE 'Asia/Jakarta')::date
 WHERE production_date IS NULL;
ALTER TABLE public.production_orders
  ALTER COLUMN production_date SET DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date);
ALTER TABLE public.production_orders ALTER COLUMN production_date SET NOT NULL;

CREATE TABLE IF NOT EXISTS public.production_code_counters (
  scope text NOT NULL,
  brand text NOT NULL,
  product_key text NOT NULL DEFAULT '',
  next_value integer NOT NULL DEFAULT 1,
  PRIMARY KEY (scope, brand, product_key)
);
ALTER TABLE public.production_code_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.production_code_counters FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.production_code_client_segment(p_kode text, p_ordinal integer)
RETURNS text LANGUAGE sql IMMUTABLE AS $function$
  SELECT CASE
    WHEN btrim(p_kode) ~ '^[0-9]+-' THEN
      lpad(right(substring(btrim(p_kode) from '^([0-9]+)-'), 2), 2, '0')
        || '-' || substring(btrim(p_kode) from '^[0-9]+-(.*)$')
    ELSE lpad(p_ordinal::text, 3, '0') || '-' || btrim(p_kode)
  END
$function$;

CREATE OR REPLACE FUNCTION public.production_code_allocate(p_brand text, p_product_id text, p_date date)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_kode text; v_ordinal integer; v_client text; v_yymm text;
  v_product_key text := COALESCE(btrim(p_product_id), '');
  v_p integer; v_b integer; v_g integer;
BEGIN
  SELECT c.ordinal, c.kode_client INTO v_ordinal, v_kode
  FROM (SELECT nama_client, kode_client, row_number() OVER (ORDER BY id) AS ordinal
        FROM public.register_client) c
  WHERE lower(btrim(c.nama_client)) = lower(btrim(p_brand)) LIMIT 1;
  IF v_kode IS NULL THEN RAISE EXCEPTION 'UNKNOWN_CLIENT'; END IF;
  v_client := public.production_code_client_segment(v_kode, v_ordinal);
  v_yymm := to_char(COALESCE(p_date, (now() AT TIME ZONE 'Asia/Jakarta')::date), 'YYMM');
  PERFORM pg_advisory_xact_lock(hashtextextended(lower(btrim(p_brand)) || '|' || v_product_key, 0));

  INSERT INTO public.production_code_counters (scope, brand, product_key, next_value)
  VALUES ('P', btrim(p_brand), v_product_key, 2)
  ON CONFLICT (scope, brand, product_key) DO NOTHING
  RETURNING next_value - 1 INTO v_p;
  IF v_p IS NULL THEN
    SELECT next_value - 1 INTO v_p FROM public.production_code_counters
     WHERE scope = 'P' AND brand = btrim(p_brand) AND product_key = v_product_key;
  END IF;

  INSERT INTO public.production_code_counters (scope, brand, product_key, next_value)
  VALUES ('B', btrim(p_brand), v_product_key, 2)
  ON CONFLICT (scope, brand, product_key)
  DO UPDATE SET next_value = public.production_code_counters.next_value + 1
  RETURNING next_value - 1 INTO v_b;

  INSERT INTO public.production_code_counters (scope, brand, product_key, next_value)
  VALUES ('G', btrim(p_brand), '', 2)
  ON CONFLICT (scope, brand, product_key)
  DO UPDATE SET next_value = public.production_code_counters.next_value + 1
  RETURNING next_value - 1 INTO v_g;

  RETURN 'PO/' || v_client || '/' || v_yymm
    || '/P' || lpad(v_p::text, 3, '0')
    || '/B' || lpad(v_b::text, 2, '0')
    || '/G' || lpad(v_g::text, 4, '0');
END $function$;

CREATE OR REPLACE FUNCTION public.production_code_preview(p_brand text, p_product_id text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_kode text; v_ordinal integer; v_client text;
  v_product_key text := COALESCE(btrim(p_product_id), '');
  v_p integer; v_b integer; v_g integer;
BEGIN
  SELECT c.ordinal, c.kode_client INTO v_ordinal, v_kode
  FROM (SELECT nama_client, kode_client, row_number() OVER (ORDER BY id) AS ordinal
        FROM public.register_client) c
  WHERE lower(btrim(c.nama_client)) = lower(btrim(p_brand)) LIMIT 1;
  IF v_kode IS NULL THEN RETURN NULL; END IF;
  v_client := public.production_code_client_segment(v_kode, v_ordinal);
  SELECT next_value - 1 INTO v_p FROM public.production_code_counters
   WHERE scope = 'P' AND brand = btrim(p_brand) AND product_key = v_product_key;
  SELECT next_value INTO v_b FROM public.production_code_counters
   WHERE scope = 'B' AND brand = btrim(p_brand) AND product_key = v_product_key;
  SELECT next_value INTO v_g FROM public.production_code_counters
   WHERE scope = 'G' AND brand = btrim(p_brand) AND product_key = '';
  RETURN 'PO/' || v_client || '/' || to_char((now() AT TIME ZONE 'Asia/Jakarta')::date, 'YYMM')
    || '/P' || lpad(COALESCE(v_p, 1)::text, 3, '0')
    || '/B' || lpad(COALESCE(v_b, 1)::text, 2, '0')
    || '/G' || lpad(COALESCE(v_g, 1)::text, 4, '0');
END $function$;

-- The code is allocated by the server on first save. Rows written by the Excel
-- importer keep their historical codes; every other insert is re-coded.
CREATE OR REPLACE FUNCTION public.production_code_apply()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.production_date IS NULL THEN
      NEW.production_date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
    END IF;
    IF COALESCE(NEW.created_by, '') NOT LIKE 'excel-migration:%' THEN
      NEW.product_note := public.production_code_allocate(NEW.brand, NEW.product_id, NEW.production_date);
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.production_date IS DISTINCT FROM OLD.production_date THEN
    RAISE EXCEPTION 'PRODUCTION_DATE_IMMUTABLE';
  END IF;
  IF NEW.product_note IS DISTINCT FROM OLD.product_note THEN
    RAISE EXCEPTION 'PRODUCTION_CODE_IMMUTABLE';
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS production_orders_code_apply ON public.production_orders;
CREATE TRIGGER production_orders_code_apply
  BEFORE INSERT OR UPDATE ON public.production_orders
  FOR EACH ROW EXECUTE FUNCTION public.production_code_apply();
