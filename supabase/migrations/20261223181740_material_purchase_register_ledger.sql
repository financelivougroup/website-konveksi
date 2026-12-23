-- Flow #18 req 3: Material/Non-Material purchase capture + Register Material ledger.
-- Prepared for parent; NOT applied to live. Rehearse inside BEGIN ... ROLLBACK.
--
-- Rules (verified against live konveksi_local schema 2026-12-23):
--   * Only expense_approvals with stage = 'POSTED', transaction_type in
--     ('Procurement','Expense') and payload.material_type = 'MATERIAL'
--     (case-insensitive, trimmed) become a material_purchases row.
--     Non-Material purchases (alat: kursi, meja) never enter the register.
--   * material_name = btrim(payload.nama_barang)
--     category = btrim(coalesce(nullif(payload.item_name,''), payload.sub_category_name, ''))
--     qty = payload.quantity, unit_price = payload.unit_price,
--     total_value = qty * unit_price, vendor_name = payload.vendor_name,
--     purchased_at = payload.entry_date (invalid/missing date -> NULL).
--     Rows with non-numeric/non-positive qty or missing/invalid unit_price are
--     skipped rather than invented.
--   * Replaying the same approval is a no-op (on conflict (approval_id) do nothing).
--   * material_catalog stays in sync for existing consumers (Sampling Request
--     material picker, OrderEntry price prefill): old approval trigger and its
--     unique index are dropped; the new capture upserts by lower(btrim(name)),
--     creates MAT-<md5> ids only when absent, and sets an APPROVAL price to the
--     weighted average (sum(total_value)/sum(qty), rounded to 2 decimals) over
--     all material_purchases for that material name. MANUAL price rows are
--     never overwritten. Revision bumps only when the price actually changes.
--   * material_register_list() aggregates material_purchases by
--     lower(btrim(material_name)). Terpakai (usedQty) comes from BOM lines in
--     production_orders.material_sourcing where providedBy = 'KONVEKSI' and
--     lower(btrim(materialId)) equals the material name key, limited to orders
--     with lifecycle_stage in ('PREPARE','CUTTING','PROGRESS','COMPLETED')
--     (REQUEST, COSTING and RECEIVE are excluded). SizeRates with entries use
--     per-size planned_quantity; otherwise total planned_quantity.
--     Sisa = purchased qty - terpakai. All values are derived, never stored.
--   * Register RPC guards: production_require_write() (owner/inventory/finance)
--     and dashboard_access_require('register-material', false).

CREATE TABLE IF NOT EXISTS public.material_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  approval_id uuid NOT NULL UNIQUE REFERENCES public.expense_approvals(id) ON DELETE CASCADE,
  material_name text NOT NULL,
  category text NOT NULL,
  qty numeric NOT NULL CHECK (qty > 0),
  unit_price numeric NOT NULL CHECK (unit_price >= 0),
  total_value numeric NOT NULL,
  vendor_name text,
  purchased_at date,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS material_purchases_name_norm_idx
  ON public.material_purchases (lower(btrim(material_name)));

ALTER TABLE public.material_purchases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.material_purchases FROM PUBLIC, anon, authenticated;

-- Old approval -> catalog sync is replaced by the material capture trigger.
DROP TRIGGER IF EXISTS material_catalog_approval_sync ON public.expense_approvals;
DROP INDEX IF EXISTS public.material_catalog_source_approval_uidx;

CREATE OR REPLACE FUNCTION public.material_register_apply(p_approval_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  a public.expense_approvals%ROWTYPE;
  existing public.material_catalog%ROWTYPE;
  v_name text; v_category text; v_vendor text; v_date date;
  v_qty numeric; v_price numeric; v_avg numeric; v_avg_rounded numeric;
  v_material_id text; v_n integer; v_mid uuid; v_exists boolean;
BEGIN
  SELECT * INTO a FROM public.expense_approvals WHERE id = p_approval_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF a.stage IS DISTINCT FROM 'POSTED' THEN RETURN; END IF;
  IF upper(btrim(coalesce(a.transaction_type, ''))) NOT IN ('PROCUREMENT', 'EXPENSE') THEN RETURN; END IF;
  IF upper(btrim(coalesce(a.payload->>'material_type', ''))) <> 'MATERIAL' THEN RETURN; END IF;

  v_name := btrim(coalesce(a.payload->>'nama_barang', ''));
  IF v_name = '' OR length(v_name) > 500 THEN RETURN; END IF;

  IF coalesce(a.payload->>'quantity', '') !~ '^-?[0-9]+([.][0-9]+)?$' THEN RETURN; END IF;
  v_qty := (a.payload->>'quantity')::numeric;
  IF v_qty IS NULL OR v_qty <= 0 THEN RETURN; END IF;

  IF coalesce(a.payload->>'unit_price', '') !~ '^-?[0-9]+([.][0-9]+)?$' THEN RETURN; END IF;
  v_price := (a.payload->>'unit_price')::numeric;
  IF v_price IS NULL OR v_price < 0 THEN RETURN; END IF;

  v_category := btrim(coalesce(
    nullif(btrim(coalesce(a.payload->>'item_name', '')), ''),
    nullif(btrim(coalesce(a.payload->>'sub_category_name', '')), ''),
    ''
  ));
  v_vendor := nullif(btrim(coalesce(a.payload->>'vendor_name', '')), '');
  v_date := NULL;
  IF coalesce(a.payload->>'entry_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN
    BEGIN
      v_date := left(a.payload->>'entry_date', 10)::date;
    EXCEPTION WHEN others THEN
      v_date := NULL;
    END;
  END IF;

  INSERT INTO public.material_purchases (
    approval_id, material_name, category, qty, unit_price, total_value, vendor_name, purchased_at
  ) VALUES (
    a.id, v_name, v_category, v_qty, v_price, v_qty * v_price, v_vendor, v_date
  ) ON CONFLICT (approval_id) DO NOTHING;

  -- Keep material_catalog price in sync with the weighted average of all purchases.
  PERFORM pg_advisory_xact_lock(hashtextextended(lower(v_name), 0));
  SELECT * INTO existing FROM public.material_catalog
    WHERE lower(btrim(name)) = lower(v_name)
    ORDER BY (price_source = 'APPROVAL') DESC, id
    LIMIT 1 FOR UPDATE;
  v_exists := FOUND;

  SELECT (sum(total_value) / sum(qty)) INTO v_avg
    FROM public.material_purchases
    WHERE lower(btrim(material_name)) = lower(v_name);
  IF v_avg IS NULL THEN RETURN; END IF;
  v_avg_rounded := round(v_avg, 2);

  IF v_exists THEN
    -- Never overwrite an explicit MANUAL price row.
    IF existing.price_source = 'MANUAL' THEN RETURN; END IF;
    IF existing.unit_price IS DISTINCT FROM v_avg_rounded
      OR existing.price_source IS DISTINCT FROM 'APPROVAL' THEN
      UPDATE public.material_catalog SET
        unit_price = v_avg_rounded,
        price_source = 'APPROVAL',
        price_updated_at = now(),
        revision = revision + 1
      WHERE id = existing.id;
    END IF;
    RETURN;
  END IF;

  v_n := 0;
  LOOP
    v_material_id := 'MAT-' || upper(substr(md5(lower(v_name) || CASE WHEN v_n = 0 THEN '' ELSE '|' || v_n::text END), 1, 10));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.material_catalog WHERE material_id = v_material_id);
    v_n := v_n + 1;
    IF v_n > 20 THEN
      v_material_id := 'MAT-' || upper(substr(md5(lower(v_name) || '|' || a.id::text), 1, 10));
      EXIT;
    END IF;
  END LOOP;

  INSERT INTO public.material_catalog (
    material_id, name, category, unit, active, revision,
    unit_price, price_source, price_updated_at
  ) VALUES (
    v_material_id, v_name, v_category, '-', true, 0,
    v_avg_rounded, 'APPROVAL', now()
  ) RETURNING id INTO v_mid;
END $$;

REVOKE ALL ON FUNCTION public.material_register_apply(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.material_register_capture()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.stage = 'POSTED' THEN
    PERFORM public.material_register_apply(NEW.id);
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.material_register_capture() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS material_register_capture ON public.expense_approvals;
CREATE TRIGGER material_register_capture
  AFTER INSERT OR UPDATE OF stage ON public.expense_approvals
  FOR EACH ROW EXECUTE FUNCTION public.material_register_capture();

-- Idempotent backfill for approvals already POSTED before this migration.
DO $backfill$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.expense_approvals
    WHERE stage = 'POSTED'
      AND transaction_type IN ('Expense', 'Procurement')
      AND upper(btrim(coalesce(payload->>'material_type', ''))) = 'MATERIAL'
  LOOP
    PERFORM public.material_register_apply(r.id);
  END LOOP;
END $backfill$;

CREATE OR REPLACE FUNCTION public.material_register_list()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN
  PERFORM public.sampling_require_role(false);
  PERFORM public.dashboard_access_require('register-material', false);
  RETURN (
    WITH purchases AS (
      SELECT lower(btrim(material_name)) AS key,
             sum(qty) AS qty,
             sum(total_value) AS total_value
      FROM public.material_purchases
      GROUP BY 1
    ),
    name_counts AS (
      SELECT lower(btrim(material_name)) AS key,
             btrim(material_name) AS name,
             count(*) AS n,
             max(created_at) AS latest_created_at
      FROM public.material_purchases
      GROUP BY 1, 2
    ),
    name_pick AS (
      SELECT DISTINCT ON (key) key, name
      FROM name_counts
      ORDER BY key, n DESC, latest_created_at DESC, name ASC
    ),
    category_pick AS (
      SELECT DISTINCT ON (lower(btrim(material_name)))
             lower(btrim(material_name)) AS key,
             btrim(category) AS category
      FROM public.material_purchases
      WHERE nullif(btrim(category), '') IS NOT NULL
      ORDER BY 1, purchased_at DESC NULLS LAST, created_at DESC, id DESC
    ),
    usage_raw AS (
      SELECT lower(btrim(line->>'materialId')) AS key,
             CASE
               WHEN jsonb_typeof(line->'sizeRates') = 'array'
                 AND jsonb_array_length(line->'sizeRates') > 0 THEN
                 (SELECT coalesce(sum(
                    (CASE WHEN coalesce(r->>'qtyPerPiece', '') ~ '^-?[0-9]+([.][0-9]+)?$'
                          THEN (r->>'qtyPerPiece')::numeric ELSE 0 END) *
                    coalesce((SELECT sum(v.planned_quantity)
                              FROM public.production_order_variations v
                              WHERE v.production_order_id = o.id
                                AND upper(btrim(v.size)) = upper(btrim(coalesce(r->>'size', '')))), 0)
                  ), 0)
                  FROM jsonb_array_elements(line->'sizeRates') r)
               ELSE
                 (CASE WHEN coalesce(line->>'qtyPerPiece', '') ~ '^-?[0-9]+([.][0-9]+)?$'
                       THEN (line->>'qtyPerPiece')::numeric ELSE 0 END) *
                 coalesce((SELECT sum(v.planned_quantity)
                           FROM public.production_order_variations v
                           WHERE v.production_order_id = o.id), 0)
             END AS used_qty
      FROM public.production_orders o
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(o.material_sourcing) = 'array'
             THEN o.material_sourcing ELSE '[]'::jsonb END
      ) line
      WHERE o.lifecycle_stage IN ('PREPARE', 'CUTTING', 'PROGRESS', 'COMPLETED')
        AND jsonb_typeof(line) = 'object'
        AND line->>'providedBy' = 'KONVEKSI'
        AND nullif(btrim(coalesce(line->>'materialId', '')), '') IS NOT NULL
    ),
    usage AS (
      SELECT key, sum(coalesce(used_qty, 0)) AS used_qty
      FROM usage_raw
      GROUP BY 1
    ),
    agg AS (
      SELECT p.key,
             np.name,
             coalesce(cp.category, '') AS category,
             p.qty,
             p.total_value,
             CASE WHEN p.qty > 0 THEN p.total_value / p.qty ELSE 0 END AS avg_price,
             coalesce(u.used_qty, 0) AS used_qty
      FROM purchases p
      JOIN name_pick np ON np.key = p.key
      LEFT JOIN category_pick cp ON cp.key = p.key
      LEFT JOIN usage u ON u.key = p.key
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', substr(md5(key), 1, 8) || '-' || substr(md5(key), 9, 4) || '-4' || substr(md5(key), 14, 3)
            || '-8' || substr(md5(key), 18, 3) || '-' || substr(md5(key), 21, 12),
      'name', name,
      'category', category,
      'qty', qty,
      'totalValue', total_value,
      'avgPrice', avg_price,
      'usedQty', used_qty,
      'usedValue', used_qty * avg_price,
      'remainingQty', qty - used_qty,
      'remainingValue', (qty - used_qty) * avg_price
    ) ORDER BY lower(name), name), '[]'::jsonb)
    FROM agg
  );
END $$;

REVOKE ALL ON FUNCTION public.material_register_list() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.material_register_list() TO authenticated;

NOTIFY pgrst, 'reload schema';
