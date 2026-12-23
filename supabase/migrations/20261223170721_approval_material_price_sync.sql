-- FLow #11: approval -> Register Material price sync.
-- Prepared for parent; NOT applied to live. Rehearse inside BEGIN ... ROLLBACK.
--
-- Matching rules (verified against live konveksi_local schema 2026-12-23):
--   * Source: public.expense_approvals with stage = 'POSTED' only.
--     POSTED is written by expense_approval_step_v2 when Finance validates the
--     approval (the same transition that creates expense_entries).
--   * transaction_type IN ('Expense','Procurement').
--   * payload.main_category_name = 'PRODUCTION' (case-insensitive, trimmed).
--   * payload.sub_category_name IN ('CUTTING','SEWING','FINISHING')
--     (case-insensitive, trimmed).
--   * Item identity = payload.nama_barang (trimmed, case-insensitive). The
--     approval payload has no material code; deterministic new material_id is
--     'APR-' || first 10 hex of md5(lower(nama_barang)).
--   * Catalog category = upper(sub_category_name).
--   * Catalog unit = '-' because approval payloads have no unit field. This is
--     an explicit unknown placeholder, not a fabricated unit.
--   * Price = payload.unit_price only when it is a JSON number >= 0. Missing,
--     null or invalid price creates/keeps the item WITHOUT a price (NULL).
--   * Existing manual rows keep their immutable id/name/category/unit/active.
--     A manual non-null price is never overwritten by an approval sync.
--     An approval price may fill a manual row that has no price; that row then
--     reports priceSource = 'APPROVAL'. Editing price in Register Material
--     explicitly overrides it back to priceSource = 'MANUAL'.
--   * Replaying the same approval is a no-op (no duplicate, no revision bump).
--     An older approval cannot overwrite a newer approval price.
--   * Existing rows are matched by lower(btrim(name)); no new unique name
--     constraint is added so pre-existing manual duplicate names are not
--     broken. One approval syncs at most one catalog row.
--
-- Cost-per-pcs limit: CostingPanel already derives material cost-per-pcs from
-- production_orders.material_sourcing[].unitPrice. OrderEntry/Request stays
-- parent-owned; this migration only makes a trusted catalog price readable as
-- material_catalog_list/project .unitPrice so that consumer can prefill it.

-- Transaction controlled by Supabase MCP.

ALTER TABLE public.material_catalog
  ADD COLUMN IF NOT EXISTS unit_price numeric,
  ADD COLUMN IF NOT EXISTS price_source text,
  ADD COLUMN IF NOT EXISTS source_approval_id uuid REFERENCES public.expense_approvals(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS price_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS source_approval_created_at timestamptz;

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'material_catalog_unit_price_check') THEN
    ALTER TABLE public.material_catalog
      ADD CONSTRAINT material_catalog_unit_price_check
      CHECK (unit_price IS NULL OR (unit_price >= 0 AND unit_price <= 9007199254740991));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'material_catalog_price_source_check') THEN
    ALTER TABLE public.material_catalog
      ADD CONSTRAINT material_catalog_price_source_check
      CHECK ((unit_price IS NULL) = (price_source IS NULL)
        AND (price_source IS NULL OR price_source IN ('MANUAL','APPROVAL')));
  END IF;
END $guard$;

CREATE INDEX IF NOT EXISTS material_catalog_name_norm_idx
  ON public.material_catalog (lower(btrim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS material_catalog_source_approval_uidx
  ON public.material_catalog (source_approval_id)
  WHERE source_approval_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.material_catalog_project(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT jsonb_build_object(
   'id', id::text, 'materialId', material_id, 'name', name, 'category', category,
   'unit', unit, 'active', active, 'revision', revision,
   'unitPrice', unit_price, 'priceSource', price_source
 ) FROM public.material_catalog WHERE id = p_id;
$$;

CREATE OR REPLACE FUNCTION public.material_catalog_list(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  PERFORM public.dashboard_access_require('register-material', false);
  PERFORM public.sampling_require_role(false);
  PERFORM public.sampling_check_keys(p_input, ARRAY['includeInactive']);
  IF jsonb_typeof(p_input->'includeInactive') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  RETURN (SELECT COALESCE(jsonb_agg(public.material_catalog_project(id) ORDER BY material_id), '[]'::jsonb)
    FROM public.material_catalog WHERE active OR (p_input->>'includeInactive')::boolean);
END $$;

CREATE OR REPLACE FUNCTION public.material_catalog_save(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE actor uuid; mid uuid; existing public.material_catalog%ROWTYPE; k text; price_value numeric;
BEGIN
  PERFORM public.dashboard_access_require('register-material', true);
  actor := public.sampling_require_role(false);
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = actor AND role IN ('owner','inventory','finance')) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM public.sampling_check_keys(p_input, ARRAY['id','expectedRevision','materialId','name','category','unit','active','unitPrice']);
  FOREACH k IN ARRAY ARRAY['materialId','name','category','unit'] LOOP
    IF jsonb_typeof(p_input->k) IS DISTINCT FROM 'string' OR btrim(p_input->>k) = '' OR length(p_input->>k) > 500 THEN
      RAISE EXCEPTION 'INVALID_INPUT';
    END IF;
  END LOOP;
  IF p_input->>'materialId' IS DISTINCT FROM btrim(p_input->>'materialId')
    OR jsonb_typeof(p_input->'active') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  IF p_input ? 'unitPrice' THEN
    IF jsonb_typeof(p_input->'unitPrice') NOT IN ('number','null') THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
    IF jsonb_typeof(p_input->'unitPrice') = 'number' THEN
      price_value := (p_input->>'unitPrice')::numeric;
      IF price_value < 0 OR price_value > 9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
    ELSE
      price_value := NULL;
    END IF;
  END IF;
  IF p_input->'id' = 'null'::jsonb THEN
    IF p_input->'expectedRevision' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
    INSERT INTO public.material_catalog(material_id,name,category,unit,active,unit_price,price_source,price_updated_at)
    VALUES(p_input->>'materialId', btrim(p_input->>'name'), btrim(p_input->>'category'), btrim(p_input->>'unit'),
      (p_input->>'active')::boolean, price_value,
      CASE WHEN price_value IS NULL THEN NULL ELSE 'MANUAL' END,
      CASE WHEN price_value IS NULL THEN NULL ELSE now() END)
    RETURNING id INTO mid;
  ELSE
    mid := public.sampling_uuid(p_input->'id');
    SELECT * INTO existing FROM public.material_catalog WHERE id = mid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
    IF existing.revision <> public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
    IF existing.material_id IS DISTINCT FROM p_input->>'materialId' THEN RAISE EXCEPTION 'MATERIAL_ID_IMMUTABLE'; END IF;
    IF p_input ? 'unitPrice' THEN
      UPDATE public.material_catalog SET
        name = btrim(p_input->>'name'), category = btrim(p_input->>'category'),
        unit = btrim(p_input->>'unit'), active = (p_input->>'active')::boolean,
        unit_price = price_value,
        price_source = CASE WHEN price_value IS NULL THEN NULL ELSE 'MANUAL' END,
        source_approval_id = NULL, source_approval_created_at = NULL,
        price_updated_at = CASE WHEN price_value IS NULL THEN NULL ELSE now() END,
        revision = revision + 1
      WHERE id = mid;
    ELSE
      -- Backward-compatible callers omit unitPrice: preserve the stored price.
      UPDATE public.material_catalog SET
        name = btrim(p_input->>'name'), category = btrim(p_input->>'category'),
        unit = btrim(p_input->>'unit'), active = (p_input->>'active')::boolean,
        revision = revision + 1
      WHERE id = mid;
    END IF;
  END IF;
  RETURN public.material_catalog_project(mid);
END $$;

-- Internal sync: one POSTED approval -> one catalog row. Never invents a price.
CREATE OR REPLACE FUNCTION public.material_catalog_apply_approval(p_approval_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  a public.expense_approvals%ROWTYPE;
  existing public.material_catalog%ROWTYPE;
  v_name text; v_category text; v_main text; v_sub text; v_txn text;
  v_price numeric; v_mid uuid; v_material_id text;
BEGIN
  SELECT * INTO a FROM public.expense_approvals WHERE id = p_approval_id;
  IF NOT FOUND OR a.stage IS DISTINCT FROM 'POSTED' THEN RETURN NULL; END IF;
  v_txn := upper(btrim(COALESCE(a.transaction_type, '')));
  IF v_txn NOT IN ('EXPENSE','PROCUREMENT') THEN RETURN NULL; END IF;
  v_main := upper(btrim(COALESCE(a.payload->>'main_category_name', '')));
  v_sub := upper(btrim(COALESCE(a.payload->>'sub_category_name', '')));
  IF v_main <> 'PRODUCTION' OR v_sub NOT IN ('CUTTING','SEWING','FINISHING') THEN RETURN NULL; END IF;
  v_name := btrim(COALESCE(a.payload->>'nama_barang', ''));
  IF v_name = '' OR length(v_name) > 500 THEN RETURN NULL; END IF;
  v_category := v_sub;
  IF jsonb_typeof(a.payload->'unit_price') = 'number'
    AND (a.payload->>'unit_price')::numeric >= 0
    AND (a.payload->>'unit_price')::numeric <= 9007199254740991 THEN
    v_price := (a.payload->>'unit_price')::numeric;
  ELSE
    v_price := NULL;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(lower(v_name), 0));
  SELECT * INTO existing FROM public.material_catalog
    WHERE lower(btrim(name)) = lower(v_name)
    ORDER BY (source_approval_id = a.id) DESC, (price_source = 'APPROVAL') DESC, id
    LIMIT 1 FOR UPDATE;

  IF FOUND THEN
    v_mid := existing.id;
    -- Manual explicit price wins; keep the manual row untouched.
    IF existing.price_source = 'MANUAL' AND existing.unit_price IS NOT NULL THEN RETURN v_mid; END IF;
    -- No price in this approval: do not erase an existing price.
    IF v_price IS NULL THEN RETURN v_mid; END IF;
    -- Older approval replay cannot overwrite a newer approval price.
    IF existing.source_approval_created_at IS NOT NULL
      AND existing.price_source = 'APPROVAL'
      AND existing.source_approval_id IS DISTINCT FROM a.id
      AND existing.source_approval_created_at > a.created_at THEN
      RETURN v_mid;
    END IF;
    -- Same approval + same price: idempotent no-op.
    IF existing.price_source = 'APPROVAL'
      AND existing.source_approval_id IS NOT DISTINCT FROM a.id
      AND existing.unit_price IS NOT DISTINCT FROM v_price THEN
      RETURN v_mid;
    END IF;
    UPDATE public.material_catalog SET
      unit_price = v_price, price_source = 'APPROVAL',
      source_approval_id = a.id, source_approval_created_at = a.created_at,
      price_updated_at = now(), revision = revision + 1
    WHERE id = v_mid;
    RETURN v_mid;
  END IF;

  v_material_id := 'APR-' || upper(substr(md5(lower(v_name)), 1, 10));
  IF EXISTS (SELECT 1 FROM public.material_catalog WHERE material_id = v_material_id) THEN
    v_material_id := 'APR-' || upper(substr(md5(lower(v_name) || '|' || a.id::text), 1, 10));
  END IF;
  INSERT INTO public.material_catalog(
    material_id, name, category, unit, active, revision,
    unit_price, price_source, source_approval_id, price_updated_at, source_approval_created_at
  ) VALUES (
    v_material_id, v_name, v_category, '-', true, 0,
    v_price,
    CASE WHEN v_price IS NULL THEN NULL ELSE 'APPROVAL' END,
    CASE WHEN v_price IS NULL THEN NULL ELSE a.id END,
    CASE WHEN v_price IS NULL THEN NULL ELSE now() END,
    CASE WHEN v_price IS NULL THEN NULL ELSE a.created_at END
  ) RETURNING id INTO v_mid;
  RETURN v_mid;
END $$;

REVOKE ALL ON FUNCTION public.material_catalog_apply_approval(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.material_catalog_approval_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.stage = 'POSTED' AND (TG_OP = 'INSERT' OR OLD.stage IS DISTINCT FROM 'POSTED') THEN
    PERFORM public.material_catalog_apply_approval(NEW.id);
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.material_catalog_approval_sync() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS material_catalog_approval_sync ON public.expense_approvals;
CREATE TRIGGER material_catalog_approval_sync
  AFTER INSERT OR UPDATE OF stage ON public.expense_approvals
  FOR EACH ROW EXECUTE FUNCTION public.material_catalog_approval_sync();

-- Idempotent backfill for approvals already POSTED before this migration.
DO $backfill$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.expense_approvals
    WHERE stage = 'POSTED' AND transaction_type IN ('Expense','Procurement') LOOP
    PERFORM public.material_catalog_apply_approval(r.id);
  END LOOP;
END $backfill$;

NOTIFY pgrst, 'reload schema';
