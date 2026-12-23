-- Disposable QR fixture only. Run the unchanged evidence, finalization,
-- publication and playback rehearsals in that order first. This rehearsal
-- installs no schema and asserts Sewing -> Finishing directly after Kancing
-- stage removal; every Kancing station entry point must remain rejected.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'qr_operator_fixture' THEN RAISE EXCEPTION 'Requires disposable qr_operator_fixture'; END IF;
END $$;
BEGIN;
CREATE FUNCTION pg_temp.check_qr(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'QR_SEWING_FINISHING_FAIL: %',label; END IF;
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
 ('f0920000-0000-4000-8000-000000000001','qr_sewfin_owner','owner',NULL),
 ('f0920000-0000-4000-8000-000000000002','qr_sewfin_tailor','staff',2000000181),
 ('f0920000-0000-4000-8000-000000000003','qr_sewfin_finisher','staff',2000000183);
INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi,tanggal_mulai_bekerja) VALUES
 (2000000181,'Private tailor','Aktif','Penjahit','2018-01-01'),
 (2000000182,'Unrelated tailor','Aktif','Penjahit','2018-01-01'),
 (2000000183,'Private finisher','Aktif','Finishing','2018-01-03'),
 (2000000184,'Inactive finishing','Nonaktif','Finishing','2018-01-04'),
 (2000000185,'Wrong position','Aktif','Leader','2018-01-05'),
 (2000000186,'  ','Aktif','Finishing','2018-01-06');
INSERT INTO public.production_orders(id,product_note,product,status,lifecycle_stage,marker_gelar) VALUES
 ('qr_sewfin_fixture','PO/PRIVATE/002','Fixture shirt','PULLED','CUTTING',
  '{"picId":"2000000181","date":"2026-12-08","rows":[{"color":"Mint","panjangPerGelar":2,"jumlahGelar":1}]}');
INSERT INTO public.production_order_variations(id,production_order_id,color,size,planned_quantity) VALUES
 ('f0920000-0000-4000-9000-000000000001','qr_sewfin_fixture','Mint','S',2);
INSERT INTO public.work_orders(id,source_order_id,source_variation_id,prod_status,invoice_status,work_code) VALUES
 ('qr_sewfin_wo','qr_sewfin_fixture','f0920000-0000-4000-9000-000000000001','NEW','NONE','PRIVATE-WORK');
INSERT INTO public.cutting_records(id,work_order_id,total_cutting,locked,input_at,execution_date,evidence_path,execution_pic,planned_quantity)
 VALUES ('qr_sewfin_cut','qr_sewfin_wo',2,true,now(),current_date,'private/cutting','Private cutting PIC',2);
INSERT INTO public.production_order_prices(id,production_order_id,total_per_piece)
 VALUES ('f0920000-0000-4000-a000-000000000001','qr_sewfin_fixture',8);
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
  p uuid; sibling uuid; t uuid; unrelated uuid; rs uuid; rf uuid;
  role_name text; result jsonb; original_deadline timestamptz; pair_k text; pair_f text; receipt jsonb; sewing_receipt jsonb;
  pic integer; reserved jsonb; worker jsonb; recorded timestamptz; sewing_recorded timestamptz;
  approve constant text := $sql$INSERT INTO public.qr_operator_batch_approvals(order_id,batch_issued_at)
    SELECT order_id,issued_at FROM public.qr_product_batches WHERE order_id='qr_sewfin_fixture'$sql$;
  manual_insert constant text := $sql$INSERT INTO public.sewing_records(id,work_order_id,qty_selesai)
    VALUES ('SEW-001','qr_sewfin_wo',1)$sql$;
  legacy_insert constant text := $sql$INSERT INTO public.finishing_records(id,work_order_id,qty_finishing)
    VALUES ('FIN-001','qr_sewfin_wo',1)$sql$;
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
  PERFORM public.qr_product_labels_issue('qr_sewfin_fixture');
  p := (public.qr_product_labels_get('qr_sewfin_fixture')#>>'{labels,0,token}')::uuid;
  sibling := (public.qr_product_labels_get('qr_sewfin_fixture')#>>'{labels,1,token}')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.check_qr(public.qr_customer_lookup_private(NULL,t) IS NULL,'held tailor');
  RESET ROLE;
  PERFORM pg_temp.denied(approve,'42501','QR_ACTIVATION_HELD');
  EXECUTE 'CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
           LANGUAGE sql STABLE SET search_path = pg_catalog AS ''SELECT true''';
  EXECUTE manual_insert;
  PERFORM pg_temp.denied(approve,'P0001','QR_BATCH_NOT_ENROLLABLE');
  DELETE FROM public.sewing_records WHERE id='SEW-001';
  EXECUTE legacy_insert;
  PERFORM pg_temp.denied(approve,'P0001','QR_BATCH_NOT_ENROLLABLE');
  DELETE FROM public.finishing_records WHERE id='FIN-001';
  -- Kancing is not an enrollable station anymore.
  PERFORM pg_temp.denied(format('INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES (%L,''kancing'')',finisher),'23514');
  EXECUTE approve;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',finisher::text,true);
  pair_k := format('SELECT public.qr_operator_pair(''kancing'',%L,%L,2000000182)',p,t);
  PERFORM pg_temp.denied(pair_k,'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_reserve_video(''kancing'',%L,%L,2000000182,''video/webm'',8)',p,t),'42501','QR_PAIR_DENIED');
  -- Finishing requires the finalized Sewing predecessor on the same piece.
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000183)',p,t),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_reserve_video(''finishing'',%L,%L,2000000183,''video/webm'',8)',p,t),'42501','QR_PAIR_DENIED');
  PERFORM set_config('request.jwt.claim.sub',tailor::text,true);
  rs := (public.qr_operator_reserve_video('sewing',p,t,NULL,'video/mp4',3)->>'reservationId')::uuid;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(tailor,rs,'qr-evidence-video/v1/'||rs||'.mp4','video/mp4',3,'etag_s',repeat('a',64));
  PERFORM pg_temp.check_qr(public.qr_customer_video_private(p,'sewing') IS NULL,'unfinalized attestation not playable');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  sewing_receipt := public.qr_operator_finalize(rs);
  sewing_recorded := (sewing_receipt->>'recordedAt')::timestamptz;
  PERFORM set_config('request.jwt.claim.sub',finisher::text,true);
  pair_f := format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000183)',p,t);
  PERFORM pg_temp.denied(pair_k,'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000182)',p,t),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000183)',p,unrelated),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000183)',sibling,t),'42501','QR_PAIR_DENIED');
  FOREACH pic IN ARRAY ARRAY[NULL,0,2000000181,2000000184,2000000185,2000000186,9999] LOOP
    PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,%L)',p,t,pic),'42501','QR_PAIR_DENIED');
  END LOOP;
  result := public.qr_operator_pair('finishing',p,t,2000000183);
  PERFORM pg_temp.check_qr(result = '{"orderId":"qr_sewfin_fixture","workOrderId":"qr_sewfin_wo","variationId":"f0920000-0000-4000-9000-000000000001","serial":"PO/PRIVATE/002-001","stage":"finishing","tailorId":2000000181,"tailorCode":"PNJ-2000000181","finishingPicId":2000000183}'::jsonb,'exact pair contract');
  reserved := public.qr_operator_reserve_video('finishing',p,t,2000000183,'video/webm',8);
  rf := (reserved->>'reservationId')::uuid;
  PERFORM pg_temp.check_qr(reserved = jsonb_build_object('reservationId',rf,'contentType','video/webm','sizeBytes',8,'expiresAt',reserved->'expiresAt','state','pending')
    AND reserved->>'expiresAt' IS NOT NULL AND reserved = public.qr_operator_reserve_video('finishing',p,t,2000000183,'video/webm',8),'exact reservation contract and replay');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_reserve_video(''finishing'',%L,%L,2000000183,''video/mp4'',8)',p,t),'23505','QR_RESERVATION_CONFLICT');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_finalize(%L)',rf),'P0001','QR_ATTESTATION_REQUIRED');
  PERFORM pg_temp.denied('SELECT public.qr_evidence_video_attest(NULL,NULL,NULL,NULL,NULL,NULL,NULL)');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  worker := public.qr_evidence_video_authorize_upload(finisher,rf);
  PERFORM pg_temp.check_qr(worker = jsonb_build_object('actorId',finisher,'reservationId',rf,'objectKey','qr-evidence-video/v1/'||rf||'.webm','contentType','video/webm','sizeBytes',8,'state','pending','etag',NULL,'sha256',NULL),'exact Worker contract');
  PERFORM pg_temp.check_qr(public.qr_evidence_video_authorize_upload(tailor,rf) IS NULL,'reservation actor binding');
  PERFORM pg_temp.denied(format('SELECT public.qr_evidence_video_attest(%L,%L,''arbitrary/key'',''video/webm'',8,''finishing_etag'',repeat(''c'',64))',finisher,rf),'22023','QR_INVALID_ATTESTATION');
  worker := public.qr_evidence_video_attest(finisher,rf,worker->>'objectKey','video/webm',8,'etag_f',repeat('b',64));
  PERFORM pg_temp.check_qr(worker->>'state'='attested' AND worker = public.qr_evidence_video_attest(finisher,rf,worker->>'objectKey','video/webm',8,'etag_f',repeat('b',64)),'exact attestation replay');
  PERFORM pg_temp.denied(format('SELECT public.qr_evidence_video_attest(%L,%L,%L,''video/webm'',8,''changed_etag'',repeat(''c'',64))',finisher,rf,worker->>'objectKey'),'23505','QR_ATTESTATION_CONFLICT');
  RESET ROLE;
  PERFORM pg_temp.check_qr(NOT EXISTS (SELECT FROM public.finishing_records WHERE work_order_id='qr_sewfin_wo')
    AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events WHERE stage='finishing'),'attestation alone has no business side effects');
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.denied(pair_f,'42501','QR_PAIR_DENIED');
  RESET ROLE;
  UPDATE public.register_penjahit SET status='Nonaktif' WHERE id=2000000183;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_finalize(%L)',rf),'42501','QR_FINALIZE_DENIED');
  RESET ROLE;
  UPDATE public.register_penjahit SET status='Aktif' WHERE id=2000000183;
  EXECUTE format('ALTER TABLE public.finishing_records ADD CONSTRAINT rehearsal_late_failure CHECK(id <> %L)','QR-'||rf);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_finalize(%L)',rf),'23514');
  RESET ROLE;
  PERFORM pg_temp.check_qr(NOT EXISTS (SELECT FROM public.finishing_records WHERE id='QR-'||rf)
    AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events WHERE reservation_id=rf),'failed projection rolls back event');
  ALTER TABLE public.finishing_records DROP CONSTRAINT rehearsal_late_failure;
  SET LOCAL ROLE authenticated;
  receipt := public.qr_operator_finalize(rf);
  recorded := (receipt->>'recordedAt')::timestamptz;
  PERFORM pg_temp.check_qr(receipt->>'recordedAt' IS NOT NULL AND receipt = result || jsonb_build_object('reservationId',rf,'actorId',finisher,
    'recordedAt',receipt->'recordedAt','projectionId','QR-'||rf,'quantity',1) AND receipt = public.qr_operator_finalize(rf),'exact finalized receipt and replay');
  PERFORM pg_temp.denied(pair_f,'42501','QR_PAIR_DENIED');
  PERFORM set_config('request.jwt.claim.sub',tailor::text,true);
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_finalize(%L)',rf),'42501','QR_FINALIZE_DENIED');
  PERFORM set_config('request.jwt.claim.sub',finisher::text,true);
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000183)',p,unrelated),'42501','QR_PAIR_DENIED');
  PERFORM pg_temp.denied(format('SELECT public.qr_operator_pair(''finishing'',%L,%L,2000000183)',sibling,t),'42501','QR_PAIR_DENIED');
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM pg_temp.check_qr(public.qr_customer_publish(p),'Owner explicitly publishes');
  RESET ROLE;
  SELECT sewing_expires_at INTO original_deadline FROM public.qr_customer_publications WHERE product_token=p;

  SET LOCAL ROLE service_role;
  result := public.qr_customer_video_private(p,'sewing');
  PERFORM pg_temp.check_qr(result = jsonb_build_object('actorId',tailor,'reservationId',rs,
    'objectKey','qr-evidence-video/v1/'||rs||'.mp4','contentType','video/mp4','sizeBytes',3,'state','attested',
    'etag','etag_s','sha256',repeat('a',64),'expiresAt',original_deadline),'exact sewing receipt and deadline');
  result := public.qr_customer_lookup_private(p,t);
  PERFORM pg_temp.check_qr(result->'projection' = public.qr_customer_get(p,t)
    AND result#>>'{media,sewing,reservationId}' = rs::text AND result#>>'{media,finishing,reservationId}' = rf::text
    AND result#>>'{media,finishing,actorId}' = finisher::text AND result#>>'{media,finishing,contentType}' = 'video/webm',
    'projection preserved with isolated per-stage identity');
  PERFORM pg_temp.check_qr(public.qr_customer_lookup_private(NULL,t)->'media' = '{}'::jsonb
    AND public.qr_customer_lookup_private(p,unrelated) IS NULL AND public.qr_customer_lookup_private(t,NULL) IS NULL
    AND public.qr_customer_video_private(sibling,'sewing') IS NULL AND public.qr_customer_video_private(p,'cutting') IS NULL
    AND public.qr_customer_video_private(p,NULL) IS NULL AND public.qr_customer_video_private(NULL,'sewing') IS NULL,'tailor only, wrong pair, wrong type, sibling, invalid input');
  PERFORM pg_temp.check_qr(jsonb_array_length(result#>'{projection,proofs}')=2
    AND result#>>'{projection,proofs,0,stage}'='sewing' AND result#>>'{projection,proofs,1,stage}'='finishing'
    AND NOT (result->'media' ? 'kancing') AND public.qr_customer_video_private(p,'kancing') IS NULL,
    'Sewing and Finishing only; Kancing is absent from customer proof, metadata and playback');
  RESET ROLE;
  RAISE NOTICE 'QR_SEWING_FINISHING_PASS two-stage order, pair/PIC/role checks, exact attest/finalize receipts and replays, atomic failure, customer isolation';

  DELETE FROM public.qr_operator_station_grants WHERE actor_id=finisher AND station='finishing';
  DELETE FROM public.qr_operator_batch_approvals WHERE order_id='qr_sewfin_fixture';
  FOREACH role_name IN ARRAY ARRAY['authenticated','service_role'] LOOP
    EXECUTE format('SET LOCAL ROLE %I',role_name);
    PERFORM pg_temp.denied(manual_insert,'42501','QR_ENROLLED_WRITE_DENIED');
    PERFORM pg_temp.denied(format('UPDATE public.finishing_records SET qty_finishing=2 WHERE id=%L','QR-'||rf),'42501','QR_ENROLLED_WRITE_DENIED');
    PERFORM pg_temp.denied(format('DELETE FROM public.finishing_records WHERE id=%L','QR-'||rf),'42501','QR_ENROLLED_WRITE_DENIED');
    PERFORM pg_temp.denied(format('UPDATE public.sewing_records SET qty_selesai=2 WHERE id=%L','QR-'||rs),'42501','QR_ENROLLED_WRITE_DENIED');
    PERFORM pg_temp.denied(format('DELETE FROM public.sewing_records WHERE id=%L','QR-'||rs),'42501','QR_ENROLLED_WRITE_DENIED');
    PERFORM pg_temp.denied('TRUNCATE public.finishing_records','42501','QR_ENROLLED_TRUNCATE_DENIED');
    PERFORM pg_temp.denied('TRUNCATE public.sewing_records','42501','QR_ENROLLED_TRUNCATE_DENIED');
    PERFORM pg_temp.denied('SELECT * FROM public.qr_operator_video_reservations');
    RESET ROLE;
  END LOOP;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',finisher::text,true);
  PERFORM pg_temp.check_qr(public.qr_operator_finalize(rf)=receipt,'same actor exact retry after station and batch revocation');
  PERFORM pg_temp.denied('CREATE TRIGGER override_qr BEFORE INSERT ON public.finishing_records FOR EACH ROW EXECUTE FUNCTION public.qr_operator_guard_legacy()');
  PERFORM pg_temp.denied(format('UPDATE public.finishing_records SET id=%L WHERE id=%L','QR-spoof','QR-'||rf),'42501','QR_ENROLLED_WRITE_DENIED');
  RESET ROLE;
  SET LOCAL ROLE anon;
  PERFORM pg_temp.denied(pair_k);
  PERFORM pg_temp.denied(manual_insert);
  PERFORM pg_temp.denied('SELECT * FROM public.qr_operator_video_reservations');
  RESET ROLE;
  PERFORM pg_temp.check_qr(
    (SELECT count(*)=1 AND sum(qty_selesai)=1 FROM public.sewing_records WHERE work_order_id='qr_sewfin_wo')
    AND EXISTS (SELECT FROM public.sewing_records WHERE id='QR-'||rs AND pic_penjahit='Private tailor' AND work_code='PRIVATE-WORK'
      AND input_by=tailor::text AND input_at=sewing_recorded AND tgl_laporan=(sewing_recorded AT TIME ZONE 'Asia/Jakarta')::date
      AND image_name IS NULL)
    AND (SELECT count(*)=1 AND sum(qty_finishing)=1 FROM public.finishing_records WHERE work_order_id='qr_sewfin_wo')
    AND EXISTS (SELECT FROM public.finishing_records WHERE id='QR-'||rf AND pic_finishing='Private finisher'
      AND input_by=finisher::text AND tgl_import=(recorded AT TIME ZONE 'Asia/Jakarta')::date
      AND source='qr' AND sync_status='OK' AND image_name IS NULL)
    AND EXISTS (SELECT FROM public.qr_piece_stage_events WHERE product_token=p AND stage='finishing' AND reservation_id=rf
      AND recorder_id=finisher AND sewing_tailor_id=2000000181 AND sewing_tailor_code='PNJ-2000000181'
      AND tailor_code IS NULL AND finishing_pic_id=2000000183 AND finalize_receipt=receipt)
    AND (SELECT array_agg(stage ORDER BY recorded_at) FROM public.qr_piece_stage_events WHERE product_token=p)=ARRAY['sewing','finishing']
    AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events WHERE product_token=sibling)
    AND EXISTS (SELECT FROM public.work_orders WHERE id='qr_sewfin_wo' AND prod_status='NEW' AND invoice_status='NONE')
    AND EXISTS (SELECT FROM public.production_orders WHERE id='qr_sewfin_fixture' AND lifecycle_stage='CUTTING' AND status='PULLED'),
    'one qty=1 per stage, no media pointer, statuses preserved');
  RAISE NOTICE 'QR_SEWING_FINISHING_PASS direct enrolled writes, move, truncate, trigger DDL and spoofed IDs denied';
END $$;
ROLLBACK;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.qr_customer_publications)
     OR EXISTS (SELECT FROM public.qr_operator_station_grants)
     OR EXISTS (SELECT FROM public.qr_operator_batch_approvals)
     OR EXISTS (SELECT FROM public.qr_operator_enrolled_orders)
     OR EXISTS (SELECT FROM public.qr_operator_video_reservations)
     OR EXISTS (SELECT FROM public.qr_piece_stage_events)
     OR EXISTS (SELECT FROM public.sewing_records WHERE work_order_id='qr_sewfin_wo')
     OR EXISTS (SELECT FROM public.finishing_records WHERE work_order_id='qr_sewfin_wo')
     OR EXISTS (SELECT FROM public.production_orders WHERE id='qr_sewfin_fixture')
     OR EXISTS (SELECT FROM auth.users WHERE id='f0920000-0000-4000-8000-000000000001')
     OR public.qr_operator_activation_ready() IS NOT FALSE
  THEN RAISE EXCEPTION 'QR Sewing-Finishing rollback leaked fixture rows or gate'; END IF;
  RAISE NOTICE 'QR_SEWING_FINISHING_PASS rollback and release hold restored';
END $$;
