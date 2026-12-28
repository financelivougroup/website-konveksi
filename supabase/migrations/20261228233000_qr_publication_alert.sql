-- Owner recovery for Finishing events left pending by auto-publication.
-- Run as supabase_admin in the migration runner's transaction.
CREATE OR REPLACE FUNCTION public.qr_customer_unpublished()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.qr_customer_require_publisher();
  PERFORM public.dashboard_access_require('production-monitoring', true);

  -- Do not require activation or verified proof to *see* a failed publication.
  -- Revocations are permanent: any publication row excludes this piece.
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'recordId', e.finalize_receipt->>'projectionId', 'orderCode', o.product_note, 'product', b.product,
      'color', v.color, 'size', v.size, 'serial', p.serial_no, 'finishedAt', e.recorded_at
    ) ORDER BY e.recorded_at DESC, e.finalize_receipt->>'projectionId'), '[]'::jsonb)
    FROM public.qr_piece_stage_events e
    JOIN public.qr_product_pieces p ON p.token = e.product_token
    JOIN public.qr_product_batches b ON b.order_id = p.order_id
    JOIN public.production_orders o ON o.id = p.order_id
    LEFT JOIN public.production_order_variations v ON v.id = p.variation_id AND v.production_order_id = p.order_id
    WHERE e.stage = 'finishing' AND e.recorded_at > statement_timestamp() - interval '2184 hours'
      AND NOT EXISTS (SELECT FROM public.qr_customer_publications c WHERE c.product_token = e.product_token)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.qr_customer_unpublished() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.qr_customer_unpublished() TO authenticated;

CREATE OR REPLACE FUNCTION public.qr_customer_publish_unpublished()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := public.qr_customer_require_publisher();
  piece record;
  published integer := 0;
  failed jsonb[] := '{}';
BEGIN
  PERFORM public.dashboard_access_require('production-monitoring', true);

  -- Reuse the exact queue and resolve tokens on the server only. The existing
  -- publisher locks the piece, rechecks proof and never reopens revocations.
  FOR piece IN
    SELECT q.item->>'recordId' AS record_id, e.product_token
    FROM jsonb_array_elements(public.qr_customer_unpublished()) WITH ORDINALITY AS q(item, position)
    JOIN public.qr_piece_stage_events e ON e.stage = 'finishing'
      AND e.finalize_receipt->>'projectionId' = q.item->>'recordId'
    ORDER BY q.position
  LOOP
    BEGIN
      PERFORM public.qr_customer_publish_piece(piece.product_token, actor);
      published := published + 1;
    EXCEPTION WHEN OTHERS THEN
      failed := array_append(failed, jsonb_build_object(
        'recordId', piece.record_id,
        'reason', CASE SQLERRM
          WHEN 'QR_PUBLICATION_HELD' THEN 'QR_PUBLICATION_HELD'
          WHEN 'QR_PUBLICATION_PROOF_REQUIRED' THEN 'QR_PUBLICATION_PROOF_REQUIRED'
          WHEN 'QR_PUBLICATION_REVOKED' THEN 'QR_PUBLICATION_REVOKED'
          ELSE 'ERROR'
        END));
    END;
  END LOOP;
  RETURN jsonb_build_object('published', published, 'failed', failed);
END;
$$;
REVOKE ALL ON FUNCTION public.qr_customer_publish_unpublished() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.qr_customer_publish_unpublished() TO authenticated;
NOTIFY pgrst, 'reload schema';
