-- Included by qr-operator-finalization.rehearsal.sql -v history=true inside
-- its rollback after real synthetic pair/reserve/attest/finalize for both stages.
DO $$ BEGIN
  IF current_database() <> 'qr_operator_fixture' THEN RAISE EXCEPTION 'Disposable fixture only'; END IF;
END $$;
CREATE FUNCTION public.dashboard_access_me() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id',id,'role',role,'rules',jsonb_build_object('production-monitoring',
    CASE username WHEN 'qr_fx_other' THEN 'none' WHEN 'qr_fx_finishing' THEN 'view' END))
  FROM public.profiles WHERE id=auth.uid();
$$;
\ir ../supabase/migrations/20261226220000_qr_history_video.sql
\ir ../supabase/migrations/20261226220000_qr_history_video.sql
DO $$
DECLARE
  owner_id uuid := 'f0800000-0000-4000-8000-000000000001';
  viewer uuid := 'f0800000-0000-4000-8000-000000000003';
  denied uuid := 'f0800000-0000-4000-8000-000000000004';
  item record;
  n integer := 0;
BEGIN
  IF has_function_privilege('anon','public.qr_history_video_private(uuid,uuid)','execute') OR
     has_function_privilege('authenticated','public.qr_history_video_private(uuid,uuid)','execute') THEN
    RAISE EXCEPTION 'API exposed'; END IF;
  IF EXISTS (SELECT FROM public.qr_piece_stage_events e
    WHERE public.qr_history_video_private(owner_id,e.reservation_id) IS NOT NULL) THEN
    RAISE EXCEPTION 'Activation hold bypassed'; END IF;
  EXECUTE 'CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
           LANGUAGE sql STABLE SET search_path = pg_catalog AS ''SELECT true''';
  PERFORM pg_temp.actor(denied);
  FOR item IN SELECT * FROM public.qr_piece_stage_events LOOP
    SET LOCAL ROLE service_role;
    IF public.qr_history_video_private(owner_id,item.reservation_id)->>'reservationId' IS DISTINCT FROM item.reservation_id::text OR
       public.qr_history_video_private(viewer,item.reservation_id)->>'state' IS DISTINCT FROM 'attested' OR
       public.qr_history_video_private(denied,item.reservation_id) IS NOT NULL OR
       public.qr_history_video_private(gen_random_uuid(),item.reservation_id) IS NOT NULL OR
       public.qr_history_video_private(owner_id,gen_random_uuid()) IS NOT NULL OR auth.uid() IS DISTINCT FROM denied THEN
      RAISE EXCEPTION 'Playback authorization failed: %',item.stage; END IF;
    RESET ROLE;
    n := n + 1;
  END LOOP;
  IF n <> 3 THEN RAISE EXCEPTION 'Missing finalized evidence'; END IF;
  RAISE NOTICE 'QR_HISTORY_PASS service-only; owner, view, denied, unknown, restored identity; 3 projections';
END $$;
