-- Disposable QR fixture only. First run the unchanged evidence (-v bootstrap=true),
-- finalization, publication and playback rehearsals in that order. Reuse
-- -v installed=true to repeat assertions on an installed Kancing fixture.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'qr_operator_fixture' THEN RAISE EXCEPTION 'Requires disposable qr_operator_fixture'; END IF;
END $$;
\if :{?installed}
\else
CREATE TABLE public.kancing_records (
  id text PRIMARY KEY, work_order_id text NOT NULL, work_code text, pic_kancing text NOT NULL,
  qty_kancing integer NOT NULL CHECK (qty_kancing > 0), tgl_laporan date NOT NULL,
  input_by text, input_at timestamptz NOT NULL DEFAULT now(), image_url text, image_name text
);
\ir ../supabase/migrations/2026-12-09-qr-operator-kancing.sql
\endif
BEGIN;
CREATE FUNCTION pg_temp.check_kancing(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'QR_KANCING_FAIL: %',label; END IF;
END $$;
CREATE FUNCTION pg_temp.denied(stmt text, state text DEFAULT '42501', message text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  BEGIN EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = state AND (message IS NULL OR SQLERRM = message) THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Expected denial: %',stmt;
END $$;

INSERT INTO auth.users(id) VALUES
 ('f0920000-0000-4000-8000-000000000001'),('f0920000-0000-4000-8000-000000000002'),('f0920000-0000-4000-8000-000000000003');
INSERT INTO public.profiles(id,username,role,orang_id) VALUES
 ('f0920000-0000-4000-8000-000000000001','qr_kancing_owner','owner',NULL),
 ('f0920000-0000-4000-8000-000000000002','qr_kancing_tailor','staff',2000000181),
 ('f0920000-0000-4000-8000-000000000003','qr_kancing_finisher','staff',2000000183);
INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi,tanggal_mulai_bekerja) VALUES
 (2000000181,'Private tailor','Aktif','Penjahit','2018-01-01'),
 (2000000182,'Unrelated tailor','Aktif','Penjahit','2018-01-01'),
 (2000000183,'Private finisher','Aktif','Finishing','2018-01-03'),
 (2000000184,'Inactive finishing','Nonaktif','Finishing','2018-01-04'),
 (2000000185,'Wrong position','Aktif','Leader','2018-01-05'),
 (2000000186,'  ','Aktif','Finishing','2018-01-06');
INSERT INTO public.production_orders(id,product_note,product,status,lifecycle_stage,marker_gelar) VALUES
 ('qr_kancing_fixture','PO/PRIVATE/002','Fixture shirt','PULLED','CUTTING',
  '{"picId":"2000000181","date":"2026-12-08","rows":[{"color":"Mint","panjangPerGelar":2,"jumlahGelar":1}]}');
INSERT INTO public.production_order_variations(id,production_order_id,color,size,planned_quantity) VALUES
 ('f0920000-0000-4000-9000-000000000001','qr_kancing_fixture','Mint','S',2);
INSERT INTO public.work_orders(id,source_order_id,source_variation_id,prod_status,invoice_status,work_code) VALUES
 ('qr_kancing_wo','qr_kancing_fixture','f0920000-0000-4000-9000-000000000001','NEW','NONE','PRIVATE-WORK');
INSERT INTO public.cutting_records(id,work_order_id,total_cutting,locked,input_at,execution_date,evidence_path,execution_pic,planned_quantity)
 VALUES ('qr_kancing_cut','qr_kancing_wo',2,true,now(),current_date,'private/cutting','Private cutting PIC',2);
INSERT INTO public.production_order_prices(id,production_order_id,total_per_piece)
 VALUES ('f0920000-0000-4000-a000-000000000001','qr_kancing_fixture',8);
INSERT INTO public.production_order_price_components(id,order_price_id,component_key,label,amount_per_piece,sort_order)
 SELECT gen_random_uuid(),'f0920000-0000-4000-a000-000000000001',key,key,1,n
 FROM unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing'])
 WITH ORDINALITY AS k(key,n);
INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES
 ('f0920000-0000-4000-8000-000000000002','sewing'),('f0920000-0000-4000-8000-000000000003','finishing');

DO $$
DECLARE
  owner_id constant uuid := 'f0920000-0000-4000-8000-000000000001';
  tailor constant uuid := 'f0920000-0000-4000-8000-000000000002';
  finisher constant uuid := 'f0920000-0000-4000-8000-000000000003';
  p uuid; sibling uuid; t uuid; unrelated uuid; rs uuid; rk uuid; rf uuid;
  role_name text; result jsonb; original_deadline timestamptz; pair_k text; pair_f text; receipt jsonb;
  pic integer; reserved jsonb; worker jsonb; recorded timestamptz;
  approve constant text := $sql$INSERT INTO public.qr_operator_batch_approvals(order_id,batch_issued_at)
    SELECT order_id,issued_at FROM public.qr_product_batches WHERE order_id='qr_kancing_fixture'$sql$;
  manual_insert constant text := $sql$INSERT INTO public.kancing_records(id,work_order_id,pic_kancing,qty_kancing,tgl_laporan)
    VALUES ('KC-001','qr_kancing_wo','Manual',1,current_date)$sql$;
  legacy_insert constant text := $sql$INSERT INTO public.kancing_records(id,work_order_id,pic_kancing,qty_kancing,tgl_laporan)
    VALUES ('KC-002','legacy_work','Legacy PIC',5,current_date)$sql$;
BEGIN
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
  t := (public.qr_tailor_label(2000000181,'jingga',true)->>'token')::uuid;
  unrelated := (public.qr_tailor_label(2000000182,'biru',true)->>'token')::uuid;
  PERFORM public.qr_product_labels_issue('qr_kancing_fixture');
  p := (public.qr_product_labels_get('qr_kancing_fixture')#>>'{labels,0,token}')::uuid;
  sibling := (public.qr_product_labels_get('qr_kancing_fixture')#>>'{labels,1,token}')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_kancing(public.qr_customer_lookup_private(NULL,t) IS NULL,'held tailor');
  RESET ROLE;
  PERFORM pg_temp.denied(approve,'42501','QR_ACTIVATION_HELD');
  EXECUTE 'CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
           LANGUAGE sql STABLE SET search_path = pg_catalog AS ''SELECT true''';
  EXECUTE manual_insert;
  PERFORM pg_temp.denied(approve,'P0001','QR_BATCH_NOT_ENROLLABLE');
  DELETE FROM public.kancing_records WHERE id='KC-001';
  EXECUTE legacy_insert;
  INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES (finisher,'kancing');
  EXECUTE approve;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',finisher::text,true);
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''kancing'',%L,%L,2000000182)',p,t),'42501','QR_PAIR_DENIED');
  PERFORM set_config('request.jwt.claim.sub',tailor::text,true);
  rs := (public.qr_operator_reserve_video('sewing',p,t,NULL,'video/mp4',3)->>'reservationId')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(tailor,rs,'qr-evidence-video/v1/'||rs||'.mp4','video/mp4',3,'etag_s',repeat('a',64));
  PERFORM pg_temp.check_kancing(public.qr_customer_video_private(p,'sewing') IS NULL,'unfinalized attestation not playable');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_operator_finalize(rs);
  PERFORM set_config('request.jwt.claim.sub',finisher::text,true);
  pair_k := format('SELECT public.qr_operator_pair(''kancing'',%L,%L,2000000182)',p,t);
  pair_f := format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000183)',p,t);
  PERFORM pg_temp.denied(pair_f,'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''kancing'',%L,%L,2000000183)',p,unrelated),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''kancing'',%L,%L,2000000183)',sibling,t),'42501','QR_PAIR_DENIED');
  FOREACH pic IN ARRAY ARRAY[NULL,0,2000000181,2000000184,2000000185,2000000186,9999] LOOP
    PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''kancing'',%L,%L,%L)',p,t,pic),'42501','QR_PAIR_DENIED');
  END LOOP;
  PERFORM pg_temp.check_kancing(public.qr_operator_pair('kancing',p,t,2000000183)->>'finishingPicId'='2000000183','Finishing employee also Kancing eligible');
  PERFORM set_config('request.jwt.claim.sub',tailor::text,true);
  PERFORM pg_temp.denied(pair_k,'42501','QR_PAIR_DENIED');
  PERFORM set_config('request.jwt.claim.sub',finisher::text,true);
  result := public.qr_operator_pair('kancing',p,t,2000000182);
  PERFORM pg_temp.check_kancing(result = '{"orderId":"qr_kancing_fixture","workOrderId":"qr_kancing_wo","variationId":"f0920000-0000-4000-9000-000000000001","serial":"PO/PRIVATE/002-001","stage":"kancing","tailorId":2000000181,"tailorCode":"PNJ-2000000181","finishingPicId":2000000182}'::jsonb,'exact pair contract');
  reserved := public.qr_operator_reserve_video('kancing',p,t,2000000182,'video/webm',8);
  rk := (reserved->>'reservationId')::uuid;
  PERFORM pg_temp.check_kancing(reserved = jsonb_build_object('reservationId',rk,'contentType','video/webm','sizeBytes',8,'expiresAt',reserved->'expiresAt','state','pending')
    AND reserved->>'expiresAt' IS NOT NULL AND reserved = public.qr_operator_reserve_video('kancing',p,t,2000000182,'video/webm',8),'exact reservation contract and replay');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_reserve_video(''kancing'',%L,%L,2000000183,''video/webm'',8)',p,t),'23505','QR_RESERVATION_CONFLICT');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_finalize(%L)',rk),'P0001','QR_ATTESTATION_REQUIRED');
  PERFORM pg_temp.denied('SELECT public.qr_evidence_video_attest(NULL,NULL,NULL,NULL,NULL,NULL,NULL)');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  worker := public.qr_evidence_video_authorize_upload(finisher,rk);
  PERFORM pg_temp.check_kancing(worker = jsonb_build_object('actorId',finisher,'reservationId',rk,'objectKey','qr-evidence-video/v1/'||rk||'.webm','contentType','video/webm','sizeBytes',8,'state','pending','etag',NULL,'sha256',NULL),'exact Worker contract');
  PERFORM pg_temp.check_kancing(public.qr_evidence_video_authorize_upload(tailor,rk) IS NULL,'reservation actor binding');
  PERFORM pg_temp.denied(format('SELECT public.qr_evidence_video_attest(%L,%L,''arbitrary/key'',''video/webm'',8,''kancing_etag'',repeat(''c'',64))',finisher,rk),'22023','QR_INVALID_ATTESTATION');
  worker := public.qr_evidence_video_attest(finisher,rk,worker->>'objectKey','video/webm',8,'kancing_etag',repeat('c',64));
  PERFORM pg_temp.check_kancing(worker->>'state'='attested' AND worker = public.qr_evidence_video_attest(finisher,rk,worker->>'objectKey','video/webm',8,'kancing_etag',repeat('c',64)),'exact attestation replay');
  PERFORM pg_temp.denied(format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/webm'',8,''changed_etag'',repeat(''c'',64))',finisher,rk,worker->>'objectKey'),'23505','QR_ATTESTATION_CONFLICT');
  RESET ROLE;
  PERFORM pg_temp.check_kancing(NOT EXISTS (SELECT FROM public.kancing_records WHERE work_order_id='qr_kancing_wo')
    AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events WHERE stage='kancing'),'attestation alone has no business side effects');
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.denied(pair_f,'42501','QR_PAIR_DENIED');
  RESET ROLE;
  UPDATE public.register_penjahit SET status='Nonaktif' WHERE id=2000000182;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_finalize(%L)',rk),'42501','QR_FINALIZE_DENIED');
  RESET ROLE;
  UPDATE public.register_penjahit SET status='Aktif' WHERE id=2000000182;
  EXECUTE format('ALTER TABLE public.kancing_records ADD CONSTRAINT rehearsal_late_failure CHECK(id <> %L)','QR-'||rk);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_finalize(%L)',rk),'23514');
  RESET ROLE;
  PERFORM pg_temp.check_kancing(NOT EXISTS (SELECT FROM public.kancing_records WHERE id='QR-'||rk)
    AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events WHERE reservation_id=rk),'failed projection rolls back event');
  ALTER TABLE public.kancing_records DROP CONSTRAINT rehearsal_late_failure;
  SET LOCAL ROLE authenticated;
  receipt := public.qr_operator_finalize(rk);
  recorded := (receipt->>'recordedAt')::timestamptz;
  PERFORM pg_temp.check_kancing(receipt->>'recordedAt' IS NOT NULL AND receipt = result || jsonb_build_object('reservationId',rk,'actorId',finisher,
    'recordedAt',receipt->'recordedAt','projectionId','QR-'||rk,'quantity',1) AND receipt = public.qr_operator_finalize(rk),'exact finalized receipt and replay');
  PERFORM pg_temp.denied(pair_k,'42501','QR_PAIR_DENIED');
  PERFORM set_config('request.jwt.claim.sub',tailor::text,true);
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_finalize(%L)',rk),'42501','QR_FINALIZE_DENIED');
  PERFORM set_config('request.jwt.claim.sub',finisher::text,true);
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000183)',p,unrelated),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000183)',sibling,t),'42501','QR_PAIR_DENIED');
  rf := (public.qr_operator_reserve_video('finishing',p,t,2000000183,'video/webm',4)->>'reservationId')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(finisher,rf,'qr-evidence-video/v1/'||rf||'.webm','video/webm',4,'etag_f',repeat('b',64));
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_operator_finalize(rf);
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_kancing(public.qr_customer_video_private(p,'finishing') IS NULL AND public.qr_customer_lookup_private(p,t) IS NULL,'finalized but unpublished');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM pg_temp.check_kancing(public.qr_customer_publish(p),'Owner explicitly publishes');
  RESET ROLE;
  SELECT sewing_expires_at INTO original_deadline FROM public.qr_customer_publications WHERE product_token=p;

  SET LOCAL ROLE service_role;
  result := public.qr_customer_video_private(p,'sewing');
  PERFORM pg_temp.check_kancing(result = jsonb_build_object('actorId',tailor,'reservationId',rs,
    'objectKey','qr-evidence-video/v1/'||rs||'.mp4','contentType','video/mp4','sizeBytes',3,'state','attested',
    'etag','etag_s','sha256',repeat('a',64),'expiresAt',original_deadline),'exact sewing receipt and deadline');
  result := public.qr_customer_lookup_private(p,t);
  PERFORM pg_temp.check_kancing(result->'projection' = public.qr_customer_get(p,t)
    AND result#>>'{media,sewing,reservationId}' = rs::text AND result#>>'{media,finishing,reservationId}' = rf::text
    AND result#>>'{media,finishing,actorId}' = finisher::text AND result#>>'{media,finishing,contentType}' = 'video/webm',
    'projection preserved with isolated per-stage identity');
  PERFORM pg_temp.check_kancing(public.qr_customer_lookup_private(NULL,t)->'media' = '{}'::jsonb
    AND public.qr_customer_lookup_private(p,unrelated) IS NULL AND public.qr_customer_lookup_private(t,NULL) IS NULL
    AND public.qr_customer_video_private(sibling,'sewing') IS NULL AND public.qr_customer_video_private(p,'cutting') IS NULL
    AND public.qr_customer_video_private(p,NULL) IS NULL AND public.qr_customer_video_private(NULL,'sewing') IS NULL,'tailor only, wrong pair, wrong type, sibling, invalid input');
  PERFORM pg_temp.check_kancing(jsonb_array_length(result#>'{projection,proofs}')=2
    AND result#>>'{projection,proofs,0,stage}'='sewing' AND result#>>'{projection,proofs,1,stage}'='finishing'
    AND NOT (result->'media' ? 'kancing') AND result::text NOT LIKE '%'||rk||'%'
    AND public.qr_customer_video_private(p,'kancing') IS NULL,'Kancing is absent from customer proof, metadata and playback');
  RESET ROLE;
  RAISE NOTICE 'QR_KANCING_PASS same-piece three-stage order, pair/PIC/role checks, exact attest/finalize receipts and replays, atomic failure, customer isolation';

  DELETE FROM public.qr_operator_station_grants WHERE actor_id=finisher AND station='kancing';
  DELETE FROM public.qr_operator_batch_approvals WHERE order_id='qr_kancing_fixture';
  FOREACH role_name IN ARRAY ARRAY['authenticated','service_role'] LOOP
    EXECUTE format('SET LOCAL ROLE %I',role_name);
    PERFORM pg_temp.denied(manual_insert,'42501','QR_ENROLLED_WRITE_DENIED');
    PERFORM pg_temp.denied(format('UPDATE public.kancing_records SET qty_kancing=2 WHERE id=%L','QR-'||rk),'42501','QR_ENROLLED_WRITE_DENIED');
    PERFORM pg_temp.denied(format('DELETE FROM public.kancing_records WHERE id=%L','QR-'||rk),'42501','QR_ENROLLED_WRITE_DENIED');
    PERFORM pg_temp.denied('UPDATE public.kancing_records SET work_order_id=''qr_kancing_wo'' WHERE id=''KC-002''','42501','QR_ENROLLED_WRITE_DENIED');
    PERFORM pg_temp.denied('TRUNCATE public.kancing_records','42501','QR_ENROLLED_TRUNCATE_DENIED');
    PERFORM pg_temp.denied('SELECT * FROM public.qr_operator_video_reservations');
    RESET ROLE;
  END LOOP;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',finisher::text,true);
  PERFORM pg_temp.check_kancing(public.qr_operator_finalize(rk)=receipt,'same actor exact retry after station and batch revocation');
  PERFORM pg_temp.denied('CREATE TRIGGER override_qr BEFORE INSERT ON public.kancing_records FOR EACH ROW EXECUTE FUNCTION public.qr_operator_guard_legacy()');
  PERFORM pg_temp.denied('UPDATE public.kancing_records SET id=''QR-spoof'' WHERE id=''KC-002''','42501','QR_ENROLLED_WRITE_DENIED');
  UPDATE public.kancing_records SET qty_kancing=6 WHERE id='KC-002';
  RESET ROLE;
  SET LOCAL ROLE anon;
  PERFORM pg_temp.denied(pair_k);
  PERFORM pg_temp.denied(manual_insert);
  PERFORM pg_temp.denied('SELECT * FROM public.qr_operator_video_reservations');
  RESET ROLE;
  PERFORM pg_temp.check_kancing(
    (SELECT count(*)=1 AND sum(qty_kancing)=1 FROM public.kancing_records WHERE work_order_id='qr_kancing_wo')
    AND EXISTS (SELECT FROM public.kancing_records WHERE id='QR-'||rk AND pic_kancing='Unrelated tailor' AND work_code='PRIVATE-WORK'
      AND input_by=finisher::text AND input_at=recorded AND tgl_laporan=(recorded AT TIME ZONE 'Asia/Jakarta')::date
      AND image_url IS NULL AND image_name IS NULL)
    AND EXISTS (SELECT FROM public.qr_piece_stage_events WHERE product_token=p AND stage='kancing' AND reservation_id=rk
      AND recorder_id=finisher AND sewing_tailor_id=2000000181 AND sewing_tailor_code='PNJ-2000000181'
      AND tailor_code IS NULL AND finishing_pic_id=2000000182 AND finalize_receipt=receipt)
    AND (SELECT array_agg(stage ORDER BY recorded_at) FROM public.qr_piece_stage_events WHERE product_token=p)=ARRAY['sewing','kancing','finishing']
    AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events WHERE product_token=sibling)
    AND EXISTS (SELECT FROM public.kancing_records WHERE id='KC-002' AND qty_kancing=6)
    AND EXISTS (SELECT FROM public.work_orders WHERE id='qr_kancing_wo' AND prod_status='NEW' AND invoice_status='NONE')
    AND EXISTS (SELECT FROM public.production_orders WHERE id='qr_kancing_fixture' AND lifecycle_stage='CUTTING' AND status='PULLED'),
    'one qty=1 projection/event, no media pointer, historical manual edits and statuses preserved');
  RAISE NOTICE 'QR_KANCING_PASS direct enrolled writes, move, truncate, trigger DDL and spoofed IDs denied; legacy manual work retained';
END $$;
ROLLBACK;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.qr_customer_publications)
     OR EXISTS (SELECT FROM public.qr_operator_station_grants)
     OR EXISTS (SELECT FROM public.qr_operator_batch_approvals)
     OR EXISTS (SELECT FROM public.qr_operator_enrolled_orders)
     OR EXISTS (SELECT FROM public.qr_operator_video_reservations)
     OR EXISTS (SELECT FROM public.qr_piece_stage_events)
     OR EXISTS (SELECT FROM public.kancing_records)
     OR EXISTS (SELECT FROM public.production_orders WHERE id='qr_kancing_fixture')
     OR EXISTS (SELECT FROM auth.users WHERE id='f0920000-0000-4000-8000-000000000001')
     OR public.qr_operator_activation_ready() IS NOT FALSE
  THEN RAISE EXCEPTION 'QR Kancing rollback leaked fixture rows or gate'; END IF;
  RAISE NOTICE 'QR_KANCING_PASS rollback and release hold restored';
END $$;
