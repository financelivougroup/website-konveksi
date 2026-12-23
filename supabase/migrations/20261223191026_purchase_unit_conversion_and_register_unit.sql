-- Flow #18: unit conversion for Material purchases and Register Material.
-- Prepared for parent; NOT applied to live. Rehearse inside BEGIN ... ROLLBACK.
--
-- Example: Shopee purchase 10 pcs @ Rp 2.000, kebutuhan dicatat dalam meter.
--   payload: quantity = 10, unit = 'pcs', conversion_factor = 2,
--            conversion_unit = 'm', unit_price = 2000
--   stored:  purchase_qty = 10, purchase_unit = 'pcs',
--            conversion_factor = 2, qty = 20 (hasil konversi), unit = 'm',
--            total_value = purchase_qty * unit_price = 20.000 -> avgPrice 1.000/m.
-- Only payload.material_type = 'MATERIAL' enters material_purchases; NON_MATERIAL
-- is ignored as before. Existing rows without conversion are backfilled to
-- purchase_qty = qty, conversion_factor = 1, unit = '-'.

ALTER TABLE public.material_purchases
  ADD COLUMN IF NOT EXISTS purchase_qty numeric,
  ADD COLUMN IF NOT EXISTS purchase_unit text,
  ADD COLUMN IF NOT EXISTS conversion_factor numeric NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS unit text;

UPDATE public.material_purchases
SET purchase_qty = coalesce(purchase_qty, qty),
    purchase_unit = coalesce(purchase_unit, unit),
    unit = coalesce(unit, purchase_unit, '-'),
    conversion_factor = coalesce(nullif(conversion_factor, 0), 1)
WHERE purchase_qty IS NULL;

CREATE OR REPLACE FUNCTION public.material_register_apply(p_approval_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  a public.expense_approvals%ROWTYPE;
  existing public.material_catalog%ROWTYPE;
  v_name text; v_category text; v_vendor text; v_date date;
  v_purchase_qty numeric; v_purchase_unit text; v_factor numeric; v_unit text;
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
  v_purchase_qty := (a.payload->>'quantity')::numeric;
  IF v_purchase_qty IS NULL OR v_purchase_qty <= 0 THEN RETURN; END IF;

  IF coalesce(a.payload->>'unit_price', '') !~ '^-?[0-9]+([.][0-9]+)?$' THEN RETURN; END IF;
  v_price := (a.payload->>'unit_price')::numeric;
  IF v_price IS NULL OR v_price < 0 THEN RETURN; END IF;

  -- Faktor konversi tidak valid/kosong diperlakukan sebagai 1 (tanpa konversi).
  v_factor := 1;
  IF coalesce(a.payload->>'conversion_factor', '') ~ '^-?[0-9]+([.][0-9]+)?$' THEN
    v_factor := (a.payload->>'conversion_factor')::numeric;
    IF v_factor IS NULL OR v_factor <= 0 THEN
      v_factor := 1;
    END IF;
  END IF;

  v_purchase_unit := nullif(btrim(coalesce(a.payload->>'unit', '')), '');
  v_qty := v_purchase_qty * v_factor;
  v_unit := coalesce(nullif(btrim(coalesce(a.payload->>'conversion_unit', '')), ''), v_purchase_unit, '-');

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
    approval_id, material_name, category, qty, unit_price, total_value, vendor_name, purchased_at,
    purchase_qty, purchase_unit, conversion_factor, unit
  ) VALUES (
    a.id, v_name, v_category, v_qty, v_price, v_purchase_qty * v_price, v_vendor, v_date,
    v_purchase_qty, v_purchase_unit, v_factor, v_unit
  ) ON CONFLICT (approval_id) DO NOTHING;

  -- Keep material_catalog price (per converted unit) and unit in sync with all purchases.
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
      OR existing.price_source IS DISTINCT FROM 'APPROVAL'
      OR existing.unit IS DISTINCT FROM v_unit THEN
      UPDATE public.material_catalog SET
        unit = v_unit,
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
    v_material_id, v_name, v_category, v_unit, true, 0,
    v_avg_rounded, 'APPROVAL', now()
  ) RETURNING id INTO v_mid;
END $function$;

REVOKE ALL ON FUNCTION public.material_register_apply(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.material_register_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
    unit_pick AS (
      SELECT DISTINCT ON (lower(btrim(material_name)))
             lower(btrim(material_name)) AS key,
             btrim(unit) AS unit
      FROM public.material_purchases
      WHERE nullif(btrim(unit), '') IS NOT NULL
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
             coalesce(up.unit, '-') AS unit,
             p.qty,
             p.total_value,
             CASE WHEN p.qty > 0 THEN p.total_value / p.qty ELSE 0 END AS avg_price,
             coalesce(u.used_qty, 0) AS used_qty
      FROM purchases p
      JOIN name_pick np ON np.key = p.key
      LEFT JOIN category_pick cp ON cp.key = p.key
      LEFT JOIN unit_pick up ON up.key = p.key
      LEFT JOIN usage u ON u.key = p.key
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', substr(md5(key), 1, 8) || '-' || substr(md5(key), 9, 4) || '-4' || substr(md5(key), 14, 3)
            || '-8' || substr(md5(key), 18, 3) || '-' || substr(md5(key), 21, 12),
      'name', name,
      'category', category,
      'unit', unit,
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
END $function$;

NOTIFY pgrst, 'reload schema';
