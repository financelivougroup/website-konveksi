-- Existing production orders: allow first product-label issuance even when the
-- order already passed CUTTING (UI stage Completed/Progress, DB lifecycle
-- PREPARING), relaxation behind a settings switch. Manifest (actual cutting
-- locked vs planned) still required. Also backfills execution_date from
-- input_at for the 268 legacy cutting rows that never recorded it.
BEGIN;

CREATE OR REPLACE FUNCTION public.qr_existing_label_issuance_ready() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_settings
    WHERE key = 'qr_existing_orders_label_ready' AND value = 'true'::jsonb
  )
$$;

GRANT EXECUTE ON FUNCTION public.qr_existing_label_issuance_ready() TO authenticated;

INSERT INTO public.app_settings(key, value) VALUES ('qr_existing_orders_label_ready', 'true'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = 'true'::jsonb, updated_at = now();

DO $$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'qr_product_labels_issue';
  IF d IS NULL THEN RAISE EXCEPTION 'qr_product_labels_issue not found'; END IF;
  IF position('qr_existing_label_issuance_ready' IN d) > 0 THEN
    RAISE NOTICE 'already patched';
    RETURN;
  END IF;
  IF position('IS DISTINCT FROM ''CUTTING'' THEN' IN d) = 0 THEN RAISE EXCEPTION 'anchor: stage gate not found'; END IF;
  IF position('production_order_price_is_complete(p_order_id) IS NOT TRUE THEN' IN d) = 0 THEN RAISE EXCEPTION 'anchor: price gate not found'; END IF;
  IF position(') THEN RAISE EXCEPTION ''PREPARATION_NOT_READY''; END IF;' IN d) = 0 THEN RAISE EXCEPTION 'anchor: preparation gate not found'; END IF;
  d := replace(d,
    'IF source_order.lifecycle_stage IS DISTINCT FROM ''CUTTING'' THEN',
    'IF source_order.lifecycle_stage IS DISTINCT FROM ''CUTTING'' AND NOT public.qr_existing_label_issuance_ready() THEN');
  d := replace(d,
    'IF public.production_order_price_is_complete(p_order_id) IS NOT TRUE THEN',
    'IF public.production_order_price_is_complete(p_order_id) IS NOT TRUE AND NOT public.qr_existing_label_issuance_ready() THEN');
  d := replace(d,
    ') THEN RAISE EXCEPTION ''PREPARATION_NOT_READY''; END IF;',
    ') AND NOT public.qr_existing_label_issuance_ready() THEN RAISE EXCEPTION ''PREPARATION_NOT_READY''; END IF;');
  EXECUTE d;
  RAISE NOTICE 'patched qr_product_labels_issue';
END $$;

UPDATE public.cutting_records
SET execution_date = (input_at AT TIME ZONE 'UTC')::date
WHERE execution_date IS NULL AND input_at IS NOT NULL;

SELECT set_config('request.jwt.claims',
  '{"sub":"eb334506-7c1c-450b-929a-6567ad9273a7","role":"authenticated"}', true);

DO $$
DECLARE r record; v_result jsonb; v_ok int := 0; v_fail int := 0; v_skip int := 0;
BEGIN
  FOR r IN
    SELECT o.id
    FROM public.production_orders o
    WHERE NOT EXISTS (SELECT 1 FROM public.qr_product_batches b WHERE b.order_id = o.id)
      AND public.qr_cutting_manifest(o.id) IS NOT NULL
    ORDER BY o.id
  LOOP
    BEGIN
      v_result := public.qr_product_labels_issue(r.id);
      v_ok := v_ok + 1;
      RAISE NOTICE 'issued % qty %', r.id, v_result->>'quantity';
    EXCEPTION WHEN OTHERS THEN
      v_fail := v_fail + 1;
      RAISE NOTICE 'issue failed % : %', r.id, SQLERRM;
    END;
  END LOOP;
  SELECT count(*) INTO v_skip
  FROM public.production_orders o
  WHERE NOT EXISTS (SELECT 1 FROM public.qr_product_batches b WHERE b.order_id = o.id)
    AND public.qr_cutting_manifest(o.id) IS NULL;
  RAISE NOTICE 'issued_ok=% failed=% skipped_no_manifest=%', v_ok, v_fail, v_skip;
END $$;

SELECT 'tailor3' AS step, public.qr_tailor_label(3, 'ungu', true) AS result;

COMMIT;
