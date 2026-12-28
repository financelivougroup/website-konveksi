-- Resolve one finalized Finishing report, never a WO-wide token list.
-- Publication and all proof/approval checks remain in qr_customer_publish.
CREATE OR REPLACE FUNCTION public.qr_history_publication(p_reservation_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.qr_customer_require_publisher();
  PERFORM public.dashboard_access_require('production-monitoring', true);
  IF public.qr_operator_activation_ready() IS NOT TRUE THEN RETURN NULL; END IF;
  RETURN (
    SELECT jsonb_build_object('reservationId', e.reservation_id, 'serial', p.serial_no,
      'status', state.status, 'productToken', CASE WHEN state.status = 'pending' THEN p.token END)
    FROM public.qr_piece_stage_events e
    JOIN public.qr_product_pieces p ON p.token = e.product_token
    JOIN public.finishing_records f ON f.id = e.finalize_receipt->>'projectionId'
      AND f.work_order_id = p.work_order_id AND f.source = 'qr' AND f.qty_finishing = 1
      AND f.input_by = e.recorder_id::text AND f.synced_at = e.recorded_at
    JOIN public.qr_piece_stage_events s ON s.product_token = p.token AND s.stage = 'sewing'
    JOIN public.qr_operator_video_reservations sr ON sr.reservation_id = s.reservation_id
      AND sr.product_token = p.token AND sr.station = s.stage AND sr.is_current AND sr.attested_at <= s.recorded_at
    JOIN public.qr_operator_video_reservations fr ON fr.reservation_id = e.reservation_id
      AND fr.product_token = p.token AND fr.station = e.stage AND fr.is_current AND fr.attested_at <= e.recorded_at
    LEFT JOIN public.qr_customer_publications c ON c.product_token = p.token
    CROSS JOIN LATERAL (SELECT CASE
      WHEN c.revoked_at IS NOT NULL THEN 'revoked'
      WHEN least(sr.attested_at + interval '2184 hours', fr.attested_at + interval '2184 hours',
                 c.sewing_expires_at, c.finishing_expires_at) <= statement_timestamp() THEN 'expired'
      WHEN c.product_token IS NOT NULL THEN 'published'
      ELSE 'pending' END AS status) state
    WHERE e.reservation_id = p_reservation_id AND e.stage = 'finishing'
      AND e.finalize_receipt->>'projectionId' = 'QR-' || e.reservation_id::text
  );
END;
$$;
REVOKE ALL ON FUNCTION public.qr_history_publication(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.qr_history_publication(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
