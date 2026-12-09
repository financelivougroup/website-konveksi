-- Rehearsal RPC marker gelar/remnants, material receipt, accessory photos,
-- lifecycle states. Jalankan pada clone/DB lokal; seluruh perubahan di-rollback.
--   psql -X -v ON_ERROR_STOP=1 -U konveksi_local_admin -d konveksi_local \
--        -f tests/production-marker-receipt-rpcs.rehearsal.sql
BEGIN;

INSERT INTO public.production_orders (id, product_note, product, brand, lifecycle_stage, status, production_date)
VALUES
  ('rpc_rehearsal_gelar',  'PO/REH/2612/P001/B00/G9001', 'Rehearsal gelar',  'REH', 'PREPARE', 'PULLED', current_date),
  ('rpc_rehearsal_receipt','PO/REH/2612/P001/B00/G9002', 'Rehearsal receipt','REH', 'RECEIVE', 'PULLED', current_date),
  ('rpc_rehearsal_locked', 'PO/REH/2612/P001/B00/G9003', 'Rehearsal locked', 'REH', 'CUTTING', 'PULLED', current_date);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"04640263-ba8d-4463-81b8-b1e0ae28a4a0","role":"authenticated"}', true);

-- ---------------------------------------------------------------- marker gelar
DO $$
DECLARE v jsonb; saved jsonb;
BEGIN
  saved := public.production_marker_gelar_save(jsonb_build_object(
    'orderId', 'rpc_rehearsal_gelar',
    'picId', '12',
    'date', '2026-11-12',
    'rows', jsonb_build_array(
      jsonb_build_object('color','Black','workCode','FP00013_BLK','panjangPerGelar',2.78,'jumlahGelar',20,'sisaKain',0,'notes',NULL),
      jsonb_build_object('color',' Champagne ','workCode',NULL,'panjangPerGelar',2.78,'jumlahGelar',38,'sisaKain',1.07,'notes','gelar pagi')
    ),
    'photos', jsonb_build_object('marker','marker/PO-1/marker-1-m.jpg','onFabric',NULL,'cutResult',NULL)
  ));
  IF saved IS DISTINCT FROM jsonb_build_object(
    'orderId','rpc_rehearsal_gelar','picId','12','date','2026-11-12',
    'rows', jsonb_build_array(
      jsonb_build_object('color','Black','workCode','FP00013_BLK','panjangPerGelar',2.78,'jumlahGelar',20,'sisaKain',0,'notes',NULL),
      jsonb_build_object('color','Champagne','workCode',NULL,'panjangPerGelar',2.78,'jumlahGelar',38,'sisaKain',1.07,'notes','gelar pagi')
    ),
    'photos', jsonb_build_object('marker','marker/PO-1/marker-1-m.jpg','onFabric',NULL,'cutResult',NULL)
  ) THEN RAISE EXCEPTION 'gelar save mismatch: %', saved; END IF;

  v := public.production_marker_gelar_get('rpc_rehearsal_gelar');
  IF v IS DISTINCT FROM saved THEN RAISE EXCEPTION 'gelar round-trip mismatch: %', v; END IF;
  IF (SELECT count(*) FROM public.production_marker_gelar_rows WHERE order_id='rpc_rehearsal_gelar') <> 2 THEN
    RAISE EXCEPTION 'gelar projection rows wrong';
  END IF;

  -- duplicate color (case-insensitive) ditolak
  BEGIN
    PERFORM public.production_marker_gelar_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar','picId',NULL,'date',NULL,
      'rows', jsonb_build_array(
        jsonb_build_object('color','Black','workCode',NULL,'panjangPerGelar',1,'jumlahGelar',1,'sisaKain',NULL,'notes',NULL),
        jsonb_build_object('color',' black ','workCode',NULL,'panjangPerGelar',1,'jumlahGelar',1,'sisaKain',NULL,'notes',NULL)),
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
END$$;

-- ------------------------------------------------------------------ remnants
DO $$
DECLARE v jsonb; saved jsonb;
BEGIN
  saved := public.production_marker_remnants_save(jsonb_build_object(
    'orderId','rpc_rehearsal_gelar',
    'rows', jsonb_build_array(
      jsonb_build_object('color','Black','yards',0,'photoPath',NULL),
      jsonb_build_object('color',' Champagne ','yards',1.17,'photoPath','marker-remnants/PO-1/Champagne-1-kain.jpg')
    )));
  IF saved IS DISTINCT FROM jsonb_build_object(
    'orderId','rpc_rehearsal_gelar',
    'rows', jsonb_build_array(
      jsonb_build_object('color','Black','yards',0,'photoPath',NULL),
      jsonb_build_object('color','Champagne','yards',1.17,'photoPath','marker-remnants/PO-1/Champagne-1-kain.jpg')
    )) THEN RAISE EXCEPTION 'remnants save mismatch: %', saved; END IF;

  v := public.production_marker_remnants_get('rpc_rehearsal_gelar');
  IF v IS DISTINCT FROM saved THEN RAISE EXCEPTION 'remnants round-trip mismatch: %', v; END IF;

  BEGIN
    PERFORM public.production_marker_remnants_save(jsonb_build_object(
      'orderId','rpc_rehearsal_gelar',
      'rows', jsonb_build_array(jsonb_build_object('color','Black','yards',-1,'photoPath',NULL))));
    RAISE EXCEPTION 'negative yards accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;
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
              WHERE e.value NOT IN ('REQUEST','COSTING','RECEIVE','PREPARE','CUTTING','PROGRESS','COMPLETED')) THEN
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
END$$;

RESET ROLE;
ROLLBACK;
