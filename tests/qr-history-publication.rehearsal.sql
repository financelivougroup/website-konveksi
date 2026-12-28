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
