-- Disposable QR fixture only. First run evidence (-v bootstrap=true), then
-- finalization and publication rehearsals. Reuse -v installed=true on reruns.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'qr_operator_fixture' THEN RAISE EXCEPTION 'Requires disposable qr_operator_fixture'; END IF;
END $$;
\if :{?installed}
\else
\ir ../supabase/migrations/2026-12-08-qr-publication-playback.sql
\endif
BEGIN;
SET LOCAL ROLE supabase_admin;
\ir ../supabase/migrations/20261228210000_qr_customer_auto_publish.sql
RESET ROLE;
CREATE FUNCTION pg_temp.check_playback(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'QR_PLAYBACK_FAIL: %',label; END IF;
END $$;
CREATE FUNCTION pg_temp.denied(stmt text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  BEGIN EXECUTE stmt;
  EXCEPTION WHEN insufficient_privilege THEN RETURN;
  END;
  RAISE EXCEPTION 'Expected denial: %',stmt;
END $$;

INSERT INTO auth.users(id) VALUES
 ('f0910000-0000-4000-8000-000000000001'),('f0910000-0000-4000-8000-000000000002'),('f0910000-0000-4000-8000-000000000003');
INSERT INTO public.profiles(id,username,role,orang_id) VALUES
 ('f0910000-0000-4000-8000-000000000001','qr_play_owner','owner',NULL),
 ('f0910000-0000-4000-8000-000000000002','qr_play_tailor','staff',2000000171),
 ('f0910000-0000-4000-8000-000000000003','qr_play_finisher','staff',2000000173);
INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi,tanggal_mulai_bekerja) VALUES
 (2000000171,'Private tailor','Aktif','Penjahit','2018-01-01'),
 (2000000172,'Unrelated tailor','Aktif','Penjahit','2018-01-01'),
 (2000000173,'Private finisher','Aktif','Finishing','2018-01-03');
INSERT INTO public.production_orders(id,product_note,product,status,lifecycle_stage,marker_gelar) VALUES
 ('qr_play_fixture','PO/PRIVATE/002','Fixture shirt','PULLED','CUTTING',
  '{"picId":"2000000171","date":"2026-12-08","rows":[{"color":"Mint","panjangPerGelar":2,"jumlahGelar":1}]}');
INSERT INTO public.production_order_variations(id,production_order_id,color,size,planned_quantity) VALUES
 ('f0910000-0000-4000-9000-000000000001','qr_play_fixture','Mint','S',2);
INSERT INTO public.work_orders(id,source_order_id,source_variation_id,prod_status,invoice_status,work_code) VALUES
 ('qr_play_wo','qr_play_fixture','f0910000-0000-4000-9000-000000000001','NEW','NONE','PRIVATE-WORK');
INSERT INTO public.cutting_records(id,work_order_id,total_cutting,locked,input_at,execution_date,evidence_path,execution_pic,planned_quantity)
 VALUES ('qr_play_cut','qr_play_wo',2,true,now(),current_date,'private/cutting','Private cutting PIC',2);
INSERT INTO public.production_order_prices(id,production_order_id,total_per_piece)
 VALUES ('f0910000-0000-4000-a000-000000000001','qr_play_fixture',8);
INSERT INTO public.production_order_price_components(id,order_price_id,component_key,label,amount_per_piece,sort_order)
 SELECT gen_random_uuid(),'f0910000-0000-4000-a000-000000000001',key,key,1,n
 FROM unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing'])
 WITH ORDINALITY AS k(key,n);
INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES
 ('f0910000-0000-4000-8000-000000000002','sewing'),('f0910000-0000-4000-8000-000000000003','finishing');

DO $$
DECLARE
  owner_id constant uuid := 'f0910000-0000-4000-8000-000000000001';
  tailor constant uuid := 'f0910000-0000-4000-8000-000000000002';
  finisher constant uuid := 'f0910000-0000-4000-8000-000000000003';
  p uuid; sibling uuid; t uuid; unrelated uuid; rs uuid; rf uuid;
  role_name text; result jsonb; original_deadline timestamptz; original_gate text;
BEGIN
  SELECT pg_get_functiondef('public.qr_operator_activation_ready()'::regprocedure) INTO original_gate;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    EXECUTE format('SET LOCAL ROLE %I',role_name);
    PERFORM pg_temp.denied('SELECT public.qr_customer_video_private(NULL,NULL)');
    PERFORM pg_temp.denied('SELECT public.qr_customer_lookup_private(NULL,NULL)');
    RESET ROLE;
  END LOOP;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.denied('SELECT * FROM public.qr_operator_video_reservations');
  PERFORM pg_temp.denied('SELECT * FROM public.qr_customer_publications');
  RESET ROLE;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  t := (public.qr_tailor_label(2000000171,'jingga',true)->>'token')::uuid;
  unrelated := (public.qr_tailor_label(2000000172,'biru',true)->>'token')::uuid;
  PERFORM public.qr_product_labels_issue('qr_play_fixture');
  p := (public.qr_product_labels_get('qr_play_fixture')#>>'{labels,0,token}')::uuid;
  sibling := (public.qr_product_labels_get('qr_play_fixture')#>>'{labels,1,token}')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_playback(public.qr_customer_lookup_private(NULL,t) IS NULL,'held tailor');
  RESET ROLE;
  EXECUTE 'CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
           LANGUAGE sql STABLE SET search_path = pg_catalog AS ''SELECT true''';
  INSERT INTO public.qr_operator_batch_approvals(order_id,batch_issued_at)
   SELECT order_id,issued_at FROM public.qr_product_batches WHERE order_id='qr_play_fixture';

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',tailor::text,true);
  rs := (public.qr_operator_reserve_video('sewing',p,t,NULL,'video/mp4',3)->>'reservationId')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(tailor,rs,'qr-evidence-video/v1/'||rs||'.mp4','video/mp4',3,'etag_s',repeat('a',64));
  PERFORM pg_temp.check_playback(public.qr_customer_video_private(p,'sewing') IS NULL,'unfinalized attestation not playable');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_operator_finalize(rs);
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_playback(public.qr_customer_video_private(p,'sewing') IS NULL
    AND public.qr_customer_lookup_private(p,t) IS NULL,'Sewing alone stays unpublished');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',finisher::text,true);
  rf := (public.qr_operator_reserve_video('finishing',p,t,2000000173,'video/webm',4)->>'reservationId')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(finisher,rf,'qr-evidence-video/v1/'||rf||'.webm','video/webm',4,'etag_f',repeat('b',64));
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_operator_finalize(rf);
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_playback(public.qr_customer_video_private(p,'finishing')->>'reservationId' = rf::text
    AND public.qr_customer_lookup_private(p,t)#>>'{media,sewing,reservationId}' = rs::text,
    'both verified clips resolve immediately after staff Finishing');
  RESET ROLE;
  SELECT sewing_expires_at INTO original_deadline FROM public.qr_customer_publications WHERE product_token=p;

  SET LOCAL ROLE service_role;
  result := public.qr_customer_video_private(p,'sewing');
  PERFORM pg_temp.check_playback(result = jsonb_build_object('actorId',tailor,'reservationId',rs,
    'objectKey','qr-evidence-video/v1/'||rs||'.mp4','contentType','video/mp4','sizeBytes',3,'state','attested',
    'etag','etag_s','sha256',repeat('a',64),'expiresAt',original_deadline),'exact sewing receipt and deadline');
  result := public.qr_customer_lookup_private(p,t);
  PERFORM pg_temp.check_playback(result->'projection' = public.qr_customer_get(p,t)
    AND result#>>'{media,sewing,reservationId}' = rs::text AND result#>>'{media,finishing,reservationId}' = rf::text
    AND result#>>'{media,finishing,actorId}' = finisher::text AND result#>>'{media,finishing,contentType}' = 'video/webm',
    'projection preserved with isolated per-stage identity');
  PERFORM pg_temp.check_playback(public.qr_customer_lookup_private(NULL,t)->'media' = '{}'::jsonb
    AND public.qr_customer_lookup_private(p,unrelated) IS NULL AND public.qr_customer_lookup_private(t,NULL) IS NULL
    AND public.qr_customer_video_private(sibling,'sewing') IS NULL AND public.qr_customer_video_private(p,'cutting') IS NULL
    AND public.qr_customer_video_private(p,NULL) IS NULL AND public.qr_customer_video_private(NULL,'sewing') IS NULL,'tailor only, wrong pair, wrong type, sibling, invalid input');
  RESET ROLE;
  RAISE NOTICE 'QR_PLAYBACK_PASS role ACL, no table access, Sewing private, Finishing auto-published, independent receipts, legacy projection, typed scope';

  UPDATE public.qr_customer_publications SET sewing_expires_at=statement_timestamp(), finishing_expires_at=statement_timestamp()+interval '1 minute' WHERE product_token=p;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_playback(public.qr_customer_video_private(p,'sewing') IS NULL
    AND public.qr_customer_lookup_private(p,t)#>'{media,sewing}' = 'null'::jsonb
    AND public.qr_customer_video_private(p,'finishing') IS NOT NULL,'deadline equality disables only expired proof');
  RESET ROLE;
  UPDATE public.qr_customer_publications SET sewing_expires_at=original_deadline+interval '1 day', sewing_reservation_id=rf, finishing_reservation_id=rs WHERE product_token=p;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_playback(public.qr_customer_video_private(p,'sewing') IS NULL
    AND public.qr_customer_video_private(p,'finishing') IS NULL,'cross-stage reservation replay denied');
  RESET ROLE;
  UPDATE public.qr_customer_publications SET sewing_reservation_id=rs, finishing_reservation_id=rf WHERE product_token=p;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_playback((public.qr_customer_video_private(p,'sewing')->>'expiresAt')::timestamptz = original_deadline,
    'publication cannot extend attested retention');
  RESET ROLE;
  EXECUTE original_gate;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_playback(public.qr_customer_video_private(p,'sewing') IS NULL AND public.qr_customer_lookup_private(p,t) IS NULL,'gate held even with active publication');
  RESET ROLE;
  EXECUTE 'CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
           LANGUAGE sql STABLE SET search_path = pg_catalog AS ''SELECT true''';
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM pg_temp.check_playback(public.qr_customer_revoke(p),'Owner revokes');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_playback(public.qr_customer_video_private(p,'sewing') IS NULL AND public.qr_customer_video_private(p,'finishing') IS NULL
    AND public.qr_customer_lookup_private(p,t) IS NULL,'revoked publication is hidden');
  RESET ROLE;
  RAISE NOTICE 'QR_PLAYBACK_PASS expiry equality, retention ceiling, stage binding, held and revoked';
END $$;
ROLLBACK;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.qr_customer_publications)
     OR EXISTS (SELECT FROM public.production_orders WHERE id='qr_play_fixture')
     OR EXISTS (SELECT FROM auth.users WHERE id='f0910000-0000-4000-8000-000000000001')
     OR public.qr_operator_activation_ready() IS NOT FALSE
  THEN RAISE EXCEPTION 'Customer QR playback rollback leaked fixture rows or gate'; END IF;
  RAISE NOTICE 'QR_PLAYBACK_PASS rollback and release hold restored';
END $$;
