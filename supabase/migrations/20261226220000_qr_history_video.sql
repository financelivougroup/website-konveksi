-- Worker-only. p_viewer_id is from requireUser, never the request body or URL.
-- Function-local GUCs restore the gateway identity on every return/error. Resolve
-- the same dashboard rules as the production projection policies, not JWT roles.
DO $migration$
BEGIN
CREATE OR REPLACE FUNCTION public.qr_history_video_private(p_viewer_id uuid, p_reservation_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
SET request.jwt.claim.sub = '' SET request.jwt.claims = '{}'
AS $function$
DECLARE viewer jsonb;
BEGIN
  IF p_viewer_id IS NULL OR p_reservation_id IS NULL OR public.qr_operator_activation_ready() IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('request.jwt.claim.sub',p_viewer_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_viewer_id,'role','authenticated')::text,true);
  viewer := public.dashboard_access_me();
  IF viewer->>'id' IS DISTINCT FROM p_viewer_id::text OR
     (viewer->>'role' IS DISTINCT FROM 'owner' AND
      coalesce(viewer->'rules'->>'production-monitoring','none') NOT IN ('view','edit','full')) THEN
    RETURN NULL;
  END IF;
  RETURN (
    SELECT public.qr_operator_video_receipt(r) || jsonb_build_object('expiresAt',r.attested_at + interval '2184 hours')
    FROM public.qr_operator_video_reservations r
    JOIN public.qr_piece_stage_events e ON e.reservation_id = r.reservation_id
      AND e.product_token = r.product_token AND e.stage = r.station AND e.recorder_id = r.actor_id
      AND e.sewing_tailor_id = r.tailor_id AND e.sewing_tailor_code = r.tailor_code
      AND e.finishing_pic_id IS NOT DISTINCT FROM r.finishing_pic_id
    JOIN public.qr_product_pieces p ON p.token = r.product_token AND p.order_id = r.order_id
      AND p.work_order_id = r.work_order_id AND p.variation_id = r.variation_id
    JOIN public.qr_tailor_identities t ON t.token = r.tailor_token AND t.tailor_id = r.tailor_id AND t.tailor_code = r.tailor_code
    WHERE r.reservation_id = p_reservation_id AND r.is_current AND r.attested_at <= e.recorded_at
      AND r.etag IS NOT NULL AND r.sha256 IS NOT NULL AND statement_timestamp() < r.attested_at + interval '2184 hours'
      AND e.finalize_receipt->>'projectionId' = 'QR-' || r.reservation_id::text
      AND CASE r.station
        WHEN 'sewing' THEN EXISTS (SELECT FROM public.sewing_records s
          WHERE s.id = e.finalize_receipt->>'projectionId' AND s.work_order_id = r.work_order_id
            AND s.qty_selesai = 1 AND s.input_by = r.actor_id::text AND s.input_at = e.recorded_at)
        WHEN 'finishing' THEN EXISTS (SELECT FROM public.finishing_records f
          WHERE f.id = e.finalize_receipt->>'projectionId' AND f.work_order_id = r.work_order_id
            AND f.qty_finishing = 1 AND f.source = 'qr' AND f.input_by = r.actor_id::text AND f.synced_at = e.recorded_at)
        ELSE false END
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.qr_history_video_private(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.qr_history_video_private(uuid,uuid) TO service_role;
END;
$migration$;
NOTIFY pgrst, 'reload schema';
