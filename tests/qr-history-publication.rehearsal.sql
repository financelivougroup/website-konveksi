-- Include after qr-history-video.rehearsal.sql in the isolated finalization transaction.
DO $$ BEGIN
  IF current_database() <> 'qr_operator_fixture' THEN RAISE EXCEPTION 'Disposable fixture only'; END IF;
END $$;
CREATE FUNCTION public.dashboard_access_require(text,boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF $1 <> 'production-monitoring' OR NOT $2 THEN RAISE EXCEPTION 'Wrong scope'; END IF; END $$;
\ir ../supabase/migrations/20261228190000_qr_history_publication.sql
DO $$
DECLARE f uuid; s uuid; t uuid; result jsonb;
BEGIN
  SELECT reservation_id, product_token INTO STRICT f,t FROM public.qr_piece_stage_events WHERE stage='finishing';
  SELECT reservation_id INTO STRICT s FROM public.qr_piece_stage_events WHERE stage='sewing' AND product_token=t;
  IF has_function_privilege('anon','public.qr_history_publication(uuid)','execute') OR
     has_function_privilege('service_role','public.qr_history_publication(uuid)','execute') THEN RAISE EXCEPTION 'Wrong ACL'; END IF;
  PERFORM pg_temp.actor('f0800000-0000-4000-8000-000000000003');
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_history_publication(%L)',f),'42501','QR_PUBLICATION_FORBIDDEN');
  RESET ROLE;
  PERFORM pg_temp.actor('f0800000-0000-4000-8000-000000000001');
  SET LOCAL ROLE authenticated;
  result := public.qr_history_publication(f);
  IF result->>'status' IS DISTINCT FROM 'pending' OR result->>'productToken' IS DISTINCT FROM t::text
    OR result->>'reservationId' IS DISTINCT FROM f::text OR public.qr_history_publication(s) IS NOT NULL
    OR public.qr_history_publication(gen_random_uuid()) IS NOT NULL THEN RAISE EXCEPTION 'Incorrect lookup'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT FROM public.qr_customer_publications) THEN RAISE EXCEPTION 'Unexpected write'; END IF;
  RAISE NOTICE 'HISTORY_PUBLICATION_PASS';
END $$;

-- The legacy fixture finished one piece and revoked its batch approval. Even a
-- completed piece must stay pending until the original approval is present.
SET LOCAL ROLE supabase_admin;
\ir ../supabase/migrations/20261228210000_qr_customer_auto_publish.sql
RESET ROLE;
DO $$
DECLARE
  piece uuid; sticker uuid; rf uuid; receipt jsonb;
  finisher constant uuid := 'f0800000-0000-4000-8000-000000000003';
BEGIN
  IF EXISTS (SELECT FROM public.qr_customer_publications) THEN RAISE EXCEPTION 'Backfill bypassed approval'; END IF;
  INSERT INTO public.qr_operator_batch_approvals(approval_id, order_id, batch_issued_at)
    SELECT r.approval_id, b.order_id, b.issued_at FROM public.qr_operator_video_reservations r
    JOIN public.qr_product_batches b USING (order_id) WHERE r.station = 'finishing';
  SELECT r.product_token, r.tailor_token INTO STRICT piece, sticker
    FROM public.qr_operator_video_reservations r WHERE r.station = 'sewing'
      AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events e WHERE e.product_token = r.product_token AND e.stage = 'finishing');
  -- Synthetic stale Sewing generation: Finishing remains valid, but the proof
  -- pair no longer shares the current approval and must not be published.
  UPDATE public.qr_operator_video_reservations SET approval_id = gen_random_uuid()
   WHERE product_token = piece AND station = 'sewing';
  PERFORM pg_temp.actor(finisher);
  SET LOCAL ROLE authenticated;
  rf := (public.qr_operator_reserve_video('finishing',piece,sticker,2000000153,'video/mp4',3)->>'reservationId')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(finisher,rf,'qr-evidence-video/v1/'||rf||'.mp4','video/mp4',3,'fx',repeat('c',64));
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  receipt := public.qr_operator_finalize(rf);
  IF receipt IS DISTINCT FROM public.qr_operator_finalize(rf) THEN RAISE EXCEPTION 'Retry changed receipt'; END IF;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_customer_publish(%L)',piece),'42501','QR_PUBLICATION_FORBIDDEN');
  PERFORM pg_temp.actor('f0800000-0000-4000-8000-000000000001');
  IF public.qr_history_publication(rf)->>'status' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Not pending'; END IF;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_customer_publish(%L)',piece),'P0001','QR_PUBLICATION_PROOF_REQUIRED');
  RESET ROLE;
  IF EXISTS (SELECT FROM public.qr_customer_publications)
    OR (SELECT count(*) FROM public.qr_piece_stage_events WHERE reservation_id=rf AND recorder_id=finisher) <> 1
    OR (SELECT count(*) FROM public.finishing_records WHERE id='QR-'||rf AND qty_finishing=1) <> 1
  THEN RAISE EXCEPTION 'Failed publication lost or duplicated the Finishing projection'; END IF;
  RAISE NOTICE 'QR_PENDING_PASS missing approval; failed publication left one event, one projection, pending status';
END $$;

\ir qr-publication-alert.rehearsal.sql

-- Mixed backfill: the older finished piece qualifies; the stale pair does not.
SET LOCAL ROLE supabase_admin;
\ir ../supabase/migrations/20261228210000_qr_customer_auto_publish.sql
RESET ROLE;
DO $$
DECLARE
  old_piece uuid; old_finish uuid; pending uuid; rf uuid;
  owner_id constant uuid := 'f0800000-0000-4000-8000-000000000001';
BEGIN
  SELECT token INTO STRICT old_piece FROM public.qr_product_pieces WHERE serial_no = 1;
  SELECT token INTO STRICT pending FROM public.qr_product_pieces WHERE serial_no = 2;
  SELECT reservation_id INTO STRICT old_finish FROM public.qr_piece_stage_events WHERE product_token=old_piece AND stage='finishing';
  SELECT reservation_id INTO STRICT rf FROM public.qr_piece_stage_events WHERE product_token=pending AND stage='finishing';
  IF (SELECT count(*) FROM public.qr_customer_publications) <> 1 OR NOT EXISTS (
    SELECT FROM public.qr_customer_publications p JOIN public.qr_piece_stage_events e ON e.reservation_id=p.finishing_reservation_id
     WHERE p.product_token=old_piece AND e.reservation_id=old_finish AND p.published_by=e.recorder_id AND p.revoked_at IS NULL)
  THEN RAISE EXCEPTION 'Expected only the eligible historical piece with its actual recorder'; END IF;
  -- Restore the fixture's original proof pair, then use the existing recovery RPC.
  UPDATE public.qr_operator_video_reservations s SET approval_id = f.approval_id
    FROM public.qr_operator_video_reservations f WHERE f.reservation_id = rf AND s.product_token=pending AND s.station='sewing';
  PERFORM pg_temp.actor(owner_id);
  SET LOCAL ROLE authenticated;
  IF public.qr_history_publication(old_finish)->>'status' IS DISTINCT FROM 'published'
    OR public.qr_history_publication(rf)->>'status' IS DISTINCT FROM 'pending'
  THEN RAISE EXCEPTION 'Wrong mixed backfill states'; END IF;
  PERFORM public.qr_customer_publish(pending);
  PERFORM public.qr_customer_revoke(old_piece);
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_customer_publish(%L)',old_piece),'P0001','QR_PUBLICATION_REVOKED');
  IF public.qr_history_publication(rf)->>'status' IS DISTINCT FROM 'published'
    OR public.qr_history_publication(old_finish)->>'status' IS DISTINCT FROM 'revoked'
  THEN RAISE EXCEPTION 'Recovery/revoke not reflected in history'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT FROM public.qr_customer_publications WHERE product_token=pending AND published_by=owner_id)
    THEN RAISE EXCEPTION 'Manual publication did not record Owner'; END IF;
  RAISE NOTICE 'QR_BACKFILL_PASS eligible only, recorder retained, Owner recovery and revocation';
END $$;
CREATE TEMP TABLE before_replay AS TABLE public.qr_customer_publications;
SET LOCAL ROLE supabase_admin;
\ir ../supabase/migrations/20261228210000_qr_customer_auto_publish.sql
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.qr_customer_publications) <> 2
    OR EXISTS (TABLE before_replay EXCEPT TABLE public.qr_customer_publications)
    OR (SELECT count(*) FROM pg_trigger WHERE tgrelid='public.qr_piece_stage_events'::regclass
      AND tgfoid='public.qr_customer_publish_after_finishing()'::regprocedure AND tgenabled='O') <> 1
  THEN RAISE EXCEPTION 'Replay changed published or revoked rows, or trigger count'; END IF;
  RAISE NOTICE 'QR_REPLAY_PASS published and revoked rows unchanged, trigger installed once';
END $$;
