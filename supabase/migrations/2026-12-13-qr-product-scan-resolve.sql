-- Resolve a printed product label into the Work Order identity used by the
-- sewing/kancing/finishing entry pages. The token is the random UUID printed on
-- the label, never the human-readable serial.
--
-- qr_product_pieces has RLS enabled with no policies and no table grants, so this
-- SECURITY DEFINER reader is the only dashboard path to a scanned piece. Direct
-- SELECT on qr_* stays closed.
--
-- Input is exactly {"token": "<uuid>"} (no other keys).
-- Output: {workOrderId,orderId,variationId,serialNo,productName,kodeKonveksi,
--          kodeClient,warna,size,brand}
-- Malformed/missing token raises 22023 QR_SCAN_INVALID_INPUT; an unknown token
-- raises P0001 QR_PRODUCT_NOT_FOUND.
BEGIN;

CREATE OR REPLACE FUNCTION public.qr_product_scan_resolve(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_token_text text;
  v_token uuid;
  v_result jsonb;
BEGIN
  IF p_input IS NULL
     OR jsonb_typeof(p_input) IS DISTINCT FROM 'object'
     OR NOT (p_input ? 'token')
     OR p_input - 'token' IS DISTINCT FROM '{}'::jsonb
     OR jsonb_typeof(p_input->'token') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'QR_SCAN_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  -- Scanners may upper-case the payload; the stored token is canonical lower-case UUID.
  v_token_text := lower(btrim(p_input->>'token'));
  IF v_token_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'QR_SCAN_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  v_token := v_token_text::uuid;

  SELECT jsonb_build_object(
    'workOrderId', p.work_order_id,
    'orderId', p.order_id,
    'variationId', p.variation_id,
    'serialNo', p.serial_no,
    'productName', nullif(btrim(coalesce(o.product, w.product, '')), ''),
    'kodeKonveksi', nullif(btrim(coalesce(w.product_note, b.batch_code, '')), ''),
    'kodeClient', nullif(btrim(coalesce(w.client_production_code, o.client_production_code, '')), ''),
    'warna', nullif(btrim(coalesce(v.color, '')), ''),
    'size', nullif(btrim(coalesce(v.size, '')), ''),
    'brand', nullif(btrim(coalesce(w.brand, o.brand, '')), '')
  )
  INTO v_result
  FROM public.qr_product_pieces p
  JOIN public.qr_product_batches b ON b.order_id = p.order_id
  JOIN public.production_orders o ON o.id = p.order_id
  LEFT JOIN public.work_orders w ON w.id = p.work_order_id
  LEFT JOIN public.production_order_variations v ON v.id = p.variation_id
  WHERE p.token = v_token;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'QR_PRODUCT_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.qr_product_scan_resolve(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.qr_product_scan_resolve(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
