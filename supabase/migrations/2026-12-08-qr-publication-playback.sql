-- Apply AFTER 2026-12-08-qr-publication.sql (explicit order for files on this date).
-- No activation, publication, schema exposure, table grants, or business writes.
-- Private Worker RPCs only; never make PostgREST/legacy anon data reachable to
-- customers for this feature. The existing release hold must stay in effect.
BEGIN;

-- Resolve only the reservation pinned to the active publication and matching
-- its finalized piece/stage event. Do not use the 15-minute upload deadline as
-- playback retention; cap at both the publication deadline and original attestation.
CREATE FUNCTION public.qr_customer_video_private(p_product_token uuid, p_stage text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT public.qr_operator_video_receipt(r) || jsonb_build_object('expiresAt',deadline.expires_at)
  FROM public.qr_customer_publications pub
  JOIN public.qr_product_pieces piece ON piece.token = pub.product_token
  JOIN public.qr_piece_stage_events e ON e.product_token = pub.product_token AND e.stage = p_stage
    AND e.reservation_id = CASE p_stage WHEN 'sewing' THEN pub.sewing_reservation_id
                                        WHEN 'finishing' THEN pub.finishing_reservation_id END
  JOIN public.qr_operator_video_reservations r ON r.reservation_id = e.reservation_id
    AND r.product_token = e.product_token AND r.station = e.stage AND r.actor_id = e.recorder_id
    AND r.tailor_id = e.sewing_tailor_id AND r.tailor_code = e.sewing_tailor_code
    AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
    AND r.order_id = piece.order_id AND r.work_order_id = piece.work_order_id
    AND r.variation_id = piece.variation_id
  CROSS JOIN LATERAL (SELECT least(r.attested_at + interval '2184 hours',
    CASE p_stage WHEN 'sewing' THEN pub.sewing_expires_at WHEN 'finishing' THEN pub.finishing_expires_at END
  ) AS expires_at) deadline
  WHERE public.qr_operator_activation_ready() IS TRUE
    AND pub.product_token = p_product_token AND pub.revoked_at IS NULL
    AND p_stage IN ('sewing','finishing') AND r.is_current
    AND r.attested_at <= e.recorded_at AND r.etag IS NOT NULL AND r.sha256 IS NOT NULL
    AND statement_timestamp() < deadline.expires_at;
$$;

-- Preserve qr_customer_get's consent, pairing, and exact customer projection.
-- Resolve storage metadata in the same DB statement/snapshot, and only after
-- a product lookup succeeds (not for a wrong pair or a tailor-only lookup).
CREATE FUNCTION public.qr_customer_lookup_private(p_product_token uuid, p_tailor_token uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH customer AS MATERIALIZED (
    SELECT public.qr_customer_get(p_product_token,p_tailor_token) AS projection
  )
  SELECT jsonb_build_object('projection',projection,'media',CASE WHEN projection->>'kind' = 'product' THEN
    jsonb_build_object('sewing',public.qr_customer_video_private(p_product_token,'sewing'),
                       'finishing',public.qr_customer_video_private(p_product_token,'finishing'))
    ELSE '{}'::jsonb END)
  FROM customer WHERE projection IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.qr_customer_video_private(uuid,text), public.qr_customer_lookup_private(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.qr_customer_video_private(uuid,text), public.qr_customer_lookup_private(uuid,uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
