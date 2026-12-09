-- Disposable PostgreSQL 16 only; database name must be qr_operator_fixture.
-- Run: psql -X -v ON_ERROR_STOP=1 -d qr_operator_fixture -f tests/qr-operator-evidence.rehearsal.sql
-- For a fresh isolated cluster, add -v bootstrap=true to install the MCP-derived
-- minimal baseline and both exact migrations first. This is NOT a parity clone.
-- Synthetic rows and test helper functions roll back. No operational accounts/assets.
\set ON_ERROR_STOP on
DO $$BEGIN
  IF current_database() <> 'qr_operator_fixture' THEN RAISE EXCEPTION 'Requires disposable qr_operator_fixture database'; END IF;
END$$;
\if :{?bootstrap}
\if :bootstrap
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid;
$$;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated,service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;
CREATE TABLE public.profiles(id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 username text UNIQUE,display_name text,role text CHECK(role IN ('owner','finance','inventory','supervisor','staff')),orang_id integer);
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES ON public.profiles FROM authenticated;
CREATE TABLE public.register_penjahit(id integer PRIMARY KEY,pic_penjahit text,status text,posisi text,tanggal_mulai_bekerja date);
CREATE TABLE public.production_orders(id text PRIMARY KEY,product_note text,product text,status text,
 lifecycle_stage text,production_date date,sampling_bom_snapshot jsonb,preparation_readiness jsonb,finalized_marker jsonb,marker_gelar jsonb);
CREATE TABLE public.production_order_variations(id uuid PRIMARY KEY,production_order_id text,color text,size text,
 planned_quantity integer CHECK(planned_quantity >= 0));
CREATE TABLE public.work_orders(id text PRIMARY KEY,source_order_id text REFERENCES public.production_orders(id),
 source_variation_id uuid REFERENCES public.production_order_variations(id) ON DELETE RESTRICT,prod_status text,invoice_status text);
CREATE TABLE public.cutting_records(id text PRIMARY KEY,work_order_id text,total_cutting integer,locked boolean,input_at timestamptz,
 execution_date date,evidence_path text,execution_pic text,planned_quantity integer);
CREATE TABLE public.sewing_records(id text PRIMARY KEY,work_order_id text,qty_selesai integer);
CREATE TABLE public.finishing_records(id text PRIMARY KEY,work_order_id text,qty_finishing integer);
CREATE TABLE public.production_order_prices(id uuid PRIMARY KEY,production_order_id text,total_per_piece numeric);
CREATE TABLE public.production_order_price_components(id uuid PRIMARY KEY,order_price_id uuid,component_key text,label text,amount_per_piece numeric,sort_order integer);
CREATE FUNCTION public.production_order_price_is_complete(p_production_order_id text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT COALESCE((SELECT count(*)=8 AND count(DISTINCT popc.component_key)=8 AND pop.total_per_piece>0
 FROM public.production_order_prices pop JOIN public.production_order_price_components popc ON popc.order_price_id=pop.id
 WHERE pop.production_order_id=p_production_order_id GROUP BY pop.id,pop.total_per_piece),false);
$$;
\ir ../supabase/migrations/2026-12-08-qr-label-persistence.sql
\ir ../supabase/migrations/2026-12-08-qr-operator-evidence.sql
\endif
\endif
BEGIN;

CREATE FUNCTION pg_temp.expect_denial(p_sql text, p_state text, p_message text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = p_state AND (p_message IS NULL OR SQLERRM = p_message) THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Expected denial (% %): %', p_state, p_message, p_sql;
END;
$$;

SET LOCAL ROLE anon;
SELECT pg_temp.expect_denial($call$SELECT public.qr_operator_pair('sewing',NULL,NULL,NULL)$call$, '42501');
RESET ROLE;

INSERT INTO auth.users(id) VALUES
 ('f0700000-0000-4000-8000-000000000001'), ('f0700000-0000-4000-8000-000000000002'),
 ('f0700000-0000-4000-8000-000000000003');
INSERT INTO public.profiles(id,username,role) VALUES
 ('f0700000-0000-4000-8000-000000000001','qr_op_owner','owner'),
 ('f0700000-0000-4000-8000-000000000002','qr_op_staff','staff'),
 ('f0700000-0000-4000-8000-000000000003','qr_op_other','staff');
INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi) VALUES
 (2000000121,'Fixture tailor','Aktif','Penjahit'), (2000000122,'Fixture other tailor','Aktif','Penjahit'),
 (2000000123,'Fixture finishing','Aktif','Finishing'), (2000000124,'Fixture inactive finishing','Nonaktif','Finishing');
INSERT INTO public.production_orders(id,product_note,product,status,lifecycle_stage,marker_gelar)
VALUES ('qr_operator_fixture','PO/FIXTURE/2612/P01/B01/G0001','Synthetic order','PULLED','CUTTING',
 '{"picId":"2000000121","date":"2026-12-08","rows":[{"color":"Mint","panjangPerGelar":2,"jumlahGelar":1}]}');
INSERT INTO public.production_order_variations(id,production_order_id,color,size,planned_quantity)
 VALUES ('f0700000-0000-4000-9000-000000000001','qr_operator_fixture','Mint','S',2);
INSERT INTO public.work_orders(id,source_order_id,source_variation_id,prod_status,invoice_status)
 VALUES ('qr_operator_work','qr_operator_fixture','f0700000-0000-4000-9000-000000000001','NEW','NONE');
INSERT INTO public.cutting_records(id,work_order_id,total_cutting,locked,input_at,execution_date,evidence_path,execution_pic,planned_quantity)
 VALUES ('qr_operator_cut','qr_operator_work',2,true,now(),current_date,'synthetic/not-an-upload','Synthetic PIC',2);
INSERT INTO public.production_order_prices(id,production_order_id,total_per_piece)
 VALUES ('f0700000-0000-4000-a000-000000000001','qr_operator_fixture',8);
INSERT INTO public.production_order_price_components(id,order_price_id,component_key,label,amount_per_piece,sort_order)
 SELECT gen_random_uuid(),'f0700000-0000-4000-a000-000000000001',key,key,1,n
 FROM unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing'])
 WITH ORDINALITY AS k(key,n);

CREATE FUNCTION pg_temp.actor(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$BEGIN
  PERFORM set_config('request.jwt.claim.sub',p_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_id,'role','authenticated')::text,true);
END$$;

DO $$
DECLARE
  owner_id constant uuid := 'f0700000-0000-4000-8000-000000000001';
  staff_id constant uuid := 'f0700000-0000-4000-8000-000000000002';
  other_id constant uuid := 'f0700000-0000-4000-8000-000000000003';
  sha constant text := repeat('a',64);
  t1 uuid; t2 uuid; p1 uuid; p2 uuid; r1 uuid; r2 uuid; rf uuid;
  res jsonb; receipt jsonb; expected jsonb; key text; call_pair text; call_reserve text; attest text;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(owner_id);
  t1 := (public.qr_tailor_label(2000000121,'jingga',true)->>'token')::uuid;
  t2 := (public.qr_tailor_label(2000000122,'biru',true)->>'token')::uuid;
  PERFORM public.qr_product_labels_issue('qr_operator_fixture');
  res := public.qr_product_labels_get('qr_operator_fixture');
  p1 := (res#>>'{labels,0,token}')::uuid;
  p2 := (res#>>'{labels,1,token}')::uuid;
  call_pair := format('SELECT public.qr_operator_pair(''sewing'',%L,%L)',p1,t1);
  call_reserve := format('SELECT public.qr_operator_reserve_video(''sewing'',%L,%L,NULL,''video/mp4'',123)',p1,t1);
  PERFORM pg_temp.expect_denial(call_pair,'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES (%L,''sewing'')',owner_id),'42501');
  PERFORM pg_temp.expect_denial('UPDATE public.qr_operator_video_reservations SET size_bytes=123','42501');
  PERFORM pg_temp.expect_denial('SELECT * FROM public.qr_operator_video_reservations','42501');
  PERFORM pg_temp.expect_denial('SELECT public.qr_evidence_video_authorize_upload(NULL,NULL)','42501');
  PERFORM pg_temp.expect_denial('SELECT public.qr_evidence_video_attest(NULL,NULL,NULL,NULL,NULL,NULL,NULL)','42501');
  PERFORM pg_temp.expect_denial('SELECT public.qr_operator_video_check(NULL,NULL)','42501');
  PERFORM pg_temp.expect_denial(format('INSERT INTO public.qr_piece_stage_events(product_token,stage,recorder_id,tailor_code) VALUES (%L,''sewing'',%L,''PNJ-2000000121'')',p1,owner_id),'42501');
  RESET ROLE;
  SET LOCAL ROLE anon;
  PERFORM pg_temp.expect_denial('SELECT public.qr_evidence_video_authorize_upload(NULL,NULL)','42501');
  PERFORM pg_temp.expect_denial('SELECT public.qr_evidence_video_attest(NULL,NULL,NULL,NULL,NULL,NULL,NULL)','42501');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.expect_denial(call_reserve,'42501');
  PERFORM pg_temp.expect_denial('INSERT INTO public.qr_operator_video_reservations DEFAULT VALUES','42501');
  PERFORM pg_temp.expect_denial('SELECT * FROM public.qr_operator_batch_approvals','42501');
  RESET ROLE;
  RAISE NOTICE 'QR_PASS roles: anon denied; owner cannot self-enroll; authenticated cannot attest/read/write private tables or stage events; service cannot reserve or write directly';

  INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES (staff_id,'sewing'),(other_id,'sewing');
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(staff_id);
  PERFORM pg_temp.expect_denial(call_pair,'42501','QR_PAIR_DENIED'); -- no batch approval
  RESET ROLE;
  INSERT INTO public.qr_operator_batch_approvals(order_id,batch_issued_at)
    SELECT order_id,issued_at FROM public.qr_product_batches WHERE order_id='qr_operator_fixture';
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_pair(''sewing'',%L,%L)',t1,p1),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_pair(''sewing'',%L,%L)',p1,p1),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_pair(''sewing'',%L,%L)',p1,gen_random_uuid()),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_pair(''sewing'',%L,%L,2000000123)',p1,t1),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000123)',p1,t1),'42501','QR_PAIR_DENIED');
  IF public.qr_operator_pair('sewing',p1,t1) IS DISTINCT FROM
    '{"orderId":"qr_operator_fixture","workOrderId":"qr_operator_work","variationId":"f0700000-0000-4000-9000-000000000001","serial":"PO/FIXTURE/2612/P01/B01/G0001-001","stage":"sewing","tailorId":2000000121,"tailorCode":"PNJ-2000000121","finishingPicId":null}'::jsonb
  THEN RAISE EXCEPTION 'Pair preview contract mismatch'; END IF;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_reserve_video(''sewing'',%L,%L,NULL,''video/mp4'',20971521)',p1,t1),'22023','QR_INVALID_VIDEO_INPUT');
  res := public.qr_operator_reserve_video('sewing',p1,t1,NULL,'video/mp4',123);
  r1 := (res->>'reservationId')::uuid;
  IF r1 IS NULL OR res->>'state' IS DISTINCT FROM 'pending' OR res ? 'objectKey'
     OR res IS DISTINCT FROM public.qr_operator_reserve_video('sewing',p1,t1,NULL,'video/mp4',123)
  THEN RAISE EXCEPTION 'Reservation exact replay mismatch'; END IF;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_reserve_video(''sewing'',%L,%L,NULL,''video/mp4'',124)',p1,t1),'23505','QR_RESERVATION_CONFLICT');
  PERFORM pg_temp.actor(other_id);
  PERFORM pg_temp.expect_denial(call_reserve,'23505','QR_RESERVATION_CONFLICT');
  RESET ROLE;
  IF NOT EXISTS (SELECT FROM public.qr_operator_video_reservations
    WHERE reservation_id=r1 AND actor_id=staff_id AND expires_at-issued_at=interval '15 minutes')
  THEN RAISE EXCEPTION 'Reservation actor/expiry mismatch'; END IF;
  RAISE NOTICE 'QR_PASS enrollment, station and batch allowlists; two-token types/unknown/same; exact reservation replay and intent/actor conflict';

  key := 'qr-evidence-video/v1/'||r1||'.mp4';
  expected := jsonb_build_object('actorId',staff_id,'reservationId',r1,'objectKey',key,
    'contentType','video/mp4','sizeBytes',123,'state','pending','etag',NULL,'sha256',NULL);
  SET LOCAL ROLE service_role;
  IF public.qr_evidence_video_authorize_upload(other_id,r1) IS NOT NULL
     OR public.qr_evidence_video_authorize_upload(staff_id,gen_random_uuid()) IS NOT NULL
     OR public.qr_evidence_video_authorize_upload(staff_id,r1) IS DISTINCT FROM expected
  THEN RAISE EXCEPTION 'Worker pending authorization mismatch'; END IF;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/mp4'',123,''abc'',%L)',other_id,r1,key,sha),'42501','QR_UPLOAD_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_evidence_video_attest(%L,%L,''../forged.mp4'',''video/mp4'',123,''abc'',%L)',staff_id,r1,sha),'22023','QR_INVALID_ATTESTATION');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/webm'',123,''abc'',%L)',staff_id,r1,key,sha),'22023','QR_INVALID_ATTESTATION');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/mp4'',124,''abc'',%L)',staff_id,r1,key,sha),'22023','QR_INVALID_ATTESTATION');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/mp4'',123,''"abc"'',%L)',staff_id,r1,key,sha),'22023','QR_INVALID_ATTESTATION');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/mp4'',123,''abc'',%L)',staff_id,r1,key,upper(sha)),'22023','QR_INVALID_ATTESTATION');
  IF public.qr_evidence_video_authorize_upload(staff_id,r1) IS DISTINCT FROM expected
  THEN RAISE EXCEPTION 'Invalid calls mutated pending receipt'; END IF;
  receipt := public.qr_evidence_video_attest(p_actor_id=>staff_id,p_reservation_id=>r1,p_object_key=>key,
    p_content_type=>'video/mp4',p_size_bytes=>123,p_etag=>'abc',p_sha256=>sha);
  expected := expected || jsonb_build_object('state','attested','etag','abc','sha256',sha);
  IF receipt IS DISTINCT FROM expected OR public.qr_evidence_video_authorize_upload(staff_id,r1) IS DISTINCT FROM expected
     OR public.qr_evidence_video_attest(staff_id,r1,key,'video/mp4',123,'abc',sha) IS DISTINCT FROM expected
  THEN RAISE EXCEPTION 'Exact Worker attestation receipt/replay mismatch'; END IF;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/mp4'',123,''different'',%L)',staff_id,r1,key,sha),'23505','QR_ATTESTATION_CONFLICT');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/mp4'',123,''abc'',%L)',staff_id,r1,key,repeat('b',64)),'23505','QR_ATTESTATION_CONFLICT');
  RESET ROLE;
  RAISE NOTICE 'QR_PASS exact Worker pending/attested JSON; wrong subject/unknown reservation, arbitrary key, type, length, quoted etag, uppercase digest, changed replay denied';

  -- Move fixture timestamps only (no 15-minute sleep); preserve original time delta.
  UPDATE public.qr_operator_video_reservations SET issued_at=issued_at-interval '16 minutes',
    expires_at=expires_at-interval '16 minutes',attested_at=attested_at-interval '16 minutes' WHERE reservation_id=r1;
  SET LOCAL ROLE service_role;
  IF public.qr_evidence_video_authorize_upload(staff_id,r1) IS DISTINCT FROM expected
     OR public.qr_evidence_video_attest(staff_id,r1,key,'video/mp4',123,'abc',sha) IS DISTINCT FROM expected
  THEN RAISE EXCEPTION 'Authorized attested replay after pending expiry denied'; END IF;
  RESET ROLE;
  UPDATE public.cutting_records SET total_cutting=3 WHERE id='qr_operator_cut';
  SET LOCAL ROLE service_role;
  IF public.qr_evidence_video_authorize_upload(staff_id,r1) IS NOT NULL THEN RAISE EXCEPTION 'Changed Cutting manifest authorized'; END IF;
  RESET ROLE;
  UPDATE public.cutting_records SET total_cutting=2,evidence_path=NULL WHERE id='qr_operator_cut';
  SET LOCAL ROLE service_role;
  IF public.qr_evidence_video_authorize_upload(staff_id,r1) IS NOT NULL THEN RAISE EXCEPTION 'Missing Cutting metadata authorized'; END IF;
  RESET ROLE;
  UPDATE public.cutting_records SET evidence_path='synthetic/not-an-upload' WHERE id='qr_operator_cut';
  INSERT INTO public.sewing_records(id,work_order_id,qty_selesai) VALUES ('qr_manual','qr_operator_work',0);
  SET LOCAL ROLE service_role;
  IF public.qr_evidence_video_authorize_upload(staff_id,r1) IS NOT NULL THEN RAISE EXCEPTION 'Manual overlap authorized'; END IF;
  RESET ROLE;
  DELETE FROM public.sewing_records WHERE id='qr_manual';
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(staff_id);
  r2 := (public.qr_operator_reserve_video('sewing',p2,t1,NULL,'video/webm',1)->>'reservationId')::uuid;
  RESET ROLE;
  UPDATE public.qr_operator_video_reservations SET issued_at=issued_at-interval '16 minutes',
    expires_at=expires_at-interval '16 minutes' WHERE reservation_id=r2;
  SET LOCAL ROLE service_role;
  IF public.qr_evidence_video_authorize_upload(staff_id,r2) IS NOT NULL THEN RAISE EXCEPTION 'Expired pending authorized'; END IF;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/webm'',1,''abc'',%L)',staff_id,r2,'qr-evidence-video/v1/'||r2||'.webm',sha),'42501','QR_UPLOAD_DENIED');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  rf := (public.qr_operator_reserve_video('sewing',p2,t1,NULL,'video/webm',1)->>'reservationId')::uuid;
  IF rf IS NULL OR rf=r2 THEN RAISE EXCEPTION 'Expired pending slot did not allocate fresh UUID'; END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  IF (public.qr_evidence_video_authorize_upload(staff_id,rf)->>'objectKey') IS DISTINCT FROM 'qr-evidence-video/v1/'||rf||'.webm'
  THEN RAISE EXCEPTION 'WebM canonical key mismatch'; END IF;
  RESET ROLE;
  DELETE FROM public.qr_operator_station_grants WHERE actor_id=staff_id AND station='sewing';
  INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES (staff_id,'sewing');
  SET LOCAL ROLE service_role;
  IF public.qr_evidence_video_authorize_upload(staff_id,r1) IS NOT NULL OR public.qr_evidence_video_authorize_upload(staff_id,rf) IS NOT NULL
  THEN RAISE EXCEPTION 'Revoked grant replay revived by reenrollment'; END IF;
  RESET ROLE;
  RAISE NOTICE 'QR_PASS expired pending refuses upload/attest, fresh UUID; exact attested replay after expiry; Cutting drift/metadata/manual overlap; revoked grant remains denied after reenrollment';

  INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES (staff_id,'finishing');
  SET LOCAL ROLE authenticated;
  -- Attestation alone is not Sewing completion.
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000123)',p1,t1),'42501','QR_PAIR_DENIED');
  RESET ROLE;
  INSERT INTO public.qr_piece_stage_events(product_token,stage,recorder_id,tailor_code)
    VALUES (p1,'sewing',other_id,'PNJ-2000000121'); -- synthetic trusted predecessor only
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000123)',p1,t2),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000121)',p1,t1),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.expect_denial(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000124)',p1,t1),'42501','QR_PAIR_DENIED');
  res := public.qr_operator_pair('finishing',p1,t1,2000000123);
  IF res->>'finishingPicId' IS DISTINCT FROM '2000000123' OR res->>'tailorId' IS DISTINCT FROM '2000000121'
    OR res->>'stage' IS DISTINCT FROM 'finishing' THEN RAISE EXCEPTION 'Finishing identities mismatch'; END IF;
  rf := (public.qr_operator_reserve_video('finishing',p1,t1,2000000123,'video/webm',20971520)->>'reservationId')::uuid;
  RESET ROLE;
  key := 'qr-evidence-video/v1/'||rf||'.webm';
  attest := format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/webm'',20971520,''abc'',%L)',staff_id,rf,key,sha);
  UPDATE public.register_penjahit SET status='Nonaktif' WHERE id=2000000123;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.expect_denial(attest,'42501','QR_UPLOAD_DENIED');
  RESET ROLE;
  UPDATE public.register_penjahit SET status='Aktif' WHERE id=2000000123;
  SET LOCAL ROLE service_role;
  expected := jsonb_build_object('actorId',staff_id,'reservationId',rf,'objectKey',key,
    'contentType','video/webm','sizeBytes',20971520,'state','attested','etag','abc','sha256',sha);
  IF public.qr_evidence_video_attest(staff_id,rf,key,'video/webm',20971520,'abc',sha) IS DISTINCT FROM expected
    THEN RAISE EXCEPTION 'Finishing attestation mismatch'; END IF;
  RESET ROLE;
  DELETE FROM public.qr_operator_batch_approvals WHERE order_id='qr_operator_fixture';
  INSERT INTO public.qr_operator_batch_approvals(order_id,batch_issued_at)
    SELECT order_id,issued_at FROM public.qr_product_batches WHERE order_id='qr_operator_fixture';
  SET LOCAL ROLE service_role;
  IF public.qr_evidence_video_authorize_upload(staff_id,rf) IS NOT NULL THEN RAISE EXCEPTION 'Revoked approval replay revived'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT FROM public.qr_operator_video_reservations WHERE reservation_id=rf AND actor_id=staff_id AND finishing_pic_id=2000000123 AND tailor_id=2000000121)
     OR (SELECT count(*) FROM public.qr_piece_stage_events WHERE product_token IN (p1,p2)) <> 1
     OR EXISTS (SELECT FROM public.sewing_records WHERE work_order_id='qr_operator_work')
     OR EXISTS (SELECT FROM public.finishing_records WHERE work_order_id='qr_operator_work')
     OR NOT EXISTS (SELECT FROM public.work_orders WHERE id='qr_operator_work' AND prod_status='NEW' AND invoice_status='NONE')
     OR NOT EXISTS (SELECT FROM public.production_orders WHERE id='qr_operator_fixture' AND lifecycle_stage='CUTTING' AND status='PULLED')
     OR EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname LIKE 'qr%finaliz%')
  THEN RAISE EXCEPTION 'Attestation created a business side effect or lost provenance'; END IF;
  RAISE NOTICE 'QR_PASS Finishing requires trusted Sewing/same tailor and distinct active Finishing PIC; PIC recheck; approval revocation; two attested receipts without projection, status, or stage completion';
END$$;

ROLLBACK;
DO $$BEGIN
  IF EXISTS (SELECT FROM public.qr_operator_video_reservations)
     OR EXISTS (SELECT FROM public.qr_operator_station_grants)
     OR EXISTS (SELECT FROM public.qr_operator_batch_approvals)
     OR EXISTS (SELECT FROM public.qr_product_batches WHERE order_id='qr_operator_fixture')
     OR EXISTS (SELECT FROM public.production_orders WHERE id='qr_operator_fixture')
     OR EXISTS (SELECT FROM auth.users WHERE id::text LIKE 'f0700000-%')
  THEN RAISE EXCEPTION 'Rollback left fixture state'; END IF;
  RAISE NOTICE 'QR_PASS rollback: no fixture grants, approvals, reservations, labels, orders, or users';
END$$;
