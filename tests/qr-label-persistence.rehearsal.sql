-- Run with psql -X -v ON_ERROR_STOP=1 -f tests/qr-label-persistence.rehearsal.sql
-- after installing the migration in a DISPOSABLE clone. Requires fixture-admin SQL
-- and the Supabase anon/authenticated roles; no real user, order or asset is used.
BEGIN;

INSERT INTO auth.users (id) VALUES
  ('f07b0000-0000-4000-8000-000000000001'),
  ('f07b0000-0000-4000-8000-000000000002');
INSERT INTO public.profiles (id,username,display_name,role) VALUES
  ('f07b0000-0000-4000-8000-000000000001','qr_rollback_owner','QR rehearsal owner','owner'),
  ('f07b0000-0000-4000-8000-000000000002','qr_rollback_staff','QR rehearsal staff','staff');
INSERT INTO public.register_penjahit(id,pic_penjahit,posisi,status,tanggal_mulai_bekerja)
VALUES (2000000098,'QR rehearsal tailor','Penjahit','Aktif','2025-02-15'),
       (2000000099,'QR rehearsal finishing','Finishing','Aktif',NULL);
INSERT INTO public.production_orders(id,product_note,product,lifecycle_stage,production_date) VALUES
  ('qr_rollback_a','PO/QR-A/2612/P001/B00/G0005','QR fixture A','CUTTING',current_date),
  ('qr_rollback_b','PO/QR-B/2612/P001/B00/G0005','QR fixture B','PREPARE',current_date);
INSERT INTO public.production_order_variations(id,production_order_id,color,size,planned_quantity) VALUES
  ('f07b0000-0000-4000-9000-000000000001','qr_rollback_a','Mint','S',2),
  ('f07b0000-0000-4000-9000-000000000002','qr_rollback_a','Mint','M',1),
  ('f07b0000-0000-4000-9000-000000000003','qr_rollback_b','Pink','S',1);
INSERT INTO public.work_orders(id,source_order_id,source_variation_id) VALUES
  ('qr_rollback_wa1','qr_rollback_a','f07b0000-0000-4000-9000-000000000001'),
  ('qr_rollback_wa2','qr_rollback_a','f07b0000-0000-4000-9000-000000000002'),
  ('qr_rollback_wb1','qr_rollback_b','f07b0000-0000-4000-9000-000000000003');

SET LOCAL ROLE anon;
DO $$BEGIN
  BEGIN
    PERFORM public.qr_product_labels_get('qr_rollback_a');
    RAISE EXCEPTION 'anonymous RPC call passed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM token FROM public.qr_tailor_identities;
    RAISE EXCEPTION 'anonymous table read passed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$BEGIN
  BEGIN
    PERFORM public.qr_product_labels_issue('qr_rollback_a');
    RAISE EXCEPTION 'missing claim passed';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'QR_FORBIDDEN' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub','f07b0000-0000-4000-8000-000000000002',true);
  PERFORM set_config('request.jwt.claims','{"sub":"f07b0000-0000-4000-8000-000000000002","role":"authenticated"}',true);
  BEGIN
    PERFORM public.qr_tailor_label(2000000098,'jingga',true);
    RAISE EXCEPTION 'staff label call passed';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'QR_FORBIDDEN' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.qr_product_labels_issue('qr_rollback_a');
    RAISE EXCEPTION 'staff batch call passed';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'QR_FORBIDDEN' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub','f07b0000-0000-4000-8000-000000000001',true);
  PERFORM set_config('request.jwt.claims','{"sub":"f07b0000-0000-4000-8000-000000000001","role":"authenticated"}',true);
  BEGIN
    INSERT INTO public.qr_piece_stage_events(product_token,stage,recorder_id)
    VALUES (gen_random_uuid(),'sewing',gen_random_uuid());
    RAISE EXCEPTION 'unattested stage write passed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.qr_cutting_manifest('qr_rollback_a');
    RAISE EXCEPTION 'private manifest bypass passed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF public.qr_product_labels_get('qr_rollback_a') IS NOT NULL THEN RAISE EXCEPTION 'read issued a batch'; END IF;
  BEGIN
    PERFORM public.qr_product_labels_issue('qr_rollback_b');
    RAISE EXCEPTION 'prepare stage passed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'QR_CUTTING_STAGE_REQUIRED' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.qr_product_labels_issue('qr_rollback_a');
    RAISE EXCEPTION 'incomplete price passed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'ORDER_PRICE_INCOMPLETE' THEN RAISE; END IF;
  END;
END$$;
RESET ROLE;

DO $$DECLARE a jsonb; b jsonb; c jsonb;
BEGIN
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.qr_tailor_label(2000000098,'https://example.invalid/avatar',true);
    RAISE EXCEPTION 'unlisted avatar passed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.qr_tailor_label(2000000099,'jingga',true);
    RAISE EXCEPTION 'finishing PIC accepted as tailor';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'QR_TAILOR_INELIGIBLE' THEN RAISE; END IF;
  END;
  IF (public.qr_tailor_label(2000000098)->>'tailorCode') IS NOT NULL THEN
    RAISE EXCEPTION 'read enrolled a tailor'; END IF;
  a := public.qr_tailor_label(2000000098,'jingga');
  b := public.qr_tailor_label(2000000098,NULL,true);
  c := public.qr_tailor_label(2000000098,'biru',true);
  IF a->>'tailorCode' IS DISTINCT FROM 'PNJ-2000000098' OR a->>'joinDate' IS DISTINCT FROM '2025-02-15'
    OR a->>'token' IS NOT NULL OR b->>'token' IS NULL OR (b->>'token')::uuid IS NULL
    OR c->>'token' IS DISTINCT FROM b->>'token' OR c->>'issuedAt' IS DISTINCT FROM b->>'issuedAt'
    OR c->>'tailorCode' IS DISTINCT FROM b->>'tailorCode' OR c->>'avatarKey' IS DISTINCT FROM 'biru'
  THEN RAISE EXCEPTION 'tailor identity/issue/reprint mismatch'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT FROM public.qr_tailor_identities WHERE token = (c->>'token')::uuid AND issued_by = auth.uid())
    THEN RAISE EXCEPTION 'tailor stock not persisted'; END IF;
END$$;

INSERT INTO public.production_order_prices(id,production_order_id,total_per_piece) VALUES
  ('f07b0000-0000-4000-a000-000000000001','qr_rollback_a',8),
  ('f07b0000-0000-4000-a000-000000000002','qr_rollback_b',8);
INSERT INTO public.production_order_price_components(id,order_price_id,component_key,label,amount_per_piece,sort_order)
SELECT gen_random_uuid(),p.id,k.key,k.key,1,k.n
FROM public.production_order_prices p CROSS JOIN unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing'])
WITH ORDINALITY AS k(key,n)
WHERE p.production_order_id IN ('qr_rollback_a','qr_rollback_b');

DO $$BEGIN
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.qr_product_labels_issue('qr_rollback_a');
    RAISE EXCEPTION 'missing prepare passed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'PREPARATION_NOT_READY' THEN RAISE; END IF;
  END;
  RESET ROLE;
END$$;
UPDATE public.production_orders SET marker_gelar = '{"picId":"2000000098","date":"2026-12-08","rows":[{"color":"Mint","panjangPerGelar":2,"jumlahGelar":1}]}'::jsonb,
  lifecycle_stage = 'CUTTING' WHERE id IN ('qr_rollback_a','qr_rollback_b');
INSERT INTO public.cutting_records(id,work_order_id,total_cutting,locked,input_at,execution_date) VALUES
  ('qr_rollback_ca1','qr_rollback_wa1',1,true,now(),current_date),
  ('qr_rollback_cb1','qr_rollback_wb1',1,true,now(),current_date);

DO $$BEGIN
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.qr_product_labels_issue('qr_rollback_a');
    RAISE EXCEPTION 'partial batch passed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'QR_CUTTING_INCOMPLETE' THEN RAISE; END IF;
  END;
  RESET ROLE;
  INSERT INTO public.cutting_records(id,work_order_id,total_cutting,locked,input_at,execution_date)
  VALUES ('qr_rollback_ca2','qr_rollback_wa2',1,true,now(),current_date);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.qr_product_labels_issue('qr_rollback_a');
    RAISE EXCEPTION 'under-plan batch passed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'QR_CUTTING_INCOMPLETE' THEN RAISE; END IF;
  END;
  RESET ROLE;
  UPDATE public.cutting_records SET total_cutting = 3 WHERE id = 'qr_rollback_ca1';
  INSERT INTO public.cutting_records(id,work_order_id,total_cutting,locked,input_at,execution_date)
  VALUES ('qr_rollback_duplicate','qr_rollback_wa1',3,true,now(),current_date);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.qr_product_labels_issue('qr_rollback_a');
    RAISE EXCEPTION 'duplicate actuals passed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'QR_CUTTING_INCOMPLETE' THEN RAISE; END IF;
  END;
  IF public.qr_product_labels_get('qr_rollback_a') IS NOT NULL OR public.qr_product_labels_get('qr_rollback_b') IS NOT NULL
  THEN RAISE EXCEPTION 'implicit/partial allocation'; END IF;
  RESET ROLE;
  DELETE FROM public.cutting_records WHERE id = 'qr_rollback_duplicate';
  UPDATE public.production_orders SET sampling_bom_snapshot = '{}'::jsonb WHERE id = 'qr_rollback_a';
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.qr_product_labels_issue('qr_rollback_a');
    RAISE EXCEPTION 'sample-backed actual without recorded plan and evidence reference passed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'QR_CUTTING_INCOMPLETE' THEN RAISE; END IF;
  END;
  RESET ROLE;
  UPDATE public.production_orders SET sampling_bom_snapshot = NULL WHERE id = 'qr_rollback_a';
END$$;

DO $$DECLARE a jsonb; b jsonb; first_page jsonb; last_page jsonb; before_change jsonb;
BEGIN
  SET LOCAL ROLE authenticated;
  a := public.qr_product_labels_issue('qr_rollback_a');
  b := public.qr_product_labels_issue('qr_rollback_b');
  IF a->>'quantity' IS DISTINCT FROM '4' OR b->>'quantity' IS DISTINCT FROM '1'
     OR a IS DISTINCT FROM public.qr_product_labels_issue('qr_rollback_a')
  THEN RAISE EXCEPTION 'issue did not use stored Actual Cutting or repeat changed'; END IF;
  first_page := public.qr_product_labels_get('qr_rollback_a',0,2);
  last_page := public.qr_product_labels_get('qr_rollback_a',2,2);
  before_change := public.qr_product_labels_get('qr_rollback_a');
  IF first_page->>'nextAfterSerialNo' IS DISTINCT FROM '2' OR last_page->>'nextAfterSerialNo' IS NOT NULL
    OR first_page#>>'{labels,0,serial}' IS DISTINCT FROM 'PO/QR-A/2612/P001/B00/G0005-001'
    OR first_page#>>'{labels,0,serialNo}' IS DISTINCT FROM '1'
    OR last_page#>>'{labels,1,serialNo}' IS DISTINCT FROM '4'
    OR last_page#>>'{labels,1,variationId}' IS DISTINCT FROM 'f07b0000-0000-4000-9000-000000000002'
    OR public.qr_product_labels_get('qr_rollback_b')#>>'{labels,0,serial}' IS DISTINCT FROM 'PO/QR-B/2612/P001/B00/G0005-001'
    OR before_change IS DISTINCT FROM public.qr_product_labels_get('qr_rollback_a')
  THEN RAISE EXCEPTION 'per-batch serials, pagination or reprint mismatch'; END IF;
  RESET ROLE;
  IF (SELECT count(DISTINCT token) FROM public.qr_product_pieces WHERE order_id IN ('qr_rollback_a','qr_rollback_b')) <> 5 THEN
    RAISE EXCEPTION 'product tokens not persisted or not distinct'; END IF;
  UPDATE public.cutting_records SET total_cutting = 4 WHERE id = 'qr_rollback_ca1';
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.qr_product_labels_issue('qr_rollback_a');
    RAISE EXCEPTION 'reissue after count change unexpectedly permitted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'QR_CUTTING_CHANGED' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.qr_product_labels_get('qr_rollback_a');
    RAISE EXCEPTION 'reprint after count change unexpectedly permitted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'QR_CUTTING_CHANGED' THEN RAISE; END IF;
  END;
  RESET ROLE;
  UPDATE public.cutting_records SET total_cutting = 3 WHERE id = 'qr_rollback_ca1';
  SET LOCAL ROLE authenticated;
  IF before_change IS DISTINCT FROM public.qr_product_labels_get('qr_rollback_a') THEN RAISE EXCEPTION 'changed count renumbered labels'; END IF;
  RESET ROLE;
END$$;

DO $$DECLARE piece uuid; BEGIN
  SELECT token INTO piece FROM public.qr_product_pieces WHERE order_id='qr_rollback_a' AND serial_no=1;
  -- Privileged fixture insert tests the future storage contract, not an operator API.
  INSERT INTO public.qr_piece_stage_events(product_token,stage,recorder_id,tailor_code)
  VALUES (piece,'sewing',auth.uid(),'PNJ-2000000098');
  BEGIN
    INSERT INTO public.qr_piece_stage_events(product_token,stage,recorder_id,tailor_code)
    VALUES (piece,'sewing',auth.uid(),'PNJ-2000000098');
    RAISE EXCEPTION 'duplicate piece stage accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO public.qr_piece_stage_events(product_token,stage,recorder_id,finishing_pic_id)
  VALUES (piece,'finishing',auth.uid(),2000000099);
  DELETE FROM public.register_penjahit WHERE id=2000000098;
  IF NOT EXISTS(SELECT FROM public.qr_tailor_identities WHERE tailor_code='PNJ-2000000098' AND tailor_id IS NULL AND token IS NOT NULL)
  THEN RAISE EXCEPTION 'tailor deletion blocked or recycled QR identity'; END IF;
  INSERT INTO public.register_penjahit(id,pic_penjahit,posisi,status)
  VALUES (2000000098,'Different tailor on reused legacy ID','Penjahit','Aktif');
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.qr_tailor_label(2000000098,'biru',true);
    RAISE EXCEPTION 'a reused legacy ID inherited a retired QR identity';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'QR_TAILOR_CODE_RETIRED' THEN RAISE; END IF;
  END;
  RESET ROLE;
  DELETE FROM public.cutting_records WHERE id IN ('qr_rollback_ca1','qr_rollback_ca2');
  DELETE FROM public.work_orders WHERE source_order_id='qr_rollback_a';
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.qr_product_labels_get('qr_rollback_a');
    RAISE EXCEPTION 'deleted cut reprint unexpectedly permitted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'QR_CUTTING_CHANGED' THEN RAISE; END IF;
  END;
  RESET ROLE;
  DELETE FROM public.production_order_variations WHERE production_order_id='qr_rollback_a';
  DELETE FROM public.production_orders WHERE id='qr_rollback_a';
  IF EXISTS(SELECT FROM public.qr_product_pieces WHERE order_id='qr_rollback_a')
    OR EXISTS(SELECT FROM public.qr_piece_stage_events WHERE product_token=piece)
    OR EXISTS(SELECT FROM public.qr_product_batches WHERE order_id='qr_rollback_a')
  THEN RAISE EXCEPTION 'aggregate delete orphaned QR data'; END IF;
  IF (SELECT count(*) FROM public.qr_product_pieces WHERE order_id='qr_rollback_b') <> 1
  THEN RAISE EXCEPTION 'aggregate delete crossed the order scope'; END IF;
END$$;

ROLLBACK;

DO $$BEGIN
  IF EXISTS(SELECT FROM public.production_orders WHERE id IN ('qr_rollback_a','qr_rollback_b'))
    OR EXISTS(SELECT FROM public.qr_product_batches WHERE order_id IN ('qr_rollback_a','qr_rollback_b'))
    OR EXISTS(SELECT FROM public.qr_tailor_identities WHERE tailor_code='PNJ-2000000098')
    OR EXISTS(SELECT FROM public.profiles WHERE username IN ('qr_rollback_owner','qr_rollback_staff'))
  THEN RAISE EXCEPTION 'fixture leaked past rollback'; END IF;
END$$;
SELECT 'QR_REHEARSAL_PASS: auth_and_acl, tailor_stock, stage_price_prepare_guards, no_backfill_partial_duplicate, persistence_reprint_pagination, changed_count, batch_serials, stage_uniqueness, scoped_cascade, rollback' AS result;
