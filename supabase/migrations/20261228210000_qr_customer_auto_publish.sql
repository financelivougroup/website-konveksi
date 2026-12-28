-- Keputusan pemilik, 28 Desember 2026 (dua pengecualian yang disengaja):
-- • Scan produk memakai avatar Contact tanpa persetujuan penjahit. Jangan
--   kembalikan consent join di sini; aturan alias/display lain tidak berubah.
-- • Video pcs terbit otomatis setelah Finishing, termasuk pcs lama, tanpa
--   klik “Terbitkan untuk customer”. Khusus Owner tetap berlaku untuk RPC
--   manual dan pencabutan, bukan untuk trigger dan backfill tepercaya.
-- Run as supabase_admin in the migration runner's transaction. Existing-label
-- batches have approval but deliberately no enrollment (2026-12-14 fix).

CREATE OR REPLACE FUNCTION public.qr_customer_publish_piece(p_product_token uuid, p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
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
    clock_timestamp(),p_actor
  FROM verified s JOIN verified f ON f.tailor_code = s.tailor_code AND f.tailor_token = s.tailor_token
    AND f.recorded_at >= s.recorded_at
  CROSS JOIN LATERAL jsonb_array_elements(batch.cutting_manifest) attrs(value)
  WHERE s.stage = 'sewing' AND f.stage = 'finishing'
    AND attrs.value->>'variationId' = piece.variation_id::text
    AND attrs.value->>'workOrderId' = piece.work_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_PUBLICATION_PROOF_REQUIRED'; END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.qr_customer_publish_piece(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the existing manual RPC owner, grants and Owner-only actor check.
CREATE OR REPLACE FUNCTION public.qr_customer_publish(p_product_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  RETURN public.qr_customer_publish_piece(p_product_token, public.qr_customer_require_publisher());
END;
$$;

-- The projection writer inserts the immutable event before finishing_records.
-- A later projection failure rolls back both the event and its publication.
CREATE OR REPLACE FUNCTION public.qr_customer_publish_after_finishing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  BEGIN
    PERFORM public.qr_customer_publish_piece(NEW.product_token, NEW.recorder_id);
  EXCEPTION WHEN OTHERS THEN
    -- Leave the piece pending for Owner retry. Never log tokens, names or SQLERRM.
    RAISE WARNING 'QR_AUTO_PUBLISH_FAILED (%)', SQLSTATE;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.qr_customer_publish_after_finishing()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER qr_customer_publish_after_finishing
  AFTER INSERT ON public.qr_piece_stage_events
  FOR EACH ROW WHEN (NEW.stage = 'finishing')
  EXECUTE FUNCTION public.qr_customer_publish_after_finishing();

-- Patch only the avatar lookup. pg_get_functiondef emits CREATE OR REPLACE,
-- retaining the existing postgres owner, ACL, stability, guards and JSON shape.
DO $scan$
DECLARE
  definition text := pg_get_functiondef('public.qr_public_scan_detail(uuid)'::regprocedure);
  old_avatar constant text := $old$    -- Consented customer display only (same consent join as qr_customer_get);
    -- absence leaves avatarKey null rather than exposing an internal avatar.
    SELECT d.avatar_key INTO v_avatar_key
      FROM public.qr_customer_tailor_displays d
     WHERE d.tailor_token = v_tailor_token
       AND EXISTS (SELECT FROM public.profiles p
                    WHERE p.id = d.consented_by AND p.orang_id = v_tailor_id);$old$;
  new_avatar constant text := $new$    SELECT nullif(btrim(ti.avatar_key), '') INTO v_avatar_key
      FROM public.qr_tailor_identities ti
     WHERE ti.token = v_tailor_token AND ti.tailor_id = v_tailor_id;$new$;
BEGIN
  IF cardinality(string_to_array(definition, old_avatar)) = 2 AND strpos(definition, new_avatar) = 0 THEN
    EXECUTE replace(definition, old_avatar, new_avatar);
  ELSIF cardinality(string_to_array(definition, new_avatar)) <> 2 OR strpos(definition, old_avatar) <> 0 THEN
    RAISE EXCEPTION 'QR_PUBLIC_SCAN_DETAIL_AVATAR_ANCHOR_CHANGED';
  END IF;
END;
$scan$;

-- Replay only missing publications. A revoked row is final, not pending.
DO $backfill$
DECLARE
  finished record;
BEGIN
  FOR finished IN
    SELECT e.product_token, e.recorder_id
      FROM public.qr_piece_stage_events e
     WHERE e.stage = 'finishing' AND NOT EXISTS (
       SELECT FROM public.qr_customer_publications pub WHERE pub.product_token = e.product_token
     )
     ORDER BY e.recorded_at DESC, e.product_token
  LOOP
    BEGIN
      PERFORM public.qr_customer_publish_piece(finished.product_token, finished.recorder_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'QR_PUBLICATION_BACKFILL_FAILED (%)', SQLSTATE;
    END;
  END LOOP;
END;
$backfill$;

NOTIFY pgrst, 'reload schema';
