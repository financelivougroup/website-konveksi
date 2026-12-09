-- Production costing, public receive form and scoped master-product reads.
--
-- Client contracts (zod strict / documented response shapes):
--   production_order_price_save(p_input jsonb)      -> {orderId,totalPerPiece}
--   receive_form_link(p_order_id text)              -> {token}
--   receive_form_public_get(p_token text)           -> {order,materials,receipt}
--   receive_form_public_save(p_token text,p_input)  -> {orderId,count}
--   master_products_read(p_scope,p_batch_id,...)    -> {scope,rows,nextCursor}
--
-- Public form access is token-only: the link table stores a SHA-256 hash of a
-- random token and is readable/writable exclusively through SECURITY DEFINER
-- functions. No anonymous table grants or policies are created.
--
-- Idempotent: safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- Receive-form links: replace the plaintext token with a SHA-256 hash.
-- Existing links are preserved by hashing their current token first.
-- ---------------------------------------------------------------------------
ALTER TABLE public.receive_form_links
  ADD COLUMN IF NOT EXISTS token_hash text;

DO $migrate_receive_token$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'receive_form_links' AND column_name = 'token'
  ) THEN
    EXECUTE $sql$
      UPDATE public.receive_form_links
      SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex')
      WHERE token_hash IS NULL
    $sql$;
    EXECUTE 'ALTER TABLE public.receive_form_links DROP COLUMN token';
  END IF;
END
$migrate_receive_token$;

DO $receive_token_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'receive_form_links_token_hash_check'
      AND conrelid = 'public.receive_form_links'::regclass
  ) THEN
    ALTER TABLE public.receive_form_links
      ADD CONSTRAINT receive_form_links_token_hash_check
      CHECK (token_hash ~ '^[0-9a-f]{64}$');
  END IF;
END
$receive_token_constraints$;

ALTER TABLE public.receive_form_links
  ALTER COLUMN token_hash SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS receive_form_links_token_hash_key
  ON public.receive_form_links (token_hash);

ALTER TABLE public.receive_form_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.receive_form_links FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.receive_form_links TO service_role;

-- ---------------------------------------------------------------------------
-- Testing-scope master product registry.
-- Final products stay in public.master_products; testing rows live here so a
-- direct final read can never leak them. Both tables are RPC-only.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.master_product_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reset')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  reset_by uuid,
  reset_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.master_product_test_rows (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES public.master_product_batches(id) ON DELETE CASCADE,
  brand text NOT NULL,
  product_id text NOT NULL,
  product text NOT NULL,
  category text,
  status_product text,
  warning_stock text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS master_product_test_rows_batch_id_idx
  ON public.master_product_test_rows (batch_id, id);

ALTER TABLE public.master_product_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.master_product_test_rows ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.master_product_batches FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.master_product_test_rows FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.master_product_batches TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.master_product_test_rows TO service_role;

-- ---------------------------------------------------------------------------
-- production_order_price_save
-- Replaces the Costing component set and lets the existing trigger (plus the
-- explicit recompute below) own total_per_piece.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_order_price_save(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor uuid;
  v_order_id text;
  v_components jsonb;
  v_keys text[] := ARRAY[]::text[];
  v_price_id uuid;
  v_total bigint;
  v_label text;
  v_sort integer;
  v_value numeric;
  x jsonb;
BEGIN
  v_actor := public.production_require_write();

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT: input';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_input) AS k
    WHERE k NOT IN ('orderId', 'components')
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT: keys';
  END IF;

  v_order_id := btrim(COALESCE(p_input->>'orderId', ''));
  IF v_order_id = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;

  v_components := p_input->'components';
  IF jsonb_typeof(v_components) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_INPUT: components';
  END IF;
  IF jsonb_array_length(v_components) > 8 THEN
    RAISE EXCEPTION 'INVALID_INPUT: too many components';
  END IF;

  PERFORM 1 FROM public.production_orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  INSERT INTO public.production_order_prices (production_order_id, total_per_piece)
  VALUES (v_order_id, 0)
  ON CONFLICT (production_order_id) DO NOTHING;

  SELECT p.id INTO v_price_id
  FROM public.production_order_prices p
  WHERE p.production_order_id = v_order_id;

  FOR x IN SELECT value FROM jsonb_array_elements(v_components) LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_INPUT: component';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_object_keys(x) AS k
      WHERE k NOT IN ('key', 'value')
    ) THEN
      RAISE EXCEPTION 'INVALID_INPUT: component keys';
    END IF;
    IF COALESCE(x->>'key', '') NOT IN (
      'potong', 'jahit', 'obras', 'finishing',
      'operational', 'material_basic', 'margin', 'jasa_pasang_kancing'
    ) THEN
      RAISE EXCEPTION 'INVALID_INPUT: component key %', COALESCE(x->>'key', '');
    END IF;
    IF x->>'key' = ANY (v_keys) THEN
      RAISE EXCEPTION 'INVALID_INPUT: duplicate component %', x->>'key';
    END IF;
    IF jsonb_typeof(x->'value') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'INVALID_INPUT: component value %', x->>'key';
    END IF;
    v_value := (x->>'value')::numeric;
    IF v_value < 0 OR v_value > 2147483647 OR v_value <> trunc(v_value) THEN
      RAISE EXCEPTION 'INVALID_INPUT: component value %', x->>'key';
    END IF;

    v_keys := v_keys || (x->>'key');
    v_label := CASE x->>'key'
      WHEN 'potong' THEN 'Potong'
      WHEN 'jahit' THEN 'Jahit'
      WHEN 'obras' THEN 'Obras'
      WHEN 'finishing' THEN 'Finishing'
      WHEN 'operational' THEN 'Operational'
      WHEN 'material_basic' THEN 'Material Basic'
      WHEN 'margin' THEN 'Margin'
      WHEN 'jasa_pasang_kancing' THEN 'Jasa Pasang Kancing'
    END;
    v_sort := CASE x->>'key'
      WHEN 'potong' THEN 0
      WHEN 'jahit' THEN 1
      WHEN 'obras' THEN 2
      WHEN 'finishing' THEN 3
      WHEN 'operational' THEN 4
      WHEN 'material_basic' THEN 5
      WHEN 'margin' THEN 6
      WHEN 'jasa_pasang_kancing' THEN 7
    END;

    INSERT INTO public.production_order_price_components (
      order_price_id, component_key, label, amount_per_piece, sort_order
    )
    VALUES (v_price_id, x->>'key', v_label, v_value::integer, v_sort)
    ON CONFLICT (order_price_id, component_key) DO UPDATE
      SET amount_per_piece = EXCLUDED.amount_per_piece,
          label = EXCLUDED.label,
          sort_order = EXCLUDED.sort_order,
          updated_at = now();
  END LOOP;

  DELETE FROM public.production_order_price_components c
  WHERE c.order_price_id = v_price_id
    AND NOT (c.component_key = ANY (v_keys));

  SELECT COALESCE(sum(amount_per_piece), 0)
  INTO v_total
  FROM public.production_order_price_components c
  WHERE c.order_price_id = v_price_id;

  IF v_total > 2147483647 THEN
    RAISE EXCEPTION 'INVALID_INPUT: total overflow';
  END IF;

  UPDATE public.production_order_prices
  SET total_per_piece = v_total::integer,
      updated_at = now()
  WHERE id = v_price_id;

  RETURN jsonb_build_object(
    'orderId', v_order_id,
    'totalPerPiece', v_total::integer
  );
END
$function$;

REVOKE ALL ON FUNCTION public.production_order_price_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_order_price_save(jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- receive_form_link
-- Creates or rotates the public token for one order. The caller sees the raw
-- token once; only its hash is persisted.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receive_form_link(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor uuid;
  v_order_id text;
  v_token text;
  v_hash text;
BEGIN
  v_actor := public.production_require_write();

  v_order_id := btrim(COALESCE(p_order_id, ''));
  IF v_order_id = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('receive_form:' || v_order_id, 0));

  PERFORM 1 FROM public.production_orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  LOOP
    v_token := encode(
      sha256(convert_to(
        gen_random_uuid()::text || ':' || clock_timestamp()::text || ':' ||
        random()::text || ':' || v_order_id,
        'UTF8'
      )),
      'hex'
    );
    v_hash := encode(sha256(convert_to(v_token, 'UTF8')), 'hex');
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.receive_form_links l WHERE l.token_hash = v_hash
    );
  END LOOP;

  INSERT INTO public.receive_form_links (order_id, token_hash, created_by)
  VALUES (v_order_id, v_hash, v_actor)
  ON CONFLICT (order_id) DO UPDATE
    SET token_hash = EXCLUDED.token_hash,
        created_at = now(),
        created_by = EXCLUDED.created_by,
        revoked_at = NULL;

  RETURN jsonb_build_object('token', v_token);
END
$function$;

REVOKE ALL ON FUNCTION public.receive_form_link(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_form_link(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- receive_form_public_get
-- Token-only read. Deliberately granted to anon; no auth.uid() requirement.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receive_form_public_get(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_token text;
  v_hash text;
  v_order_id text;
  o public.production_orders%ROWTYPE;
  v_materials jsonb;
  v_receipt jsonb;
BEGIN
  v_token := btrim(COALESCE(p_token, ''));
  IF v_token = '' OR length(v_token) > 256 THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  v_hash := encode(sha256(convert_to(v_token, 'UTF8')), 'hex');

  SELECT l.order_id INTO v_order_id
  FROM public.receive_form_links l
  WHERE l.token_hash = v_hash AND l.revoked_at IS NULL;

  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  SELECT * INTO o FROM public.production_orders WHERE id = v_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF jsonb_typeof(o.material_sourcing) = 'array'
     AND jsonb_array_length(o.material_sourcing) > 0 THEN
    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'material', COALESCE(NULLIF(btrim(s.value->>'materialId'), ''), s.value->>'material'),
               'unit', COALESCE(s.value->>'unit', ''),
               'qtyPerPiece', CASE
                 WHEN COALESCE(s.value->>'qtyPerPiece', '') ~ '^[0-9]+(\.[0-9]+)?$'
                   THEN (s.value->>'qtyPerPiece')::numeric
                 ELSE 0
               END
             ) ORDER BY s.ord
           ), '[]'::jsonb)
    INTO v_materials
    FROM jsonb_array_elements(o.material_sourcing) WITH ORDINALITY AS s(value, ord)
    WHERE s.value->>'providedBy' = 'CLIENT';
  ELSE
    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'material', COALESCE(l.value->>'materialId', l.value->>'material'),
               'unit', COALESCE(l.value->>'unit', ''),
               'qtyPerPiece', CASE
                 WHEN COALESCE(l.value->>'quantity', '') ~ '^[0-9]+(\.[0-9]+)?$'
                   THEN (l.value->>'quantity')::numeric
                 ELSE 0
               END
             ) ORDER BY l.ord
           ), '[]'::jsonb)
    INTO v_materials
    FROM jsonb_array_elements(
           COALESCE(o.sampling_bom_snapshot->'lines', '[]'::jsonb)
         ) WITH ORDINALITY AS l(value, ord)
    WHERE COALESCE(l.value->>'category', '') ILIKE '%fabric%';
  END IF;

  v_receipt := jsonb_build_object(
    'lines', CASE
      WHEN jsonb_typeof(o.material_receipt) = 'array' THEN o.material_receipt
      ELSE '[]'::jsonb
    END,
    'picId', o.material_receipt_pic_id,
    'date', to_char(o.material_receipt_date, 'YYYY-MM-DD'),
    'photoPath', o.material_receipt_photo_path,
    'updatedAt', o.material_receipt_updated_at
  );

  RETURN jsonb_build_object(
    'order', jsonb_build_object(
      'id', o.id,
      'product', COALESCE(o.product, ''),
      'brand', COALESCE(o.brand, ''),
      'stage', o.lifecycle_stage
    ),
    'materials', v_materials,
    'receipt', v_receipt
  );
END
$function$;

REVOKE ALL ON FUNCTION public.receive_form_public_get(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.receive_form_public_get(text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- receive_form_public_save
-- Token-only write into production_orders.material_receipt. Lines are limited
-- to the order's client-provided materials when that list is known.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receive_form_public_save(p_token text, p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_token text;
  v_hash text;
  v_order_id text;
  o public.production_orders%ROWTYPE;
  v_lines jsonb;
  v_clean jsonb := '[]'::jsonb;
  v_expected text[];
  v_date text;
  v_pic text;
  v_path text;
  v_qty numeric;
  v_material text;
  v_unit text;
  x jsonb;
  v_count integer;
BEGIN
  v_token := btrim(COALESCE(p_token, ''));
  IF v_token = '' OR length(v_token) > 256 THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  v_hash := encode(sha256(convert_to(v_token, 'UTF8')), 'hex');

  SELECT l.order_id INTO v_order_id
  FROM public.receive_form_links l
  WHERE l.token_hash = v_hash AND l.revoked_at IS NULL;

  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('receive_form:' || v_order_id, 0));

  SELECT * INTO o FROM public.production_orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  PERFORM 1 FROM public.receive_form_links l
  WHERE l.token_hash = v_hash AND l.order_id = v_order_id AND l.revoked_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT: input';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_input) AS k
    WHERE k NOT IN ('lines', 'picId', 'date')
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT: keys';
  END IF;

  v_lines := p_input->'lines';
  IF jsonb_typeof(v_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_INPUT: lines';
  END IF;
  IF jsonb_array_length(v_lines) = 0 OR jsonb_array_length(v_lines) > 200 THEN
    RAISE EXCEPTION 'INVALID_INPUT: lines';
  END IF;

  v_pic := NULLIF(btrim(COALESCE(p_input->>'picId', '')), '');
  IF v_pic IS NOT NULL AND length(v_pic) > 200 THEN
    RAISE EXCEPTION 'INVALID_INPUT: picId';
  END IF;

  v_date := NULLIF(btrim(COALESCE(p_input->>'date', '')), '');
  IF v_date IS NOT NULL THEN
    IF v_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'INVALID_INPUT: date';
    END IF;
    BEGIN
      IF to_char(v_date::date, 'YYYY-MM-DD') <> v_date THEN
        RAISE EXCEPTION 'INVALID_INPUT: date';
      END IF;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'INVALID_INPUT: date';
    END;
  END IF;

  IF jsonb_typeof(o.material_sourcing) = 'array'
     AND jsonb_array_length(o.material_sourcing) > 0 THEN
    SELECT COALESCE(array_agg(lower(btrim(COALESCE(s.value->>'materialId', s.value->>'material')))), ARRAY[]::text[])
    INTO v_expected
    FROM jsonb_array_elements(o.material_sourcing) AS s(value)
    WHERE s.value->>'providedBy' = 'CLIENT'
      AND COALESCE(s.value->>'materialId', s.value->>'material') IS NOT NULL;
  ELSE
    SELECT COALESCE(array_agg(lower(btrim(COALESCE(l.value->>'materialId', l.value->>'material')))), ARRAY[]::text[])
    INTO v_expected
    FROM jsonb_array_elements(
           COALESCE(o.sampling_bom_snapshot->'lines', '[]'::jsonb)
         ) AS l(value)
    WHERE COALESCE(l.value->>'category', '') ILIKE '%fabric%'
      AND COALESCE(l.value->>'materialId', l.value->>'material') IS NOT NULL;
  END IF;

  FOR x IN SELECT value FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS t(value, ord) ORDER BY ord LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_INPUT: line';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_object_keys(x) AS k
      WHERE k NOT IN ('material', 'qty', 'unit', 'photoPath')
    ) THEN
      RAISE EXCEPTION 'INVALID_INPUT: line keys';
    END IF;

    v_material := btrim(COALESCE(x->>'material', ''));
    v_unit := btrim(COALESCE(x->>'unit', ''));
    IF v_material = '' OR length(v_material) > 200 THEN
      RAISE EXCEPTION 'INVALID_INPUT: material';
    END IF;
    IF v_unit = '' OR length(v_unit) > 50 THEN
      RAISE EXCEPTION 'INVALID_INPUT: unit';
    END IF;
    IF jsonb_typeof(x->'qty') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'INVALID_INPUT: qty';
    END IF;
    v_qty := (x->>'qty')::numeric;
    IF v_qty <= 0 OR v_qty > 1000000000 THEN
      RAISE EXCEPTION 'INVALID_INPUT: qty';
    END IF;

    v_path := NULLIF(btrim(COALESCE(x->>'photoPath', '')), '');
    IF v_path IS NOT NULL THEN
      IF length(v_path) > 512
         OR left(v_path, 1) = '/'
         OR position(chr(92) IN v_path) > 0
         OR position('/../' IN '/' || v_path || '/') > 0 THEN
        RAISE EXCEPTION 'INVALID_INPUT: photoPath';
      END IF;
    END IF;

    IF array_length(v_expected, 1) IS NOT NULL
       AND NOT (lower(v_material) = ANY (v_expected)) THEN
      RAISE EXCEPTION 'INVALID_INPUT: material';
    END IF;

    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'material', v_material,
      'qty', v_qty,
      'unit', v_unit,
      'photoPath', v_path
    ));
  END LOOP;

  v_count := jsonb_array_length(v_clean);

  UPDATE public.production_orders
  SET material_receipt = v_clean,
      material_receipt_pic_id = v_pic,
      material_receipt_date = CASE WHEN v_date IS NULL THEN NULL ELSE v_date::date END,
      material_receipt_updated_at = now(),
      material_receipt_updated_by = NULL
  WHERE id = v_order_id;

  RETURN jsonb_build_object('orderId', v_order_id, 'count', v_count);
END
$function$;

REVOKE ALL ON FUNCTION public.receive_form_public_save(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.receive_form_public_save(text, jsonb) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- master_products_read
-- Final scope reads public.master_products; testing scope reads the isolated
-- test table after proving the batch exists and is still active. Unknown,
-- reset or unauthorized batches raise instead of returning an empty page.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.master_products_read(
  p_scope text,
  p_batch_id uuid,
  p_after_id bigint,
  p_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_scope jsonb;
  v_rows jsonb;
  v_count integer;
  v_next bigint;
  v_limit integer;
  v_batch_id uuid;
BEGIN
  v_limit := COALESCE(p_limit, 200);
  IF v_limit < 1 OR v_limit > 200 THEN
    RAISE EXCEPTION 'INVALID_INPUT: limit';
  END IF;
  IF p_after_id IS NOT NULL AND p_after_id <= 0 THEN
    RAISE EXCEPTION 'INVALID_INPUT: cursor';
  END IF;

  IF p_scope = 'final' THEN
    PERFORM public.sampling_require_role(false);
    IF p_batch_id IS NOT NULL THEN
      RAISE EXCEPTION 'INVALID_INPUT: batch';
    END IF;
    v_scope := jsonb_build_object('kind', 'final');

    SELECT COALESCE(jsonb_agg(r.row_json ORDER BY r.id), '[]'::jsonb), count(*)
    INTO v_rows, v_count
    FROM (
      SELECT m.id,
             jsonb_build_object(
               'id', m.id,
               'brand', m.brand,
               'product_id', m.product_id,
               'product', m.product,
               'category', m.category,
               'status_product', m.status_product,
               'warning_stock', m.warning_stock
             ) AS row_json
      FROM public.master_products m
      WHERE p_after_id IS NULL OR m.id > p_after_id
      ORDER BY m.id
      LIMIT v_limit + 1
    ) r;

  ELSIF p_scope = 'testing' THEN
    PERFORM public.production_require_write();
    IF p_batch_id IS NULL THEN
      RAISE EXCEPTION 'INVALID_INPUT: batch';
    END IF;
    v_batch_id := p_batch_id;

    PERFORM 1 FROM public.master_product_batches b
    WHERE b.id = v_batch_id AND b.status = 'active';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'UNKNOWN_BATCH';
    END IF;

    v_scope := jsonb_build_object('kind', 'testing', 'batchId', v_batch_id);

    SELECT COALESCE(jsonb_agg(r.row_json ORDER BY r.id), '[]'::jsonb), count(*)
    INTO v_rows, v_count
    FROM (
      SELECT t.id,
             jsonb_build_object(
               'id', t.id,
               'brand', t.brand,
               'product_id', t.product_id,
               'product', t.product,
               'category', t.category,
               'status_product', t.status_product,
               'warning_stock', t.warning_stock
             ) AS row_json
      FROM public.master_product_test_rows t
      WHERE t.batch_id = v_batch_id
        AND (p_after_id IS NULL OR t.id > p_after_id)
      ORDER BY t.id
      LIMIT v_limit + 1
    ) r;

  ELSE
    RAISE EXCEPTION 'INVALID_INPUT: scope';
  END IF;

  IF v_count > v_limit THEN
    v_next := (v_rows -> (v_limit - 1) ->> 'id')::bigint;
    SELECT jsonb_agg(e.e ORDER BY e.ord)
    INTO v_rows
    FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS e(e, ord)
    WHERE e.ord <= v_limit;
  ELSE
    v_next := NULL;
  END IF;

  RETURN jsonb_build_object(
    'scope', v_scope,
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'nextCursor', v_next
  );
END
$function$;

REVOKE ALL ON FUNCTION public.master_products_read(text, uuid, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.master_products_read(text, uuid, bigint, integer) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
