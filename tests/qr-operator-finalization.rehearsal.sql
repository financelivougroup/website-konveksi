-- Run only in a disposable PostgreSQL 16 cluster/database named qr_operator_fixture.
-- Full publication chain on one fresh disposable database (one psql session per file):
--   psql -X -v ON_ERROR_STOP=1 -d qr_operator_fixture -v bootstrap=true -f tests/qr-operator-evidence.rehearsal.sql
--   psql -X -v ON_ERROR_STOP=1 -d qr_operator_fixture -f tests/qr-operator-finalization.rehearsal.sql
--   psql -X -v ON_ERROR_STOP=1 -d qr_operator_fixture -f tests/qr-publication.rehearsal.sql
--   psql -X -v ON_ERROR_STOP=1 -d qr_operator_fixture -f tests/qr-publication-playback.rehearsal.sql
--   psql -X -v ON_ERROR_STOP=1 -d qr_operator_fixture -v installed=true -v history=true -v history_publication=true -f tests/qr-operator-finalization.rehearsal.sql
-- The last pass also runs qr-finishing-without-video.rehearsal.sql. Run psql
-- from the repo root inside the fixture container (read-only tests/ and supabase/).
-- Minimal synthetic baseline, not a full parity clone.
-- Fixture data, helpers, constraint injection, and gate override roll back.
-- Pass -v installed=true to repeat the assertions on an already-installed fixture.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'qr_operator_fixture' THEN RAISE EXCEPTION 'Requires disposable qr_operator_fixture'; END IF;
END $$;
\if :{?installed}
\else
-- Complete the minimal evidence baseline with the MCP-verified legacy columns.
ALTER TABLE public.work_orders ADD COLUMN work_code text;
ALTER TABLE public.sewing_records ADD COLUMN work_code text, ADD COLUMN pic_penjahit text,
  ADD COLUMN tgl_laporan date, ADD COLUMN input_by text, ADD COLUMN input_at timestamptz, ADD COLUMN image_name text;
ALTER TABLE public.finishing_records ADD COLUMN tgl_import date, ADD COLUMN synced_at timestamptz,
  ADD COLUMN source text, ADD COLUMN sync_status text, ADD COLUMN input_by text,
  ADD COLUMN pic_finishing text, ADD COLUMN image_name text;
\ir ../supabase/migrations/2026-12-08-qr-operator-finalization.sql
\endif

BEGIN;
CREATE FUNCTION pg_temp.expect_denial(stmt text, expected_state text, expected_message text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected_state AND (expected_message IS NULL OR SQLERRM = expected_message) THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Expected denial (% %): %',expected_state,expected_message,stmt;
END $$;
CREATE FUNCTION pg_temp.actor(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  PERFORM set_config('request.jwt.claim.sub',p_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_id,'role','authenticated')::text,true);
END $$;

INSERT INTO auth.users(id) VALUES
 ('f0800000-0000-4000-8000-000000000001'),('f0800000-0000-4000-8000-000000000002'),
 ('f0800000-0000-4000-8000-000000000003'),('f0800000-0000-4000-8000-000000000004');
INSERT INTO public.profiles(id,username,role) VALUES
 ('f0800000-0000-4000-8000-000000000001','qr_fx_owner','owner'),
 ('f0800000-0000-4000-8000-000000000002','qr_fx_sewing','staff'),
 ('f0800000-0000-4000-8000-000000000003','qr_fx_finishing','staff'),
 ('f0800000-0000-4000-8000-000000000004','qr_fx_other','staff');
INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi) VALUES
 (2000000151,'Synthetic tailor','Aktif','Penjahit'),(2000000152,'Other tailor','Aktif','Penjahit'),
 (2000000153,'Synthetic finish PIC','Aktif','Finishing');
INSERT INTO public.production_orders(id,product_note,product,status,lifecycle_stage,marker_gelar) VALUES
 ('qr_finalize_fixture','PO/FIXTURE/2612/P02/B01/G0002','Synthetic order','PULLED','CUTTING',
 '{"picId":"2000000151","date":"2026-12-08","rows":[{"color":"Mint","panjangPerGelar":2,"jumlahGelar":1}]}'),
 ('qr_legacy_fixture','PO/LEGACY','Legacy','PULLED','CUTTING',NULL);
INSERT INTO public.production_order_variations(id,production_order_id,color,size,planned_quantity) VALUES
 ('f0800000-0000-4000-9000-000000000001','qr_finalize_fixture','Mint','S',2),
 ('f0800000-0000-4000-9000-000000000002','qr_legacy_fixture','Black','M',1);
INSERT INTO public.work_orders(id,source_order_id,source_variation_id,prod_status,invoice_status,work_code) VALUES
 ('qr_finalize_work','qr_finalize_fixture','f0800000-0000-4000-9000-000000000001','NEW','NONE','QR/W1'),
 ('qr_legacy_work','qr_legacy_fixture','f0800000-0000-4000-9000-000000000002','NEW','NONE','LEG/W1');
INSERT INTO public.cutting_records(id,work_order_id,total_cutting,locked,input_at,execution_date,evidence_path,execution_pic,planned_quantity)
 VALUES ('qr_finalize_cut','qr_finalize_work',2,true,now(),current_date,'synthetic/cutting','Synthetic cutting PIC',2);
INSERT INTO public.production_order_prices(id,production_order_id,total_per_piece)
 VALUES ('f0800000-0000-4000-a000-000000000001','qr_finalize_fixture',8);
INSERT INTO public.production_order_price_components(id,order_price_id,component_key,label,amount_per_piece,sort_order)
 SELECT gen_random_uuid(),'f0800000-0000-4000-a000-000000000001',key,key,1,n
 FROM unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing'])
 WITH ORDINALITY AS k(key,n);
INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES
 ('f0800000-0000-4000-8000-000000000002','sewing'),('f0800000-0000-4000-8000-000000000003','finishing');
SAVEPOINT before_issuance;

DO $$
DECLARE
  owner_id constant uuid := 'f0800000-0000-4000-8000-000000000001';
  sewing_actor constant uuid := 'f0800000-0000-4000-8000-000000000002';
  finish_actor constant uuid := 'f0800000-0000-4000-8000-000000000003';
  other_actor constant uuid := 'f0800000-0000-4000-8000-000000000004';
  approve constant text := 'INSERT INTO public.qr_operator_batch_approvals(order_id,batch_issued_at)
    SELECT order_id,issued_at FROM public.qr_product_batches WHERE order_id=''qr_finalize_fixture''';
  t1 uuid; t2 uuid; p1 uuid; p2 uuid; rs uuid; rs2 uuid; rf uuid;
  first_sewing jsonb; second_sewing jsonb; finishing jsonb;
  stmt text;
BEGIN
  SET LOCAL ROLE anon;
  PERFORM pg_temp.expect_denial('SELECT public.qr_operator_finalize(NULL)','42501');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.expect_denial('SELECT public.qr_operator_finalize(NULL)','42501');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(owner_id);
  t1 := (public.qr_tailor_label(2000000151,'jingga',true)->>'token')::uuid;
  t2 := (public.qr_tailor_label(2000000152,'biru',true)->>'token')::uuid;
  PERFORM public.qr_product_labels_issue('qr_finalize_fixture');
  p1 := (public.qr_product_labels_get('qr_finalize_fixture')#>>'{labels,0,token}')::uuid;
  p2 := (public.qr_product_labels_get('qr_finalize_fixture')#>>'{labels,1,token}')::uuid;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_pair(''sewing'',%L,%L)',p1,t1),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial('SELECT public.qr_operator_finalize(NULL)','42501','QR_FINALIZE_DENIED');
  RESET ROLE;
  PERFORM pg_temp.expect_denial(approve,'42501','QR_ACTIVATION_HELD');
  -- Override only inside this rollback transaction; no deployed bypass.
  EXECUTE 'CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
           LANGUAGE sql STABLE SET search_path = pg_catalog AS ''SELECT true''';
  INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) VALUES ('legacy_block','qr_finalize_work',0);
  PERFORM pg_temp.expect_denial(approve,'P0001','QR_BATCH_NOT_ENROLLABLE');
  DELETE FROM public.finishing_records WHERE id='legacy_block';
  EXECUTE approve;

  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(finish_actor);
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_reserve_video(''finishing'',%L,%L,2000000153,''video/mp4'',3)',p1,t1),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.actor(sewing_actor);
  rs := (public.qr_operator_reserve_video('sewing',p1,t1,NULL,'video/mp4',3)->>'reservationId')::uuid;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finalize(%L)',rs),'P0001','QR_ATTESTATION_REQUIRED');
  PERFORM pg_temp.expect_denial('SELECT public.qr_operator_write_projection(NULL,NULL,NULL,NULL,NULL)','42501');
  -- SET ROLE is checked against session_user (postgres in this fixture), not the
  -- emulated current_user. Inspect the actual API role memberships instead.
  IF pg_has_role('authenticated','qr_operator_projection_writer','SET')
     OR pg_has_role('anon','qr_operator_projection_writer','SET')
     OR pg_has_role('service_role','qr_operator_projection_writer','SET')
  THEN RAISE EXCEPTION 'API role can assume projection capability'; END IF;
  PERFORM pg_temp.expect_denial('UPDATE public.qr_operator_video_reservations SET attested_at=now()','42501');
  PERFORM pg_temp.expect_denial('INSERT INTO public.qr_piece_stage_events DEFAULT VALUES','42501');
  PERFORM pg_temp.actor(other_actor);
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finalize(%L)',rs),'42501','QR_FINALIZE_DENIED');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(sewing_actor,rs,'qr-evidence-video/v1/'||rs||'.mp4','video/mp4',3,'fx',repeat('a',64));
  RESET ROLE;

  -- Force a late write failure after event insertion. The event must roll back too.
  ALTER TABLE public.sewing_records ADD CONSTRAINT rehearsal_force_projection_failure CHECK (id NOT LIKE 'QR-%');
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(sewing_actor);
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finalize(%L)',rs),'23514');
  RESET ROLE;
  IF EXISTS (SELECT FROM public.qr_piece_stage_events WHERE reservation_id=rs) THEN
    RAISE EXCEPTION 'Failed legacy projection left behind its event'; END IF;
  ALTER TABLE public.sewing_records DROP CONSTRAINT rehearsal_force_projection_failure;

  SET LOCAL ROLE authenticated;
  first_sewing := public.qr_operator_finalize(rs);
  IF first_sewing IS DISTINCT FROM public.qr_operator_finalize(rs) OR first_sewing->>'quantity' <> '1'
     OR first_sewing->>'actorId' <> sewing_actor::text OR first_sewing ? 'objectKey'
  THEN RAISE EXCEPTION 'Invalid Sewing receipt or retry'; END IF;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_reserve_video(''sewing'',%L,%L,NULL,''video/mp4'',3)',p1,t1),'42501','QR_PAIR_DENIED');
  -- A QR projection for piece 1 must not be mistaken for unscoped manual output.
  rs2 := (public.qr_operator_reserve_video('sewing',p2,t1,NULL,'video/webm',4)->>'reservationId')::uuid;
  PERFORM pg_temp.actor(finish_actor);
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_reserve_video(''finishing'',%L,%L,2000000153,''video/mp4'',3)',p1,t2),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_reserve_video(''finishing'',%L,%L,2000000153,''video/mp4'',3)',p2,t1),'42501','QR_PAIR_DENIED');
  rf := (public.qr_operator_reserve_video('finishing',p1,t1,2000000153,'video/mp4',3)->>'reservationId')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(sewing_actor,rs2,'qr-evidence-video/v1/'||rs2||'.webm','video/webm',4,'fx',repeat('b',64));
  PERFORM public.qr_evidence_video_attest(finish_actor,rf,'qr-evidence-video/v1/'||rf||'.mp4','video/mp4',3,'fx',repeat('c',64));
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  finishing := public.qr_operator_finalize(rf);
  IF finishing IS DISTINCT FROM public.qr_operator_finalize(rf)
     OR finishing->>'tailorCode' IS DISTINCT FROM first_sewing->>'tailorCode'
     OR finishing->>'tailorId' IS DISTINCT FROM '2000000151'
     OR finishing->>'finishingPicId' IS DISTINCT FROM '2000000153'
     OR finishing->>'actorId' IS DISTINCT FROM finish_actor::text
  THEN RAISE EXCEPTION 'Finishing provenance/receipt mismatch: %',finishing; END IF;
  PERFORM pg_temp.actor(sewing_actor);
  second_sewing := public.qr_operator_finalize(rs2);
  IF second_sewing->>'projectionId' IS NOT DISTINCT FROM first_sewing->>'projectionId' THEN
    RAISE EXCEPTION 'Second piece received the first projection'; END IF;
  RESET ROLE;
  RAISE NOTICE 'QR_FINALIZE_PASS deployment hold; execute/attest authorization; same-piece predecessor; exact retry; multi-piece WO; late projection failure rolled back';

  SET LOCAL ROLE authenticated;
  INSERT INTO public.sewing_records(id,work_order_id,qty_selesai) VALUES ('sew_legacy','qr_legacy_work',4);
  INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) VALUES ('fin_legacy','qr_legacy_work',3);
  UPDATE public.sewing_records SET qty_selesai=5 WHERE id='sew_legacy';
  UPDATE public.finishing_records SET qty_finishing=4 WHERE id='fin_legacy';
  FOREACH stmt IN ARRAY ARRAY[
    'INSERT INTO public.sewing_records VALUES (''direct'',''qr_finalize_work'',50)',
    'INSERT INTO public.finishing_records VALUES (''direct'',''qr_finalize_work'',50)',
    'INSERT INTO public.sewing_records(id,work_order_id) VALUES (''QR-forged'',''qr_legacy_work'')',
    'INSERT INTO public.finishing_records(id,work_order_id) VALUES (''QR-forged'',NULL)',
    'UPDATE public.sewing_records SET id=''QR-forged'' WHERE id=''sew_legacy''',
    'UPDATE public.finishing_records SET work_order_id=''qr_finalize_work'' WHERE id=''fin_legacy''',
    'UPDATE public.sewing_records SET work_order_id=''qr_finalize_work'' WHERE id=''sew_legacy''',
    'UPDATE public.sewing_records SET work_order_id=''qr_legacy_work'',id=''laundered-'' || id WHERE work_order_id=''qr_finalize_work''',
    'UPDATE public.finishing_records SET work_order_id=NULL,id=''laundered'' WHERE work_order_id=''qr_finalize_work''',
    'UPDATE public.finishing_records SET qty_finishing=99 WHERE work_order_id=''qr_finalize_work''',
    'DELETE FROM public.sewing_records WHERE work_order_id=''qr_finalize_work''',
    'DELETE FROM public.finishing_records WHERE work_order_id=''qr_finalize_work''',
    'UPDATE public.production_orders SET lifecycle_stage=''PROGRESS'' WHERE id=''qr_finalize_fixture''',
    'UPDATE public.production_order_variations SET production_order_id=''qr_legacy_fixture'' WHERE production_order_id=''qr_finalize_fixture''',
    'UPDATE public.production_order_variations SET production_order_id=''qr_finalize_fixture'' WHERE production_order_id=''qr_legacy_fixture''',
    'INSERT INTO public.work_orders(id,source_variation_id) VALUES (''work_alias'',''f0800000-0000-4000-9000-000000000001'')',
    'UPDATE public.work_orders SET source_order_id=''qr_finalize_fixture'' WHERE id=''qr_legacy_work''',
    'UPDATE public.work_orders SET source_order_id=''qr_legacy_fixture'' WHERE id=''qr_finalize_work''',
    'DELETE FROM public.work_orders WHERE id=''qr_finalize_work''',
    'DELETE FROM public.cutting_records WHERE work_order_id=''qr_finalize_work''',
    'INSERT INTO public.cutting_records(id,work_order_id) VALUES (''cut_new'',''qr_finalize_work'')'
  ] LOOP PERFORM pg_temp.expect_denial(stmt,'42501','QR_ENROLLED_WRITE_DENIED'); END LOOP;
  -- Existing Work Order FK may reject first; either way the parent survives.
  PERFORM pg_temp.expect_denial('DELETE FROM public.production_orders WHERE id=''qr_finalize_fixture''','23503');
  PERFORM pg_temp.expect_denial('TRUNCATE public.sewing_records','42501','QR_ENROLLED_TRUNCATE_DENIED');
  PERFORM pg_temp.expect_denial('CREATE OR REPLACE TRIGGER qr_operator_legacy_guard AFTER UPDATE ON public.sewing_records FOR EACH ROW EXECUTE FUNCTION public.qr_operator_guard_legacy()','42501');
  IF (SELECT qty_selesai FROM public.sewing_records WHERE id='sew_legacy') IS DISTINCT FROM 5
     OR (SELECT qty_finishing FROM public.finishing_records WHERE id='fin_legacy') IS DISTINCT FROM 4
  THEN RAISE EXCEPTION 'Unenrolled edits did not persist'; END IF;
  DELETE FROM public.sewing_records WHERE id='sew_legacy';
  DELETE FROM public.finishing_records WHERE id='fin_legacy';
  UPDATE public.work_orders SET work_code='LEG/W2' WHERE id='qr_legacy_work';
  RESET ROLE;
  PERFORM pg_temp.expect_denial('UPDATE public.qr_piece_stage_events SET recorded_at=now()','42501','QR_EVENT_IMMUTABLE');
  PERFORM pg_temp.expect_denial('DELETE FROM public.qr_piece_stage_events','42501','QR_EVENT_IMMUTABLE');
  DELETE FROM public.qr_operator_batch_approvals WHERE order_id='qr_finalize_fixture';
  DELETE FROM public.qr_operator_station_grants WHERE actor_id=sewing_actor;
  EXECUTE 'CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
           LANGUAGE sql STABLE SET search_path = pg_catalog AS ''SELECT false''';
  SET LOCAL ROLE authenticated;
  IF public.qr_operator_finalize(rs) IS DISTINCT FROM first_sewing THEN RAISE EXCEPTION 'Revoked exact retry changed'; END IF;
  PERFORM pg_temp.actor(other_actor);
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_finalize(%L)',rs),'42501','QR_FINALIZE_DENIED');
  PERFORM pg_temp.expect_denial('INSERT INTO public.sewing_records(id,work_order_id,qty_selesai) VALUES (''after_revocation'',''qr_finalize_work'',1)','42501','QR_ENROLLED_WRITE_DENIED');
  RESET ROLE;
  IF (SELECT count(*) FROM public.qr_piece_stage_events) <> 3
     OR (SELECT SUM(qty_selesai) FROM public.sewing_records WHERE work_order_id='qr_finalize_work') IS DISTINCT FROM 2::bigint
     OR (SELECT SUM(qty_finishing) FROM public.finishing_records WHERE work_order_id='qr_finalize_work') IS DISTINCT FROM 1::bigint
     OR NOT EXISTS (SELECT FROM public.sewing_records WHERE id='QR-'||rs::text AND qty_selesai=1
          AND work_code='QR/W1' AND pic_penjahit='Synthetic tailor' AND input_by=sewing_actor::text AND image_name IS NULL)
     OR NOT EXISTS (SELECT FROM public.finishing_records WHERE id='QR-'||rf::text AND qty_finishing=1
          AND pic_finishing='Synthetic finish PIC' AND input_by=finish_actor::text AND image_name IS NULL)
     OR NOT EXISTS (SELECT FROM public.qr_piece_stage_events WHERE reservation_id=rf AND recorder_id=finish_actor
          AND sewing_tailor_id=2000000151 AND sewing_tailor_code='PNJ-2000000151' AND finishing_pic_id=2000000153)
     OR NOT EXISTS (SELECT FROM public.work_orders WHERE id='qr_finalize_work' AND prod_status='NEW' AND invoice_status='NONE')
     OR NOT EXISTS (SELECT FROM public.production_orders WHERE id='qr_finalize_fixture' AND status='PULLED' AND lifecycle_stage='CUTTING')
  THEN RAISE EXCEPTION 'Duplicate count, identity, legacy mapping or status mismatch'; END IF;
  RAISE NOTICE 'QR_FINALIZE_PASS direct legacy bypass matrix; append-only events; revocation protects projections; exact quantities, attribution and unchanged statuses';
END $$;
\if :{?history}
\ir qr-history-video.rehearsal.sql
\if :{?history_publication}
\ir qr-history-publication.rehearsal.sql
ROLLBACK TO before_issuance;
\ir qr-finishing-without-video.rehearsal.sql
\endif
\endif
ROLLBACK;
DO $$ BEGIN
  IF public.qr_operator_activation_ready() IS DISTINCT FROM false
     OR (SELECT epoch FROM public.qr_operator_enrollment_epoch WHERE singleton) IS DISTINCT FROM 0::bigint
     OR EXISTS (SELECT FROM public.qr_operator_enrolled_orders)
     OR EXISTS (SELECT FROM public.qr_operator_batch_approvals)
     OR EXISTS (SELECT FROM public.qr_operator_station_grants)
     OR EXISTS (SELECT FROM public.qr_operator_video_reservations)
     OR EXISTS (SELECT FROM public.qr_piece_stage_events)
     OR EXISTS (SELECT FROM public.qr_product_batches)
     OR EXISTS (SELECT FROM public.qr_product_pieces)
     OR EXISTS (SELECT FROM public.qr_tailor_identities)
     OR EXISTS (SELECT FROM public.production_orders WHERE id IN ('qr_finalize_fixture','qr_legacy_fixture'))
     OR EXISTS (SELECT FROM public.sewing_records)
     OR EXISTS (SELECT FROM public.finishing_records)
     OR EXISTS (SELECT FROM auth.users WHERE id::text LIKE 'f0800000-%')
  THEN RAISE EXCEPTION 'Fixture rollback did not restore initial state'; END IF;
  RAISE NOTICE 'QR_FINALIZE_PASS real rollback; release hold restored and no fixture records remain';
END $$;
\if :{?history_publication}
DO $$ BEGIN
  IF to_regprocedure('public.qr_operator_finish(uuid,uuid,integer)') IS NOT NULL
    OR EXISTS (SELECT FROM public.qr_customer_publications)
    OR (SELECT count(*) FROM pg_attribute WHERE attnotnull AND (
      (attrelid='public.qr_piece_stage_events'::regclass AND attname='reservation_id') OR
      (attrelid='public.qr_customer_publications'::regclass AND attname IN ('finishing_reservation_id','finishing_expires_at')))) <> 3
  THEN RAISE EXCEPTION 'Finishing rehearsal escaped rollback'; END IF;
  RAISE NOTICE 'QR_FINISH_PASS rollback removed new RPC, restored NOT NULL and left no publications';
END $$;
\endif
