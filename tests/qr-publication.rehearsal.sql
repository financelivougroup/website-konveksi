-- Disposable PostgreSQL only. In a fresh cluster create database qr_operator_fixture,
-- then install and run qr-operator-evidence.rehearsal.sql (-v bootstrap=true) and
-- qr-operator-finalization.rehearsal.sql. Run this file (-v installed=true to rerun).
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'qr_operator_fixture' THEN RAISE EXCEPTION 'Requires disposable qr_operator_fixture'; END IF;
END $$;
\if :{?installed}
\else
\ir ../supabase/migrations/2026-12-08-qr-publication.sql
\endif
BEGIN;
CREATE FUNCTION pg_temp.assert(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'QR_PUBLICATION_FAIL: %',label; END IF;
END $$;
CREATE FUNCTION pg_temp.denied(stmt text, expected_state text, message text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  BEGIN EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected_state AND (message IS NULL OR SQLERRM = message) THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Expected denial: %',stmt;
END $$;
CREATE FUNCTION pg_temp.actor(id uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  PERFORM set_config('request.jwt.claim.sub',coalesce(id::text,''),true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',id,'role','authenticated')::text,true);
END $$;

INSERT INTO auth.users(id) VALUES
 ('f0900000-0000-4000-8000-000000000001'),('f0900000-0000-4000-8000-000000000002'),
 ('f0900000-0000-4000-8000-000000000003'),('f0900000-0000-4000-8000-000000000004');
INSERT INTO public.profiles(id,username,role,orang_id) VALUES
 ('f0900000-0000-4000-8000-000000000001','qr_pub_owner','owner',NULL),
 ('f0900000-0000-4000-8000-000000000002','qr_pub_tailor','staff',2000000161),
 ('f0900000-0000-4000-8000-000000000003','qr_pub_finisher','staff',2000000163),
 ('f0900000-0000-4000-8000-000000000004','qr_pub_inventory','inventory',NULL);
INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi,tanggal_mulai_bekerja) VALUES
 (2000000161,'Private tailor name','Aktif','Penjahit','2018-01-01'),
 (2000000162,'Private other name','Aktif','Penjahit','2018-01-02'),
 (2000000163,'Private finisher name','Aktif','Finishing','2018-01-03');
INSERT INTO public.production_orders(id,product_note,product,status,lifecycle_stage,marker_gelar) VALUES
 ('qr_pub_fixture','PO/PRIVATE/001','Fixture shirt','PULLED','CUTTING',
  '{"picId":"2000000161","date":"2026-12-08","rows":[{"color":"Mint","panjangPerGelar":2,"jumlahGelar":1}]}');
INSERT INTO public.production_order_variations(id,production_order_id,color,size,planned_quantity) VALUES
 ('f0900000-0000-4000-9000-000000000001','qr_pub_fixture','Mint','S',2);
INSERT INTO public.work_orders(id,source_order_id,source_variation_id,prod_status,invoice_status,work_code) VALUES
 ('qr_pub_wo','qr_pub_fixture','f0900000-0000-4000-9000-000000000001','NEW','NONE','PRIVATE-WORK');
INSERT INTO public.cutting_records(id,work_order_id,total_cutting,locked,input_at,execution_date,evidence_path,execution_pic,planned_quantity)
 VALUES ('qr_pub_cut','qr_pub_wo',2,true,now(),current_date,'private/cutting','Private cutting PIC',2);
INSERT INTO public.production_order_prices(id,production_order_id,total_per_piece)
 VALUES ('f0900000-0000-4000-a000-000000000001','qr_pub_fixture',8);
INSERT INTO public.production_order_price_components(id,order_price_id,component_key,label,amount_per_piece,sort_order)
 SELECT gen_random_uuid(),'f0900000-0000-4000-a000-000000000001',key,key,1,n
 FROM unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing'])
 WITH ORDINALITY AS k(key,n);
INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES
 ('f0900000-0000-4000-8000-000000000002','sewing'),('f0900000-0000-4000-8000-000000000003','finishing');

DO $$
DECLARE
  owner_id constant uuid := 'f0900000-0000-4000-8000-000000000001';
  tailor constant uuid := 'f0900000-0000-4000-8000-000000000002';
  finisher constant uuid := 'f0900000-0000-4000-8000-000000000003';
  inventory constant uuid := 'f0900000-0000-4000-8000-000000000004';
  unknown_token constant uuid := 'f0900000-0000-4000-aaaa-000000000001';
  p1 uuid; p2 uuid; t1 uuid; t2 uuid; rs uuid; rf uuid;
  published jsonb; expected jsonb; exp_s timestamptz; exp_f timestamptz;
  role_name text; stmt text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    EXECUTE format('SET LOCAL ROLE %I',role_name);
    FOREACH stmt IN ARRAY ARRAY[
      'SELECT * FROM public.qr_customer_publications',
      'UPDATE public.qr_customer_publications SET revoked_at=clock_timestamp()',
      'SELECT * FROM public.qr_customer_tailor_displays',
      'DELETE FROM public.qr_customer_tailor_displays',
      'SELECT * FROM public.qr_piece_stage_events',
      'SELECT * FROM public.qr_operator_video_reservations'
    ] LOOP PERFORM pg_temp.denied(stmt,'42501'); END LOOP;
    IF role_name <> 'service_role' THEN
      PERFORM pg_temp.denied('SELECT public.qr_customer_get(NULL,NULL)','42501');
    END IF;
    IF role_name <> 'authenticated' THEN
      PERFORM pg_temp.denied('SELECT public.qr_customer_publish(NULL)','42501');
      PERFORM pg_temp.denied('SELECT public.qr_customer_revoke(NULL)','42501');
      PERFORM pg_temp.denied('SELECT public.qr_customer_tailor_display_set(NULL,NULL,NULL)','42501');
    END IF;
    RESET ROLE;
  END LOOP;

  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(NULL);
  PERFORM pg_temp.denied('SELECT public.qr_customer_publish(NULL)','42501','QR_PUBLICATION_FORBIDDEN');
  PERFORM pg_temp.actor(owner_id);
  t1 := (public.qr_tailor_label(2000000161,'jingga',true)->>'token')::uuid;
  t2 := (public.qr_tailor_label(2000000162,'biru',true)->>'token')::uuid;
  PERFORM public.qr_product_labels_issue('qr_pub_fixture');
  p1 := (public.qr_product_labels_get('qr_pub_fixture')#>>'{labels,0,token}')::uuid;
  p2 := (public.qr_product_labels_get('qr_pub_fixture')#>>'{labels,1,token}')::uuid;
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_publish(%L)',p1),'42501','QR_PUBLICATION_HELD');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.assert(public.qr_customer_get(NULL,t1) IS NULL,'release hold blocks customer surface');
  RESET ROLE;
  EXECUTE 'CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
           LANGUAGE sql STABLE SET search_path = pg_catalog AS ''SELECT true''';
  INSERT INTO public.qr_operator_batch_approvals(order_id,batch_issued_at)
   SELECT order_id,issued_at FROM public.qr_product_batches WHERE order_id='qr_pub_fixture';
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_publish(%L)',p1),'P0001','QR_PUBLICATION_PROOF_REQUIRED');
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_tailor_display_set(%L,''Owner imposed'',''biru'')',t1),'42501','QR_TAILOR_DISPLAY_FORBIDDEN');
  PERFORM pg_temp.actor(inventory);
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_publish(%L)',p1),'42501','QR_PUBLICATION_FORBIDDEN');
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_revoke(%L)',p1),'42501','QR_PUBLICATION_FORBIDDEN');
  PERFORM pg_temp.actor(tailor);
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_publish(%L)',p1),'42501','QR_PUBLICATION_FORBIDDEN');
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_revoke(%L)',p1),'42501','QR_PUBLICATION_FORBIDDEN');
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_tailor_display_set(%L,NULL,''biru'')',t2),'42501','QR_TAILOR_DISPLAY_FORBIDDEN');
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_tailor_display_set(%L,NULL,''private/file'')',t1),'22023','QR_INVALID_TAILOR_DISPLAY');
  rs := (public.qr_operator_reserve_video('sewing',p1,t1,NULL,'video/mp4',3)->>'reservationId')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(tailor,rs,'qr-evidence-video/v1/'||rs||'.mp4','video/mp4',3,'fx',repeat('a',64));
  PERFORM pg_temp.assert(public.qr_customer_get(p1) IS NULL,'attestation alone stays private');
  PERFORM pg_temp.assert(public.qr_customer_get(NULL,t1) = '{"kind":"tailor","requiresProductQr":true,"tailor":null}', 'stock QR only prompts, internal avatar is not consent');
  PERFORM pg_temp.assert(public.qr_customer_get(p1,t1) IS NULL,'tailor cannot expose unpublished product');
  PERFORM pg_temp.assert(public.qr_customer_get(NULL,unknown_token) IS NULL AND public.qr_customer_get(unknown_token) IS NULL AND public.qr_customer_get(t1) IS NULL AND public.qr_customer_get(NULL,p1) IS NULL AND public.qr_customer_get() IS NULL,'wrong type, missing and unknown tokens');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(owner_id);
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_publish(%L)',p1),'P0001','QR_PUBLICATION_PROOF_REQUIRED');
  PERFORM pg_temp.actor(tailor);
  PERFORM public.qr_operator_finalize(rs);
  PERFORM pg_temp.actor(owner_id);
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_publish(%L)',p1),'P0001','QR_PUBLICATION_PROOF_REQUIRED');
  PERFORM pg_temp.actor(finisher);
  rf := (public.qr_operator_reserve_video('finishing',p1,t1,2000000163,'video/webm',3)->>'reservationId')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(finisher,rf,'qr-evidence-video/v1/'||rf||'.webm','video/webm',3,'fx',repeat('b',64));
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(owner_id);
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_publish(%L)',p1),'P0001','QR_PUBLICATION_PROOF_REQUIRED');
  PERFORM pg_temp.actor(finisher);
  PERFORM public.qr_operator_finalize(rf);
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.assert(public.qr_customer_get(p1) IS NULL,'two verified finalized stages do not auto-publish');
  RESET ROLE;
  SELECT attested_at + interval '2184 hours' INTO exp_s FROM public.qr_operator_video_reservations WHERE reservation_id=rs;
  SELECT attested_at + interval '2184 hours' INTO exp_f FROM public.qr_operator_video_reservations WHERE reservation_id=rf;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(owner_id);
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_publish(%L)',p2),'P0001','QR_PUBLICATION_PROOF_REQUIRED');
  PERFORM pg_temp.assert(public.qr_customer_publish(p1) AND public.qr_customer_publish(p1),'explicit publish and exact retry');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  published := public.qr_customer_get(p1);
  expected := jsonb_build_object('kind','product','product','Fixture shirt','color','Mint','size','S','tailor',NULL,
    'proofs',jsonb_build_array(jsonb_build_object('stage','sewing','state','published','expiresAt',exp_s,'playback','unavailable'),
                              jsonb_build_object('stage','finishing','state','published','expiresAt',exp_f,'playback','unavailable')));
  PERFORM pg_temp.assert(published = expected,'exact customer field allowlist, two proofs, >90 day retention, no playback or internal values');
  PERFORM pg_temp.assert(public.qr_customer_get(p1,t1) = expected,'correct pair gives exactly the same projection');
  PERFORM pg_temp.assert(public.qr_customer_get(p1,t2) IS NULL AND public.qr_customer_get(p2,t1) IS NULL
    AND public.qr_customer_get(p2) IS NULL AND public.qr_customer_get(p1,unknown_token) IS NULL,'wrong tailor, same-WO sibling, unknown pair fail closed');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(tailor);
  PERFORM public.qr_customer_tailor_display_set(t1,'Needle Artist','hijau');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  expected := jsonb_set(expected,'{tailor}','{"alias":"Needle Artist","avatarKey":"hijau"}');
  PERFORM pg_temp.assert(public.qr_customer_get(p1) = expected AND public.qr_customer_get(NULL,t1) =
    '{"kind":"tailor","requiresProductQr":true,"tailor":{"alias":"Needle Artist","avatarKey":"hijau"}}','optional consented display without a list');
  RESET ROLE;
  UPDATE public.register_penjahit SET status='Nonaktif' WHERE id=2000000161;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.assert(public.qr_customer_get(NULL,t1) IS NULL AND public.qr_customer_get(p1,t1) IS NULL
    AND public.qr_customer_get(p1)->'tailor' = 'null','inactive tailor no longer has public identity; product proof remains');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(tailor);
  PERFORM public.qr_customer_tailor_display_set(t1,NULL,NULL);
  RESET ROLE;
  UPDATE public.register_penjahit SET status='Aktif' WHERE id=2000000161;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.assert(public.qr_customer_get(p1)->'tailor' = 'null','withdrawal persists after staff reactivation');
  RESET ROLE;
  RAISE NOTICE 'QR_PUBLICATION_PASS staff/ACL, release hold, two verified finalized proofs, exact item/pair, consent and whitelist';

  -- The real writer assigned expiresAt above; exercise read deadline with synthetic
  -- elapsed time fixtures at exactly statement time, and on either side.
  UPDATE public.qr_customer_publications SET sewing_expires_at=statement_timestamp(),
    finishing_expires_at=statement_timestamp()+interval '1 second' WHERE product_token=p1;
  SET LOCAL ROLE service_role;
  published := public.qr_customer_get(p1);
  PERFORM pg_temp.assert(published#>>'{proofs,0,state}' = 'expired' AND published#>>'{proofs,1,state}' = 'published','independent expiry at exact boundary');
  RESET ROLE;
  UPDATE public.qr_customer_publications SET finishing_expires_at=statement_timestamp()-interval '1 second' WHERE product_token=p1;
  SET LOCAL ROLE service_role;
  published := public.qr_customer_get(p1);
  PERFORM pg_temp.assert(published#>>'{proofs,0,state}' = 'expired' AND published#>>'{proofs,1,state}' = 'expired'
    AND published->>'product' = 'Fixture shirt','both expired without hiding approved item details');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.actor(owner_id);
  PERFORM pg_temp.assert(public.qr_customer_revoke(p1) AND public.qr_customer_revoke(p1),'revoke and retry');
  PERFORM pg_temp.denied(format('SELECT public.qr_customer_publish(%L)',p1),'P0001','QR_PUBLICATION_REVOKED');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.assert(public.qr_customer_get(p1) IS NULL AND public.qr_customer_get(p1,t1) IS NULL,'revoked item hidden through both modes');
  RESET ROLE;
  PERFORM pg_temp.assert((SELECT count(*)=2 FROM public.qr_operator_video_reservations WHERE product_token=p1 AND attested_at IS NOT NULL)
    AND (SELECT count(*)=2 FROM public.qr_piece_stage_events WHERE product_token=p1),'revocation leaves both attested reservations and production events intact');
  RAISE NOTICE 'QR_PUBLICATION_PASS >90 day deadline, independent exact expiry, terminal replay-safe revocation, evidence preserved';
END $$;
ROLLBACK;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.qr_customer_publications) OR EXISTS (SELECT FROM public.qr_customer_tailor_displays)
     OR EXISTS (SELECT FROM public.production_orders WHERE id='qr_pub_fixture')
     OR EXISTS (SELECT FROM auth.users WHERE id='f0900000-0000-4000-8000-000000000001')
     OR public.qr_operator_activation_ready() IS NOT FALSE
  THEN RAISE EXCEPTION 'Customer QR rollback leaked fixture rows or gate'; END IF;
  RAISE NOTICE 'QR_PUBLICATION_PASS rollback and release hold restored';
END $$;
