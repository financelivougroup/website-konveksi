-- Advisory product-only scan. Pair/reserve/finalize still validate both labels,
-- worker eligibility and the exact predecessor under their own locks.
DO $migration$
BEGIN
CREATE OR REPLACE FUNCTION public.qr_operator_product_check(p_station text, p_product_token uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$
DECLARE
  denied constant jsonb := '{"status":"unavailable"}';
  actor uuid := auth.uid();
  piece public.qr_product_pieces%ROWTYPE;
  duplicate jsonb;
BEGIN
  IF actor IS NULL OR p_product_token IS NULL OR p_station IS NULL
     OR p_station NOT IN ('sewing','finishing') THEN RETURN denied; END IF;
  BEGIN
    PERFORM public.dashboard_access_require('qr-operator',true);
  EXCEPTION WHEN insufficient_privilege THEN RETURN denied;
  END;
  IF public.qr_operator_activation_ready() IS NOT TRUE OR NOT EXISTS (
    SELECT FROM public.qr_operator_station_grants g WHERE g.actor_id = actor AND g.station = p_station
  ) THEN RETURN denied; END IF;

  -- Issued legacy batches have approval but no enrollment. Never infer an
  -- approval from issuance, or apply the legacy exemption to enrolled orders.
  SELECT p.* INTO piece
  FROM public.qr_product_pieces p
  JOIN public.qr_product_batches b ON b.order_id = p.order_id
  JOIN public.qr_operator_batch_approvals a ON a.order_id = b.order_id AND a.batch_issued_at = b.issued_at
  JOIN public.production_orders o ON o.id = p.order_id
  JOIN public.work_orders w ON w.id = p.work_order_id AND w.source_order_id = o.id
    AND w.source_variation_id = p.variation_id
  JOIN public.production_order_variations v ON v.id = p.variation_id AND v.production_order_id = o.id
  WHERE p.token = p_product_token AND b.issued_at IS NOT NULL
    AND CASE WHEN EXISTS (SELECT FROM public.qr_operator_enrolled_orders q WHERE q.order_id = o.id) THEN
      o.lifecycle_stage IN ('CUTTING','PROGRESS') AND w.prod_status IN ('NEW','PROGRESS')
      AND w.invoice_status = 'NONE'
      AND NOT EXISTS (SELECT FROM public.sewing_records s WHERE s.work_order_id = w.id AND left(s.id,3) <> 'QR-')
      AND NOT EXISTS (SELECT FROM public.finishing_records f WHERE f.work_order_id = w.id AND left(f.id,3) <> 'QR-')
      AND public.production_order_price_is_complete(o.id) IS TRUE
      AND public.qr_cutting_keys(public.qr_cutting_manifest(o.id)) = public.qr_cutting_keys(b.cutting_manifest)
      AND EXISTS (SELECT FROM public.cutting_records c WHERE c.work_order_id = w.id
        AND c.planned_quantity = v.planned_quantity AND nullif(btrim(c.execution_pic),'') IS NOT NULL
        AND nullif(btrim(c.evidence_path),'') IS NOT NULL)
    ELSE true END;
  IF NOT FOUND THEN RETURN denied; END IF;

  SELECT jsonb_build_object('status','already_recorded','picName',nullif(btrim(pic.pic_penjahit),''),
                            'recordedAt',e.recorded_at) INTO duplicate
  FROM public.qr_piece_stage_events e
  LEFT JOIN public.register_penjahit pic ON pic.id = CASE WHEN e.stage = 'sewing'
    THEN e.sewing_tailor_id ELSE e.finishing_pic_id END
  WHERE e.product_token = piece.token AND e.stage = p_station;
  IF FOUND THEN RETURN duplicate; END IF;

  IF p_station = 'finishing' AND NOT EXISTS (
    SELECT FROM public.qr_piece_stage_events e
    JOIN public.qr_operator_video_reservations r ON r.reservation_id = e.reservation_id
    JOIN public.qr_tailor_identities t ON t.token = r.tailor_token AND t.issued_at IS NOT NULL
      AND t.tailor_id = r.tailor_id AND t.tailor_code = r.tailor_code
    WHERE e.product_token = piece.token AND e.stage = 'sewing'
      AND r.product_token = e.product_token AND r.station = e.stage AND r.actor_id = e.recorder_id
      AND r.tailor_id = e.sewing_tailor_id AND r.tailor_code = e.sewing_tailor_code
      AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
      AND r.order_id = piece.order_id AND r.work_order_id = piece.work_order_id AND r.variation_id = piece.variation_id
      AND r.is_current AND r.attested_at <= e.recorded_at
  ) THEN RETURN '{"status":"sewing_required"}'::jsonb; END IF;
  RETURN '{"status":"ready"}'::jsonb;
END;
$function$;
REVOKE ALL ON FUNCTION public.qr_operator_product_check(text,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.qr_operator_product_check(text,uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
END;
$migration$;
