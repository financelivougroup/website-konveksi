-- QR customer publication gate fix for existing-label batches.
-- Why: 2026-12-08-qr-publication.sql requires BOTH a batch-matching approval
-- AND a qr_operator_enrolled_orders row in qr_customer_publish. For existing
-- labels (2026-12-16-qr-existing-pair-relax.sql) approvals were backfilled for
-- every issued batch with trigger qr_operator_enroll_batch disabled, and
-- enrolled_orders was deliberately left empty (0 rows live, approvals=55,
-- batches_issued=55, epoch=0). Existing is defined in qr_operator_target as
-- issued batch + NOT enrolled, so backfilling enrollment would move those
-- orders out of the existing branch and break reserve/finalize. The least
-- invasive fix is therefore to let a batch-matching approval suffice when no
-- enrollment exists, while keeping owner gate, activation gate, and the strict
-- verified-events CTE unchanged. Enrolled orders keep the original path (the
-- same approval query matches them too; enrollment is no longer additionally
-- required). Signature identical; grants re-applied exactly as live ACL
-- (authenticated EXECUTE; revoked from PUBLIC/anon/service_role).
-- Idempotent: CREATE OR REPLACE + REVOKE/GRANT may run repeatedly.
BEGIN;

CREATE OR REPLACE FUNCTION public.qr_customer_publish(p_product_token uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $function$
DECLARE
  actor uuid := public.qr_customer_require_publisher();
  piece public.qr_product_pieces%ROWTYPE;
  batch public.qr_product_batches%ROWTYPE;
  approval uuid;
  old_revocation timestamptz;
BEGIN
  IF public.qr_operator_activation_ready() IS NOT TRUE THEN
    RAISE EXCEPTION 'QR_PUBLICATION_HELD' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO piece FROM public.qr_product_pieces WHERE token = p_product_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_PUBLICATION_PROOF_REQUIRED'; END IF;
  SELECT revoked_at INTO old_revocation FROM public.qr_customer_publications WHERE product_token = piece.token;
  IF FOUND THEN
    IF old_revocation IS NOT NULL THEN RAISE EXCEPTION 'QR_PUBLICATION_REVOKED'; END IF;
    RETURN true;
  END IF;

  SELECT * INTO batch FROM public.qr_product_batches WHERE order_id = piece.order_id;
  -- Batch-matching approval suffices. Enrolled orders (original design) match
  -- here too; existing-label orders have a backfilled approval but no
  -- enrollment by design (see header). Do NOT re-add an enrollment JOIN here
  -- without also changing the existing-branch definition in qr_operator_target.
  SELECT a.approval_id INTO approval FROM public.qr_operator_batch_approvals a
    WHERE a.order_id = piece.order_id AND a.batch_issued_at = batch.issued_at
    FOR SHARE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_PUBLICATION_PROOF_REQUIRED'; END IF;

  -- Consume only append-only finalized events with the exact private attestation
  -- and enrollment generation, not receipts supplied by the caller or WO totals.
  -- 2184 hours = 91 elapsed days (not a timezone/calendar-dependent interval).
  WITH verified AS (
    SELECT e.stage, e.recorded_at, r.reservation_id, r.tailor_code, r.tailor_token, r.attested_at
    FROM public.qr_piece_stage_events e
    JOIN public.qr_operator_video_reservations r ON r.reservation_id = e.reservation_id
      AND r.product_token = e.product_token AND r.station = e.stage AND r.actor_id = e.recorder_id
      AND r.tailor_id = e.sewing_tailor_id AND r.tailor_code = e.sewing_tailor_code
      AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
    JOIN public.qr_tailor_identities ti ON ti.tailor_code = r.tailor_code AND ti.token = r.tailor_token
    WHERE e.product_token = piece.token AND r.order_id = piece.order_id
      AND r.work_order_id = piece.work_order_id AND r.variation_id = piece.variation_id
      AND r.approval_id = approval AND r.is_current AND r.attested_at <= e.recorded_at
  )
  INSERT INTO public.qr_customer_publications (product_token,product,color,size,
    sewing_reservation_id,finishing_reservation_id,sewing_expires_at,finishing_expires_at,published_at,published_by)
  SELECT piece.token,batch.product,attrs.value->>'color',attrs.value->>'size',
    s.reservation_id,f.reservation_id,s.attested_at + interval '2184 hours',f.attested_at + interval '2184 hours',
    clock_timestamp(),actor
  FROM verified s JOIN verified f ON f.tailor_code = s.tailor_code AND f.tailor_token = s.tailor_token
    AND f.recorded_at >= s.recorded_at
  CROSS JOIN LATERAL jsonb_array_elements(batch.cutting_manifest) attrs(value)
  WHERE s.stage = 'sewing' AND f.stage = 'finishing'
    AND attrs.value->>'variationId' = piece.variation_id::text
    AND attrs.value->>'workOrderId' = piece.work_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_PUBLICATION_PROOF_REQUIRED'; END IF;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.qr_customer_publish(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.qr_customer_publish(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
