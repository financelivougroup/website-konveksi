-- Fifth command in qr-operator-finalization.rehearsal.sql, inside its rollback.
-- Reuse the synthetic staff, prices and Cutting, before any events were written.
DO $$ BEGIN
  IF current_database() <> 'qr_operator_fixture' THEN RAISE EXCEPTION 'Disposable fixture only'; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.actor('f0800000-0000-4000-8000-000000000001');
  PERFORM public.qr_tailor_label(2000000151,'jingga',true);
  PERFORM public.qr_tailor_label(2000000152,'biru',true);
  PERFORM public.qr_product_labels_issue('qr_finalize_fixture');
END $$;
RESET ROLE;

-- Bring the Dec 8 fixture up to the actual two-stage target, writer and
-- quantity guard. The historical files own transactions: execute just their
-- bodies in this rollback. The existing-label backfill must NOT enroll the PO.
CREATE TABLE public.kancing_records(id text PRIMARY KEY, work_order_id text, work_code text,
  pic_kancing text, qty_kancing integer, tgl_laporan date, input_by text, input_at timestamptz);
\set fixture_root `pwd`
SELECT set_config('fixture.migrations', :'fixture_root'||'/supabase/migrations/', true);
DO $history$
DECLARE name text; contents text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    '2026-12-09-qr-operator-kancing.sql', '2026-12-16-qr-existing-pair-relax.sql',
    '2026-12-16-qr-operator-display-fields.sql', '2026-12-16-qr-operator-live-activation.sql',
    '2026-12-16-qr-operator-auto-grant.sql', '202612200001_production_quantity_guard.sql'
  ] LOOP
    contents := pg_read_file(current_setting('fixture.migrations')||name);
    IF cardinality(string_to_array(contents,E'\nBEGIN;\n')) <> 2 OR
       cardinality(string_to_array(contents,E'\nCOMMIT;')) <> 2 THEN
      RAISE EXCEPTION 'Unexpected historical transaction: %', name;
    END IF;
    EXECUTE split_part(split_part(contents,E'\nBEGIN;\n',2),E'\nCOMMIT;',1);
  END LOOP;
END $history$;

-- Minimal tables for this exact order's approval and current monthly plan.
ALTER TABLE public.production_orders ADD COLUMN product_id text;
CREATE TABLE public.planning_produksi(id int, status text, nama_penjahit text, product_note text,
  product text, bulan_target text, qty int, client_production_code text);
CREATE TABLE public.sampling_attempts(id uuid, request_id uuid, design_version int, media_refs jsonb, decision jsonb);
CREATE TABLE public.master_products(product text, brand text, sampling_attempt_id uuid, client_id bigint);
CREATE TABLE public.register_client(id bigint PRIMARY KEY, nama_client text);
CREATE TABLE public.sampling_requests(id uuid, client_id bigint, sample_code text);
\ir ../supabase/migrations/20261223105310_tailor_design_qualification.sql
-- Load just the link table, canonical sample code and catalog from larger
-- unrelated releases, then the same qualification rules as current Sewing.
DO $$
DECLARE dir text := current_setting('fixture.migrations');
BEGIN
  EXECUTE split_part(pg_read_file(dir||'20261224124500_design_product_links.sql'),
                     'create or replace function public.design_production_products()',1);
  EXECUTE substring(pg_read_file(dir||'20261226033000_shared_samples_livou_cassca.sql')
                    FROM 'create or replace view public\.tailor_design_catalog .*?from source s;');
END $$;
\ir ../supabase/migrations/20261226081932_tailor_design_order_keys.sql
\ir ../supabase/migrations/20261226102500_tailor_product_qualification.sql
\ir ../supabase/migrations/20261226163000_qr_batch_approval_required.sql
\ir ../supabase/migrations/20261226230000_qr_sewing_finishing.sql
INSERT INTO public.tailor_design_tests(id,tailor_id,tailor,design_key,product,brand,version,test_date,qty,
  note,submitted_by,status,photos)
SELECT gen_random_uuid(),2000000151,'Synthetic tailor',design_key,product,'Fixture',version,current_date,1,
  '',auth.uid(),'approved',ARRAY['fixture-a','fixture-b'] FROM public.tailor_design_catalog WHERE oid='qr_finalize_fixture';
INSERT INTO public.planning_produksi(id,status,nama_penjahit,product_note,product,bulan_target,qty)
SELECT 1,'approved','Synthetic tailor',product_note,product,to_char(clock_timestamp() AT TIME ZONE 'Asia/Jakarta','YYYY-MM'),2
  FROM public.production_orders WHERE id='qr_finalize_fixture';

-- Load the actual access guard, not the unrelated module RPCs in its migration.
DO $$
DECLARE f regprocedure;
BEGIN
  EXECUTE split_part(pg_read_file(current_setting('fixture.migrations')||'202612190001_dashboard_access.sql'),
                     'create or replace function public.dashboard_access_admin()',1);
  -- Mirror that migration's guard injection on the two old video entry points.
  FOREACH f IN ARRAY ARRAY['public.qr_operator_pair(text,uuid,uuid,integer)'::regprocedure,
    'public.qr_operator_reserve_video(text,uuid,uuid,integer,text,integer)'::regprocedure]
  LOOP
    EXECUTE replace(pg_get_functiondef(f),E'\nBEGIN\n',E'\nBEGIN\n  perform public.dashboard_access_require(''qr-operator'',''t'');\n');
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.dashboard_access_require(text,boolean) FROM PUBLIC,anon,authenticated,service_role;
-- Recreate the mixed migration owners and default EXECUTE grants before taking the snapshot.
ALTER TABLE public.qr_operator_enrolled_orders OWNER TO supabase_admin;
ALTER FUNCTION public.qr_operator_finalize(uuid) OWNER TO supabase_admin;
ALTER FUNCTION public.qr_customer_get(uuid,uuid) OWNER TO supabase_admin;
ALTER FUNCTION public.qr_customer_video_private(uuid,text) OWNER TO supabase_admin;
ALTER FUNCTION public.qr_customer_lookup_private(uuid,uuid) OWNER TO supabase_admin;
ALTER FUNCTION public.qr_operator_activation_ready() OWNER TO supabase_admin;
ALTER FUNCTION public.tailor_design_permitted(integer,text) OWNER TO supabase_admin;
GRANT EXECUTE ON FUNCTION public.qr_operator_finalize(uuid),public.qr_customer_get(uuid,uuid),
  public.qr_customer_video_private(uuid,text),public.qr_customer_lookup_private(uuid,uuid),
  public.qr_operator_activation_ready(),public.tailor_design_permitted(integer,text) TO postgres;
GRANT EXECUTE ON FUNCTION public.qr_operator_write_projection(public.qr_operator_video_reservations,text,text,timestamptz,jsonb) TO supabase_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO postgres;
SET LOCAL ROLE supabase_admin;
\ir ../supabase/migrations/20261226231000_qr_operator_product_check.sql
\ir ../supabase/migrations/20261228210000_qr_customer_auto_publish.sql
\ir ../supabase/migrations/20261228233000_qr_publication_alert.sql
RESET ROLE;

CREATE TEMP VIEW finish_api AS
  SELECT oid,proowner,proacl,proconfig,prosecdef,provolatile FROM pg_proc
   WHERE pronamespace='public'::regnamespace AND proname IN ('qr_customer_publish_piece','qr_customer_get',
     'qr_operator_write_projection','qr_operator_target','qr_operator_finalize');
CREATE TEMP TABLE api_before AS TABLE finish_api;
DO $$ BEGIN
  IF (SELECT count(*) FROM api_before) <> 5 OR EXISTS (
    SELECT FROM api_before a JOIN pg_proc p USING (oid) WHERE md5(p.prosrc) <> CASE p.proname
      WHEN 'qr_customer_get' THEN '7866068d307f98efeae3593890fb5511'
      WHEN 'qr_operator_write_projection' THEN 'e5bf89b3a1eaa0d4077574b0f483e1af'
      WHEN 'qr_customer_publish_piece' THEN 'f3cd9dd271b2989048eb6822c5118e8b'
      WHEN 'qr_operator_finalize' THEN 'e11621801d3ceecc67b5f2ab1fb350ff'
      WHEN 'qr_operator_target' THEN 'd34cfe0a0b93064f6e319dcda8ce6017' END)
  THEN RAISE EXCEPTION 'Unexpected QR baseline'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS five pre-migration function bodies match production';
END $$;

SET LOCAL ROLE supabase_admin;
\ir ../supabase/migrations/20261228234500_qr_finishing_without_video.sql
\ir ../supabase/migrations/20261228234500_qr_finishing_without_video.sql
RESET ROLE;
DO $$ BEGIN
  IF to_regprocedure('public.qr_operator_finish(uuid,uuid,integer)') IS NULL THEN
    RAISE EXCEPTION 'Missing no-video Finishing RPC';
  END IF;
  IF EXISTS (TABLE api_before EXCEPT TABLE finish_api) OR NOT EXISTS (
    SELECT FROM pg_proc p WHERE p.oid='public.qr_operator_finish(uuid,uuid,integer)'::regprocedure
    AND p.proowner=(SELECT proowner FROM pg_proc WHERE oid='public.qr_operator_finalize(uuid)'::regprocedure)
    AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog'] AND p.prorettype='jsonb'::regtype
    AND p.proargnames=ARRAY['p_product_token','p_tailor_token','p_finishing_pic_id']
    AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND has_function_privilege('authenticated',p.oid,'execute')
    AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) WHERE grantee NOT IN (p.proowner,'authenticated'::regrole)))
  THEN RAISE EXCEPTION 'RPC security or signature changed'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS migration twice, owners/ACLs/search paths unchanged, authenticated only';
END $$;

-- A second installation may only recognize the exact edits it made. Even
-- unrelated changes outside the anchor must be reported, not overwritten.
DO $$
DECLARE
  fn regprocedure;
  migration text := pg_read_file(current_setting('fixture.migrations')||'20261228234500_qr_finishing_without_video.sql');
  changed text;
BEGIN
  SET LOCAL ROLE supabase_admin;
  FOR fn IN SELECT oid FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN
    ('qr_operator_write_projection','qr_customer_get','qr_customer_publish_piece','qr_operator_finish')
  LOOP
    BEGIN
      SELECT prosrc || E'\n-- fixture change' INTO STRICT changed FROM pg_proc WHERE oid=fn;
      EXECUTE replace(pg_get_functiondef(fn),(SELECT prosrc FROM pg_proc WHERE oid=fn),changed);
      PERFORM pg_temp.expect_denial(migration,'P0001','Unexpected QR definition: ' || fn::text);
      IF (SELECT prosrc FROM pg_proc WHERE oid=fn) IS DISTINCT FROM changed THEN RAISE EXCEPTION 'Overwrote %',fn; END IF;
      RAISE EXCEPTION 'restore function' USING ERRCODE='ZX003';
    EXCEPTION WHEN SQLSTATE 'ZX003' THEN NULL;
    END;
  END LOOP;
  RESET ROLE;
  RAISE NOTICE 'QR_FINISH_PASS installation rejects definition drift outside the patch anchors';
END $$;

-- A conflicting CHECK must also abort a replay rather than being replaced.
SAVEPOINT bad_check;
ALTER TABLE public.qr_piece_stage_events DROP CONSTRAINT qr_event_reservation_required,
  ADD CONSTRAINT qr_event_reservation_required CHECK (true);
DO $$ BEGIN
  SET LOCAL ROLE supabase_admin;
  PERFORM pg_temp.expect_denial(pg_read_file(current_setting('fixture.migrations')||'20261228234500_qr_finishing_without_video.sql'),
    'P0001','Unexpected QR constraint: qr_event_reservation_required');
  RESET ROLE;
END $$;
ROLLBACK TO bad_check;

-- A matching body alone must not silently repair a changed security mode.
SAVEPOINT bad_definer;
ALTER FUNCTION public.qr_operator_finish(uuid,uuid,integer) SECURITY INVOKER;
DO $$ BEGIN
  SET LOCAL ROLE supabase_admin;
  PERFORM pg_temp.expect_denial(pg_read_file(current_setting('fixture.migrations')||'20261228234500_qr_finishing_without_video.sql'),
    'P0001','Unexpected QR definition: ' || 'public.qr_operator_finish(uuid,uuid,integer)'::regprocedure);
  RESET ROLE;
END $$;
ROLLBACK TO bad_definer;

-- The old browser still reserves, attests and finalizes a clip for either stage.
CREATE FUNCTION pg_temp.video(station text, piece uuid, sticker uuid, pic integer, actor uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE id uuid; receipt jsonb;
BEGIN
  PERFORM pg_temp.actor(actor);
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_operator_pair(station,piece,sticker,pic);
  id := (public.qr_operator_reserve_video(station,piece,sticker,pic,'video/mp4',3)->>'reservationId')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(actor,id,'qr-evidence-video/v1/'||id||'.mp4','video/mp4',3,'fx',repeat('c',64));
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  receipt := public.qr_operator_finalize(id);
  IF receipt->>'projectionId' IS DISTINCT FROM 'QR-'||id OR receipt IS DISTINCT FROM public.qr_operator_finalize(id)
  THEN RAISE EXCEPTION 'Legacy projection or replay changed'; END IF;
  RESET ROLE;
  RETURN receipt;
END $$;

INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi) VALUES
  (2000000154,'Second finish PIC','Aktif','Finishing'),(2000000155,'Inactive PIC','Nonaktif','Finishing');
DELETE FROM public.qr_operator_station_grants WHERE actor_id='f0800000-0000-4000-8000-000000000004';
CREATE TEMP VIEW scans AS
  SELECT (SELECT token FROM public.qr_product_pieces WHERE serial_no=1) AS first_piece,
         (SELECT token FROM public.qr_product_pieces WHERE serial_no=2) AS second_piece,
         (SELECT token FROM public.qr_tailor_identities WHERE tailor_id=2000000151) AS sticker,
         (SELECT token FROM public.qr_tailor_identities WHERE tailor_id=2000000152) AS other_sticker,
         'f0800000-0000-4000-8000-000000000001'::uuid AS owner_id,
         'f0800000-0000-4000-8000-000000000002'::uuid AS sewing_actor,
         'f0800000-0000-4000-8000-000000000003'::uuid AS finish_actor,
         'f0800000-0000-4000-8000-000000000004'::uuid AS no_grant;
DO $$
DECLARE x scans; stmt text; sew jsonb;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  IF x.first_piece IS NULL OR x.second_piece IS NULL OR x.sticker IS NULL OR x.other_sticker IS NULL
    OR EXISTS (SELECT FROM public.qr_operator_enrolled_orders) THEN RAISE EXCEPTION 'Wrong existing-label setup'; END IF;
  stmt := format('SELECT public.qr_operator_finish(%L,%L,2000000153)',x.first_piece,x.sticker);
  PERFORM pg_temp.actor(x.finish_actor);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(stmt,'42501','QR_PAIR_DENIED'); -- no Sewing
  RESET ROLE;
  -- A valid Sewing event must fail this CHECK, not the writer trigger or a duplicate key.
  SET LOCAL ROLE qr_operator_projection_writer;
  BEGIN
    INSERT INTO public.qr_piece_stage_events(product_token,stage,recorder_id,tailor_code,recorded_at,
        reservation_id,sewing_tailor_id,sewing_tailor_code,finalize_receipt)
      VALUES (x.first_piece,'sewing',x.sewing_actor,'PNJ-2000000151',clock_timestamp(),
        NULL,2000000151,'PNJ-2000000151','{}');
    RAISE EXCEPTION 'Sewing without reservation accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%qr_event_reservation_required%' THEN RAISE; END IF;
  END;
  RESET ROLE;
  sew := pg_temp.video('sewing',x.first_piece,x.sticker,NULL,x.sewing_actor);
  IF NOT EXISTS (SELECT FROM public.sewing_records WHERE id=sew->>'projectionId' AND qty_selesai=1)
    OR EXISTS (SELECT FROM public.qr_customer_publications) THEN RAISE EXCEPTION 'Sewing write or privacy'; END IF;
  PERFORM pg_temp.actor(x.finish_actor);
  SET LOCAL ROLE anon;
  PERFORM pg_temp.expect_denial(stmt,'42501');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.expect_denial(stmt,'42501');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finish(%L,%L,2000000153)',x.first_piece,x.other_sticker),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finish(%L,%L,2000000151)',x.first_piece,x.sticker),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finish(%L,%L,2000000155)',x.first_piece,x.sticker),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.actor(x.no_grant);
  PERFORM pg_temp.expect_denial(stmt,'42501','QR_PAIR_DENIED');
  RESET ROLE;
  PERFORM pg_temp.actor(x.finish_actor);
  UPDATE public.dashboard_access_roles SET rules='{"qr-operator":"view"}' WHERE base='staff';
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(stmt,'42501','DASHBOARD_ACCESS_DENIED');
  RESET ROLE;
  UPDATE public.dashboard_access_roles SET rules='{}' WHERE base='staff';
  UPDATE public.app_settings SET value='false' WHERE key='qr_operator_activation_ready';
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(stmt,'42501','QR_PAIR_DENIED');
  RESET ROLE;
  UPDATE public.app_settings SET value='true' WHERE key='qr_operator_activation_ready';
  BEGIN
    DELETE FROM public.qr_operator_batch_approvals WHERE order_id='qr_finalize_fixture';
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.expect_denial(stmt,'42501','QR_BATCH_APPROVAL_REQUIRED');
    RAISE EXCEPTION 'restore approval' USING ERRCODE='ZX001';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
  END;
  IF EXISTS (SELECT FROM public.finishing_records) OR EXISTS (SELECT FROM public.qr_customer_publications)
     OR (SELECT count(*) FROM public.qr_operator_video_reservations) <> 1
     OR (SELECT count(*) FROM public.qr_piece_stage_events) <> 1 THEN RAISE EXCEPTION 'Denial wrote rows'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS missing Sewing, wrong tailor, same/inactive PIC, grant, module, activation, anon/service and missing approval denied; no writes';
END $$;

-- The event trigger fires before the legacy projection. Both must roll back.
ALTER TABLE public.finishing_records ADD CONSTRAINT reject_projection CHECK (id NOT LIKE 'QR-%');
DO $$
DECLARE x scans;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finish(%L,%L,2000000153)',x.first_piece,x.sticker),'23514');
  RESET ROLE;
  IF EXISTS (SELECT FROM public.finishing_records) OR EXISTS (SELECT FROM public.qr_customer_publications)
     OR EXISTS (SELECT FROM public.qr_piece_stage_events WHERE stage='finishing')
  THEN RAISE EXCEPTION 'Failed projection left a write'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS failed projection rolls back event and publication';
END $$;
ALTER TABLE public.finishing_records DROP CONSTRAINT reject_projection;

DO $$
DECLARE x scans; result jsonb; dup jsonb; event public.qr_piece_stage_events; pub public.qr_customer_publications;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  PERFORM pg_temp.actor(x.finish_actor);
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_operator_pair('finishing',x.first_piece,x.sticker,2000000153);
  result := public.qr_operator_finish(x.first_piece,x.sticker,2000000153);
  dup := public.qr_operator_product_check('finishing',x.first_piece);
  IF result IS DISTINCT FROM public.qr_operator_finish(x.first_piece,x.sticker,2000000153)
  THEN RAISE EXCEPTION 'Changed receipt on exact replay'; END IF;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finish(%L,%L,2000000154)',x.first_piece,x.sticker),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finish(%L,%L,2000000153)',x.first_piece,x.other_sticker),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.actor(x.sewing_actor); -- also granted Finishing, but not this recorder
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finish(%L,%L,2000000153)',x.first_piece,x.sticker),'42501','QR_PAIR_DENIED');
  RESET ROLE;
  SELECT * INTO STRICT event FROM public.qr_piece_stage_events WHERE stage='finishing';
  IF event.product_token <> x.first_piece OR event.reservation_id IS NOT NULL OR event.recorder_id <> x.finish_actor
     OR event.finishing_pic_id IS DISTINCT FROM 2000000153 OR event.sewing_tailor_id <> 2000000151
     OR event.sewing_tailor_code <> 'PNJ-2000000151' OR event.finalize_receipt IS DISTINCT FROM result
     OR result->>'projectionId' IS NULL OR result->>'projectionId' !~ '^QR-FINISHING-[a-f0-9-]{36}$'
     OR NOT pg_input_is_valid(substr(result->>'projectionId',14),'uuid')
     OR result IS DISTINCT FROM jsonb_build_object('orderId','qr_finalize_fixture','workOrderId','qr_finalize_work',
       'variationId','f0800000-0000-4000-9000-000000000001','serial','PO/FIXTURE/2612/P02/B01/G0002-001',
       'stage','finishing','tailorCode','PNJ-2000000151','tailorId',2000000151,'finishingPicId',2000000153,
       'actorId',x.finish_actor,'recordedAt',event.recorded_at,'projectionId',result->>'projectionId','quantity',1)
     OR dup IS DISTINCT FROM jsonb_build_object('status','already_recorded','picName','Synthetic finish PIC','recordedAt',event.recorded_at)
  THEN RAISE EXCEPTION 'Incorrect receipt, provenance or product precheck'; END IF;
  IF (SELECT count(*) FROM public.qr_operator_video_reservations) <> 1 OR (SELECT count(*) FROM public.finishing_records) <> 1
    OR NOT EXISTS (SELECT FROM public.finishing_records WHERE id=result->>'projectionId' AND work_order_id='qr_finalize_work'
      AND qty_finishing=1 AND source='qr' AND input_by=x.finish_actor::text AND pic_finishing='Synthetic finish PIC'
      AND synced_at=event.recorded_at AND image_name IS NULL) THEN RAISE EXCEPTION 'Projection duplicated or incorrect'; END IF;
  SELECT * INTO STRICT pub FROM public.qr_customer_publications;
  IF pub.product_token <> x.first_piece OR pub.published_by <> x.finish_actor OR pub.finishing_reservation_id IS NOT NULL
    OR pub.finishing_expires_at IS NOT NULL OR NOT EXISTS (SELECT FROM public.qr_operator_video_reservations r
      WHERE r.reservation_id=pub.sewing_reservation_id AND r.station='sewing' AND r.attested_at + interval '2184 hours'=pub.sewing_expires_at)
  THEN RAISE EXCEPTION 'Incorrect automatic publication'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS Sewing video then one no-video event, qty 1 projection, auto-publication, exact retry, mismatches denied and PIC precheck';
END $$;

DO $$
DECLARE x scans; lookup jsonb; detail jsonb; pub public.qr_customer_publications;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  SELECT * INTO STRICT pub FROM public.qr_customer_publications;
  SET LOCAL ROLE anon;
  detail := public.qr_public_scan_detail(x.first_piece);
  RESET ROLE;
  IF detail->>'productName' IS DISTINCT FROM 'Synthetic order' OR detail#>>'{videos,sewing,state}' IS DISTINCT FROM 'available'
    OR detail#>>'{videos,finishing,state}' IS DISTINCT FROM 'unavailable'
    OR detail#>'{videos,finishing,expiresAt}' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'Public detail changed'; END IF;
  SET LOCAL ROLE service_role;
  lookup := public.qr_customer_lookup_private(x.first_piece,NULL);
  IF lookup IS DISTINCT FROM public.qr_customer_lookup_private(x.first_piece,x.sticker)
    OR public.qr_customer_lookup_private(x.first_piece,x.other_sticker) IS NOT NULL
    OR lookup#>'{projection,proofs}' IS DISTINCT FROM jsonb_build_array(
      jsonb_build_object('stage','sewing','state','published','expiresAt',pub.sewing_expires_at,'playback','unavailable'),
      jsonb_build_object('stage','finishing','state','published','expiresAt',pub.sewing_expires_at,'playback','unavailable'))
    OR lookup#>>'{media,sewing,reservationId}' IS DISTINCT FROM pub.sewing_reservation_id::text
    OR lookup#>>'{media,sewing,state}' IS DISTINCT FROM 'attested' OR lookup#>'{media,finishing}' IS DISTINCT FROM 'null'::jsonb
  THEN RAISE EXCEPTION 'Worker proof, pairing or media contract'; END IF;
  RESET ROLE;
  UPDATE public.qr_customer_publications SET sewing_expires_at=statement_timestamp() WHERE product_token=x.first_piece;
  SET LOCAL ROLE service_role;
  lookup := public.qr_customer_lookup_private(x.first_piece,NULL);
  RESET ROLE;
  IF lookup#>>'{projection,proofs,0,state}' IS DISTINCT FROM 'expired'
     OR lookup#>>'{projection,proofs,1,state}' IS DISTINCT FROM 'expired'
     OR lookup#>'{projection,proofs,0,expiresAt}' IS DISTINCT FROM to_jsonb(statement_timestamp())
     OR lookup#>'{projection,proofs,1,expiresAt}' IS DISTINCT FROM to_jsonb(statement_timestamp())
     OR lookup->'media' IS DISTINCT FROM '{"sewing":null,"finishing":null}'::jsonb THEN RAISE EXCEPTION 'Expiry mismatch'; END IF;
  UPDATE public.qr_customer_publications SET sewing_expires_at=pub.sewing_expires_at WHERE product_token=x.first_piece;
  RAISE NOTICE 'QR_FINISH_PASS public scan, two ordered proofs, only Sewing media, both expire at Sewing deadline';
END $$;

-- A new approval goes through normal enrollment. Both pieces share a WO;
-- use the second one to exercise the full (non-grandfathered) target too.
DELETE FROM public.qr_operator_batch_approvals WHERE order_id='qr_finalize_fixture';
INSERT INTO public.qr_operator_batch_approvals(order_id,batch_issued_at)
  SELECT order_id,issued_at FROM public.qr_product_batches WHERE order_id='qr_finalize_fixture';
DO $$
DECLARE x scans;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  IF NOT EXISTS (SELECT FROM public.qr_operator_enrolled_orders WHERE order_id='qr_finalize_fixture')
  THEN RAISE EXCEPTION 'Expected enrolled branch'; END IF;
  PERFORM pg_temp.video('sewing',x.second_piece,x.sticker,NULL,x.sewing_actor);
END $$;
SAVEPOINT second_sewn;

-- Missing approval in the enrolled branch makes the existing target return
-- NULL earlier than its explicit approval error on grandfathered labels.
DELETE FROM public.qr_operator_batch_approvals WHERE order_id='qr_finalize_fixture';
DO $$
DECLARE x scans;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  PERFORM pg_temp.actor(x.finish_actor);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finish(%L,%L,2000000153)',x.second_piece,x.sticker),'42501','QR_PAIR_DENIED');
  RESET ROLE;
  IF EXISTS (SELECT FROM public.qr_piece_stage_events WHERE product_token=x.second_piece AND stage='finishing')
     OR EXISTS (SELECT FROM public.qr_customer_publications WHERE product_token=x.second_piece)
     OR (SELECT count(*) FROM public.finishing_records) <> 1 THEN RAISE EXCEPTION 'Saved without enrolled approval'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS missing enrolled approval returns QR_PAIR_DENIED; missing existing approval returns QR_BATCH_APPROVAL_REQUIRED';
END $$;
ROLLBACK TO second_sewn;

-- A late Finishing cannot renew the 91-day Sewing deadline.
UPDATE public.qr_operator_video_reservations r
  SET issued_at=issued_at-interval '2185 hours', expires_at=expires_at-interval '2185 hours',
      attested_at=attested_at-interval '2185 hours'
  FROM scans WHERE r.product_token=scans.second_piece AND r.station='sewing';
DO $$
DECLARE x scans; lookup jsonb;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  PERFORM pg_temp.actor(x.finish_actor);
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_operator_finish(x.second_piece,x.sticker,2000000153);
  PERFORM pg_temp.actor(x.owner_id);
  IF public.qr_customer_unpublished() IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Expired piece queued'; END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  lookup := public.qr_customer_lookup_private(x.second_piece,NULL);
  RESET ROLE;
  IF lookup#>>'{projection,proofs,0,state}' IS DISTINCT FROM 'expired' OR lookup#>>'{projection,proofs,1,state}' IS DISTINCT FROM 'expired'
    OR lookup->'media' IS DISTINCT FROM '{"sewing":null,"finishing":null}'::jsonb
    OR (SELECT count(*) FROM public.finishing_records) <> 2 THEN RAISE EXCEPTION 'Expired Sewing renewed or Finishing lost'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS late Finishing saved without extending expired Sewing or adding an alert';
END $$;
ROLLBACK TO second_sewn;

-- A stale Sewing generation breaks publication but not the Finishing report.
DO $$
DECLARE x scans; receipt jsonb; pending jsonb; retry jsonb; revocation timestamptz;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  UPDATE public.qr_operator_video_reservations SET approval_id=gen_random_uuid()
   WHERE product_token=x.second_piece AND station='sewing';
  PERFORM pg_temp.actor(x.finish_actor);
  SET LOCAL ROLE authenticated;
  receipt := public.qr_operator_finish(x.second_piece,x.sticker,2000000153);
  PERFORM pg_temp.actor(x.owner_id);
  pending := public.qr_customer_unpublished();
  retry := public.qr_customer_publish_unpublished();
  RESET ROLE;
  IF jsonb_array_length(pending) IS DISTINCT FROM 1 OR pending#>>'{0,recordId}' IS DISTINCT FROM receipt->>'projectionId'
    OR pending#>>'{0,serial}' IS DISTINCT FROM '2' OR pending->0 ? 'reservationId'
    OR strpos(pending::text,x.second_piece::text)>0 OR retry IS DISTINCT FROM jsonb_build_object('published',0,
      'failed',jsonb_build_array(jsonb_build_object('recordId',receipt->>'projectionId','reason','QR_PUBLICATION_PROOF_REQUIRED')))
    OR EXISTS (SELECT FROM public.qr_customer_publications WHERE product_token=x.second_piece)
    OR NOT EXISTS (SELECT FROM public.qr_piece_stage_events WHERE product_token=x.second_piece AND stage='finishing'
      AND reservation_id IS NULL AND finalize_receipt=receipt)
    OR NOT EXISTS (SELECT FROM public.finishing_records WHERE id=receipt->>'projectionId' AND qty_finishing=1)
  THEN RAISE EXCEPTION 'Incorrect pending report, failed retry or token disclosure'; END IF;
  UPDATE public.qr_operator_video_reservations r SET approval_id=a.approval_id
    FROM public.qr_operator_batch_approvals a WHERE r.order_id=a.order_id AND r.product_token=x.second_piece AND r.station='sewing';
  SET LOCAL ROLE authenticated;
  retry := public.qr_customer_publish_unpublished();
  IF retry IS DISTINCT FROM '{"published":1,"failed":[]}'::jsonb OR public.qr_customer_unpublished() IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'Retry did not clear alert'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT FROM public.qr_customer_publications WHERE product_token=x.second_piece AND published_by=x.owner_id
    AND finishing_reservation_id IS NULL AND finishing_expires_at IS NULL) THEN RAISE EXCEPTION 'Wrong recovered publication'; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_customer_revoke(x.second_piece);
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_customer_publish(%L)',x.second_piece),'P0001','QR_PUBLICATION_REVOKED');
  IF public.qr_customer_unpublished() IS DISTINCT FROM '[]'::jsonb OR
    public.qr_customer_publish_unpublished() IS DISTINCT FROM '{"published":0,"failed":[]}'::jsonb THEN RAISE EXCEPTION 'Revocation queued'; END IF;
  PERFORM pg_temp.actor(x.finish_actor);
  IF public.qr_operator_finish(x.second_piece,x.sticker,2000000153) IS DISTINCT FROM receipt THEN RAISE EXCEPTION 'Retry after revoke'; END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  IF public.qr_customer_lookup_private(x.second_piece,NULL) IS NOT NULL THEN RAISE EXCEPTION 'Revoked media exposed'; END IF;
  RESET ROLE;
  SELECT revoked_at INTO STRICT revocation FROM public.qr_customer_publications WHERE product_token=x.second_piece AND revoked_by=x.owner_id;
  IF revocation IS NULL OR (SELECT count(*) FROM public.finishing_records) <> 2 THEN RAISE EXCEPTION 'Lost revocation or duplicated report'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS enrolled save survives failed publication, recordId retry, Owner recovery, revocation permanent';
END $$;
ROLLBACK TO second_sewn;

-- Exercise bad immutable evidence only in a subtransaction. A different
-- sticker and a Finishing timestamp before Sewing are each insufficient.
DO $$
DECLARE x scans; bad record;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  PERFORM pg_temp.actor(x.owner_id);
  FOR bad IN SELECT ti.tailor_id,ti.tailor_code,
      CASE WHEN ti.token=x.sticker THEN s.recorded_at - interval '1 second' ELSE clock_timestamp() END AS recorded_at
    FROM public.qr_tailor_identities ti CROSS JOIN public.qr_piece_stage_events s
    WHERE s.product_token=x.second_piece AND s.stage='sewing' AND ti.token IN (x.sticker,x.other_sticker)
  LOOP
    BEGIN
      SET LOCAL ROLE qr_operator_projection_writer;
      INSERT INTO public.qr_piece_stage_events(product_token,stage,recorder_id,finishing_pic_id,
          recorded_at,reservation_id,sewing_tailor_id,sewing_tailor_code,finalize_receipt)
        VALUES (x.second_piece,'finishing',x.finish_actor,2000000153,bad.recorded_at,NULL,
          bad.tailor_id,bad.tailor_code,jsonb_build_object('projectionId','QR-FINISHING-'||gen_random_uuid()));
      RESET ROLE;
      SET LOCAL ROLE authenticated;
      PERFORM pg_temp.expect_denial(format('SELECT public.qr_customer_publish(%L)',x.second_piece),'P0001','QR_PUBLICATION_PROOF_REQUIRED');
      RAISE EXCEPTION 'discard malformed proof' USING ERRCODE='ZX002';
    EXCEPTION WHEN SQLSTATE 'ZX002' THEN NULL;
    END;
  END LOOP;
  RAISE NOTICE 'QR_FINISH_PASS wrong sticker and out-of-order event cannot publish';
END $$;

DO $$
DECLARE x scans; finish jsonb; lookup jsonb; pub public.qr_customer_publications;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  finish := pg_temp.video('finishing',x.second_piece,x.sticker,2000000153,x.finish_actor);
  SELECT * INTO STRICT pub FROM public.qr_customer_publications WHERE product_token=x.second_piece;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finish(%L,%L,2000000153)',x.second_piece,x.sticker),'42501','QR_PAIR_DENIED');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  lookup := public.qr_customer_lookup_private(x.second_piece,NULL);
  RESET ROLE;
  IF pub.finishing_reservation_id IS NULL OR pub.finishing_expires_at IS NULL OR pub.published_by <> x.finish_actor
    OR pub.finishing_reservation_id::text IS DISTINCT FROM finish->>'reservationId'
    OR lookup#>>'{media,sewing,reservationId}' IS DISTINCT FROM pub.sewing_reservation_id::text
    OR lookup#>>'{media,finishing,reservationId}' IS DISTINCT FROM pub.finishing_reservation_id::text
    OR lookup#>'{projection,proofs,0,expiresAt}' IS DISTINCT FROM to_jsonb(pub.sewing_expires_at)
    OR lookup#>'{projection,proofs,1,expiresAt}' IS DISTINCT FROM to_jsonb(pub.finishing_expires_at)
    OR NOT EXISTS (SELECT FROM public.finishing_records WHERE id='QR-'||pub.finishing_reservation_id AND qty_finishing=1)
  THEN RAISE EXCEPTION 'Old browser dual-video path broken'; END IF;
  PERFORM pg_temp.expect_denial(format('UPDATE public.qr_customer_publications SET finishing_reservation_id=NULL WHERE product_token=%L',x.second_piece),'23514');
  PERFORM pg_temp.expect_denial(format('UPDATE public.qr_customer_publications SET finishing_expires_at=NULL WHERE product_token=%L',x.second_piece),'23514');
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.qr_piece_stage_events'::regclass
      AND contype='u' AND pg_get_constraintdef(oid)='UNIQUE (reservation_id)')
    OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.qr_piece_stage_events'::regclass
      AND contype='f' AND confrelid='public.qr_operator_video_reservations'::regclass)
  THEN RAISE EXCEPTION 'Reservation FK or UNIQUE lost'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS old browser video path still publishes two clips; reservation FK, UNIQUE and paired-null constraints';
END $$;
SAVEPOINT two_paths;
DO $$
DECLARE x scans;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  DELETE FROM public.qr_customer_publications WHERE product_token=x.second_piece;
  UPDATE public.qr_operator_video_reservations SET attested_at=NULL, etag=NULL, sha256=NULL
    WHERE product_token=x.second_piece AND station='finishing';
  PERFORM pg_temp.actor(x.owner_id);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_customer_publish(%L)',x.second_piece),'P0001','QR_PUBLICATION_PROOF_REQUIRED');
  RESET ROLE;
  IF EXISTS (SELECT FROM public.qr_customer_publications WHERE product_token=x.second_piece) THEN RAISE EXCEPTION 'Unverified video published'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS unverified Finishing reservation never falls back to no-video';
END $$;
ROLLBACK TO two_paths;
SET CONSTRAINTS ALL IMMEDIATE;

-- Reinstall on mixed historical and new rows, including a revoked clip.
DO $$
DECLARE x scans;
BEGIN
  SELECT * INTO STRICT x FROM scans;
  PERFORM pg_temp.actor(x.owner_id);
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_customer_revoke(x.second_piece);
  RESET ROLE;
END $$;
CREATE TEMP TABLE published_before_replay AS TABLE public.qr_customer_publications;
SET LOCAL ROLE supabase_admin;
\ir ../supabase/migrations/20261228234500_qr_finishing_without_video.sql
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM published_before_replay) <> 2
    OR (SELECT count(*) FROM published_before_replay WHERE revoked_at IS NOT NULL) <> 1
    OR EXISTS (TABLE published_before_replay EXCEPT TABLE public.qr_customer_publications)
    OR EXISTS (TABLE public.qr_customer_publications EXCEPT TABLE published_before_replay)
    OR EXISTS (TABLE api_before EXCEPT TABLE finish_api) THEN RAISE EXCEPTION 'Replay changed saved data or permissions'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS reinstall preserves mixed active/revoked snapshots and legacy permissions';
END $$;
