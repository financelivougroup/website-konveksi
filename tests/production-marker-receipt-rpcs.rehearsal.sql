-- Rehearsal RPC marker gelar/remnants, material receipt, accessory photos,
-- lifecycle states. Jalankan pada clone/DB lokal; seluruh perubahan di-rollback.
--   psql -X -v ON_ERROR_STOP=1 -U konveksi_local_admin -d konveksi_local \
--        -f tests/production-marker-receipt-rpcs.rehearsal.sql
BEGIN;

INSERT INTO public.production_orders (id, product_note, product, brand, lifecycle_stage, status, production_date)
VALUES
  ('rpc_rehearsal_gelar',  'PO/REH/2612/P001/B00/G9001', 'Rehearsal gelar',  'Cassca', 'PREPARE', 'PULLED', current_date),
  ('rpc_rehearsal_receipt','PO/REH/2612/P001/B00/G9002', 'Rehearsal receipt','Cassca', 'RECEIVE', 'PULLED', current_date),
  ('rpc_rehearsal_locked', 'PO/REH/2612/P001/B00/G9003', 'Rehearsal locked', 'Cassca', 'CUTTING', 'PULLED', current_date);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"04640263-ba8d-4463-81b8-b1e0ae28a4a0","role":"authenticated"}', true);

-- ---------------------------------------------------------------- marker gelar
DO $$
DECLARE v jsonb; saved jsonb; blk jsonb; cme jsonb; marker_black uuid; marker_cme uuid;
BEGIN
  saved := public.production_marker_gelar_save(jsonb_build_object(
    'orderId', 'rpc_rehearsal_gelar',
    'picId', '12',
    'date', '2026-11-12',
    'rows', jsonb_build_array(
      jsonb_build_object('color','Black','workCode','FP00013_BLK','panjangPerGelar',2.78,'jumlahGelar',20,'notes',NULL),
      jsonb_build_object('color',' Champagne ','workCode',NULL,'panjangPerGelar',2.78,'jumlahGelar',38,'notes','gelar pagi')
    ),
    'photos', jsonb_build_object('marker','marker/PO-1/marker-1-m.jpg','onFabric',NULL,'cutResult',NULL)
  ));
  IF saved->>'orderId' <> 'rpc_rehearsal_gelar' OR saved->>'picId' <> '12' OR saved->>'date' <> '2026-11-12'
     OR saved->'photos'->>'marker' <> 'marker/PO-1/marker-1-m.jpg' THEN
    RAISE EXCEPTION 'gelar header mismatch: %', saved;
  END IF;
  IF jsonb_array_length(saved->'rows') <> 2 THEN RAISE EXCEPTION 'gelar rows count wrong: %', saved; END IF;

  blk := saved->'rows'->0;
  cme := saved->'rows'->1;
  IF blk->>'color' <> 'Black' OR blk->>'workCode' <> 'FP00013_BLK'
     OR (blk->>'panjangPerGelar')::numeric <> 2.78 OR (blk->>'jumlahGelar')::numeric <> 20
     OR (blk->>'isOwner')::boolean IS NOT TRUE
     OR (blk->>'pcsPerGelar')::numeric <> 1
     OR (blk->>'totalPcsPerGelar')::numeric <> 1
     OR abs((blk->>'metresPerPiece')::numeric - 2.78) > 0.000001
     OR jsonb_array_length(blk->'members') <> 1 THEN
    RAISE EXCEPTION 'gelar black row mismatch: %', blk;
  END IF;
  IF cme->>'color' <> 'Champagne' OR cme->>'notes' <> 'gelar pagi'
     OR (cme->>'panjangPerGelar')::numeric <> 2.78 OR (cme->>'jumlahGelar')::numeric <> 38 THEN
    RAISE EXCEPTION 'gelar champagne row mismatch: %', cme;
  END IF;
  marker_black := (blk->>'markerId')::uuid;
  marker_cme := (cme->>'markerId')::uuid;

  v := public.production_marker_gelar_get('rpc_rehearsal_gelar');
  IF v IS DISTINCT FROM saved THEN RAISE EXCEPTION 'gelar round-trip mismatch: %', v; END IF;
  IF (SELECT count(*) FROM public.production_marker_gelar_rows WHERE order_id='rpc_rehearsal_gelar') <> 2 THEN
    RAISE EXCEPTION 'gelar projection rows wrong';
  END IF;
  IF (SELECT count(*) FROM public.production_markers WHERE owner_order_id='rpc_rehearsal_gelar') <> 2 THEN
    RAISE EXCEPTION 'markers not created';
  END IF;

  -- duplicate color (case-insensitive) ditolak
  BEGIN
    PERFORM public.production_marker_gelar_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar','picId',NULL,'date',NULL,
      'rows', jsonb_build_array(
        jsonb_build_object('color','Black','workCode',NULL,'panjangPerGelar',1,'jumlahGelar',1,'notes',NULL),
        jsonb_build_object('color',' black ','workCode',NULL,'panjangPerGelar',1,'jumlahGelar',1,'notes',NULL)),
      'photos', jsonb_build_object('marker',NULL,'onFabric',NULL,'cutResult',NULL)));
    RAISE EXCEPTION 'duplicate colour accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;

  -- path foto tidak aman ditolak
  BEGIN
    PERFORM public.production_marker_gelar_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar','picId',NULL,'date',NULL,'rows','[]'::jsonb,
      'photos', jsonb_build_object('marker','../etc/passwd')));
    RAISE EXCEPTION 'unsafe path accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;

  -- stage terkunci
  BEGIN
    PERFORM public.production_marker_gelar_save(jsonb_build_object(
      'orderId','rpc_rehearsal_locked','picId',NULL,'date',NULL,'rows','[]'::jsonb,
      'photos', jsonb_build_object('marker',NULL,'onFabric',NULL,'cutResult',NULL)));
    RAISE EXCEPTION 'locked stage accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'INVALID_STATE: marker locked' THEN RAISE; END IF;
  END;

  -- kunci tambahan ditolak (kontrak strict)
  BEGIN
    PERFORM public.production_marker_gelar_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar','picId',NULL,'date',NULL,'rows','[]'::jsonb,
      'photos', jsonb_build_object('marker',NULL),'extra',1));
    RAISE EXCEPTION 'extra key accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;

  -- sharedWith ke diri sendiri / order tidak dikenal ditolak
  BEGIN
    PERFORM public.production_marker_gelar_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar','picId','12','date','2026-11-12',
      'rows', jsonb_build_array(jsonb_build_object('color','Black','workCode',NULL,'panjangPerGelar',2.78,'jumlahGelar',20,'notes',NULL,
        'markerId', marker_black, 'pcsPerGelar', 2,
        'sharedWith', jsonb_build_array(jsonb_build_object('orderId','rpc_rehearsal_gelar','pcsPerGelar',1)))),
      'photos', jsonb_build_object('marker',NULL,'onFabric',NULL,'cutResult',NULL)));
    RAISE EXCEPTION 'self share accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.production_marker_gelar_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar','picId','12','date','2026-11-12',
      'rows', jsonb_build_array(jsonb_build_object('color','Black','workCode',NULL,'panjangPerGelar',2.78,'jumlahGelar',20,'notes',NULL,
        'markerId', marker_black, 'pcsPerGelar', 2,
        'sharedWith', jsonb_build_array(jsonb_build_object('orderId','order_tidak_ada','pcsPerGelar',1)))),
      'photos', jsonb_build_object('marker',NULL,'onFabric',NULL,'cutResult',NULL)));
    RAISE EXCEPTION 'unknown share accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;

  -- sharedWith tanpa pcsPerGelar order ini ditolak
  BEGIN
    PERFORM public.production_marker_gelar_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar','picId','12','date','2026-11-12',
      'rows', jsonb_build_array(jsonb_build_object('color','Black','workCode',NULL,'panjangPerGelar',2.78,'jumlahGelar',20,'notes',NULL,
        'markerId', marker_black,
        'sharedWith', jsonb_build_array(jsonb_build_object('orderId','rpc_rehearsal_receipt','pcsPerGelar',1)))),
      'photos', jsonb_build_object('marker',NULL,'onFabric',NULL,'cutResult',NULL)));
    RAISE EXCEPTION 'missing owner pcs accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;

  -- ---------------------------------------------------------------- remnants
  v := public.production_marker_remnants_get('rpc_rehearsal_gelar');
  IF jsonb_array_length(v->'rows') <> 2 THEN RAISE EXCEPTION 'remnants initial rows wrong: %', v; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v->'rows') e WHERE e->>'status' IS NOT NULL) THEN
    RAISE EXCEPTION 'remnant should start empty: %', v;
  END IF;

  saved := public.production_marker_remnants_save(jsonb_build_object(
    'orderId','rpc_rehearsal_gelar',
    'rows', jsonb_build_array(
      jsonb_build_object('markerId',marker_black,'quantityM',0,'status','KEPT','photoPath',NULL,'picId','12','date','2026-11-13','notes',NULL),
      jsonb_build_object('markerId',marker_cme,'quantityM',1.17,'status','RETURNED','photoPath','marker-remnants/PO-1/Champagne-1-kain.jpg','picId','12','date','2026-11-13','notes','dikembalikan')
    )));
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(saved->'rows') e WHERE e->>'color'='Champagne'
      AND (e->>'quantityM')::numeric=1.17 AND e->>'status'='RETURNED' AND e->>'photoPath'='marker-remnants/PO-1/Champagne-1-kain.jpg' AND (e->>'isOwner')::boolean) THEN
    RAISE EXCEPTION 'remnants save mismatch: %', saved;
  END IF;

  v := public.production_marker_remnants_get('rpc_rehearsal_gelar');
  IF v IS DISTINCT FROM saved THEN RAISE EXCEPTION 'remnants round-trip mismatch: %', v; END IF;

  BEGIN
    PERFORM public.production_marker_remnants_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar',
      'rows', jsonb_build_array(jsonb_build_object('markerId',marker_black,'quantityM',-1,'status','KEPT'))));
    RAISE EXCEPTION 'negative remnant accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.production_marker_remnants_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar',
      'rows', jsonb_build_array(jsonb_build_object('markerId',marker_black,'quantityM',1,'status','PENDING'))));
    RAISE EXCEPTION 'pending status accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;

  -- ------------------------------------------------ material client summary
  v := public.production_material_client_summary('rpc_rehearsal_gelar');
  IF (v->>'hasReceipt')::boolean IS NOT FALSE OR (v->>'receivedM') IS NOT NULL
     OR (v->>'balanceM') IS NOT NULL OR jsonb_typeof(v->'markers') <> 'array' THEN
    RAISE EXCEPTION 'summary without receipt wrong: %', v;
  END IF;
END$$;

-- ----------------------------------------------------------- material receipt
DO $$
DECLARE v jsonb; saved jsonb;
BEGIN
  saved := public.production_material_receipt_save(jsonb_build_object(
    'orderId','rpc_rehearsal_receipt',
    'lines', jsonb_build_array(jsonb_build_object('material','  Kain rayon  ','qty',2.5,'unit',' m ','photoPath','PO-1/1700000000000-kain.jpg')),
    'photoPath','PO-1/1700000000000-kain.jpg',
    'picId','12',
    'date','2026-11-23'));
  IF (saved->'lines') IS DISTINCT FROM jsonb_build_array(
       jsonb_build_object('material','Kain rayon','qty',2.5,'unit','m','photoPath','PO-1/1700000000000-kain.jpg')) THEN
    RAISE EXCEPTION 'receipt lines mismatch: %', saved;
  END IF;
  IF saved->>'orderId' <> 'rpc_rehearsal_receipt' OR saved->>'picId' <> '12'
     OR saved->>'date' <> '2026-11-23' OR saved->>'photoPath' <> 'PO-1/1700000000000-kain.jpg'
     OR saved->>'updatedBy' <> '04640263-ba8d-4463-81b8-b1e0ae28a4a0'
     OR jsonb_typeof(saved->'updatedAt') <> 'string' THEN
    RAISE EXCEPTION 'receipt header mismatch: %', saved;
  END IF;

  v := public.production_material_receipt_get('rpc_rehearsal_receipt');
  IF v IS DISTINCT FROM saved THEN RAISE EXCEPTION 'receipt round-trip mismatch: % vs %', v, saved; END IF;
  IF (SELECT count(*) FROM public.production_material_receipt_lines WHERE order_id='rpc_rehearsal_receipt') <> 1 THEN
    RAISE EXCEPTION 'receipt projection rows wrong';
  END IF;
  -- lifecycle gate membaca array ini
  IF jsonb_array_length((SELECT material_receipt FROM public.production_orders WHERE id='rpc_rehearsal_receipt')) <> 1 THEN
    RAISE EXCEPTION 'material_receipt is not an array';
  END IF;

  -- qty nol ditolak
  BEGIN
    PERFORM public.production_material_receipt_save(jsonb_build_object(
      'orderId','rpc_rehearsal_receipt',
      'lines', jsonb_build_array(jsonb_build_object('material','Kain','qty',0,'unit','m')),
      'photoPath',NULL,'picId',NULL,'date',NULL));
    RAISE EXCEPTION 'zero qty accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;

  -- tanggal ngawur ditolak
  BEGIN
    PERFORM public.production_material_receipt_save(jsonb_build_object(
      'orderId','rpc_rehearsal_receipt','lines','[]'::jsonb,
      'photoPath',NULL,'picId',NULL,'date','2026-02-30'));
    RAISE EXCEPTION 'invalid date accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;

  -- empty receipt tetap valid
  v := public.production_material_receipt_save(jsonb_build_object(
    'orderId','rpc_rehearsal_receipt','lines','[]'::jsonb,
    'photoPath',NULL,'picId',NULL,'date',NULL));
  IF v->'lines' IS DISTINCT FROM '[]'::jsonb OR v->>'photoPath' IS NOT NULL THEN
    RAISE EXCEPTION 'empty receipt mismatch: %', v;
  END IF;
END$$;

-- ---------------------------------------------------------- accessory photos
DO $$
DECLARE v jsonb; saved jsonb;
BEGIN
  saved := public.production_accessory_photos_save(jsonb_build_object(
    'orderId','rpc_rehearsal_gelar',
    'photos', jsonb_build_object('MAT-1','accessory-photos/PO-1/MAT-1-1700000000000-label.jpg')));
  IF saved IS DISTINCT FROM jsonb_build_object(
    'orderId','rpc_rehearsal_gelar',
    'photos', jsonb_build_object('MAT-1','accessory-photos/PO-1/MAT-1-1700000000000-label.jpg')) THEN
    RAISE EXCEPTION 'accessory save mismatch: %', saved;
  END IF;
  v := public.production_accessory_photos_get('rpc_rehearsal_gelar');
  IF v IS DISTINCT FROM saved THEN RAISE EXCEPTION 'accessory round-trip mismatch: %', v; END IF;
  IF (SELECT count(*) FROM public.production_accessory_photos WHERE order_id='rpc_rehearsal_gelar') <> 1 THEN
    RAISE EXCEPTION 'accessory projection rows wrong';
  END IF;

  BEGIN
    PERFORM public.production_accessory_photos_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar','photos', jsonb_build_object('MAT-1','/absolute/path.jpg')));
    RAISE EXCEPTION 'absolute path accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;
END$$;

-- --------------------------------------------------------- lifecycle states
DO $$
DECLARE v jsonb;
BEGIN
  v := public.production_lifecycle_states();
  IF jsonb_typeof(v) <> 'object' THEN RAISE EXCEPTION 'states not object: %', v; END IF;
  IF v->>'rpc_rehearsal_receipt' <> 'RECEIVE' OR v->>'rpc_rehearsal_locked' <> 'CUTTING'
     OR v->>'rpc_rehearsal_gelar' <> 'PREPARE' THEN
    RAISE EXCEPTION 'states missing fixture stages: %', v;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(v) e
              WHERE e.value NOT IN ('REQUEST','COSTING','RECEIVE','PREPARE','CUTTING','PROGRESS','DELIVERY','COMPLETED')) THEN
    RAISE EXCEPTION 'states contains unknown stage: %', v;
  END IF;
END$$;

-- anon tidak boleh menyentuh RPC/tabel baru
RESET ROLE;
SET LOCAL ROLE anon;
DO $$BEGIN
  BEGIN
    PERFORM public.production_marker_gelar_get('rpc_rehearsal_gelar');
    RAISE EXCEPTION 'anon get passed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.production_lifecycle_states();
    RAISE EXCEPTION 'anon states passed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM 1 FROM public.production_marker_gelar_rows;
    RAISE EXCEPTION 'anon table read passed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM 1 FROM public.production_markers;
    RAISE EXCEPTION 'anon marker table read passed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM 1 FROM public.production_marker_remnants;
    RAISE EXCEPTION 'anon remnant table read passed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;

RESET ROLE;
ROLLBACK;