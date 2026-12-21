-- Rehearsal marker bersama (1 marker untuk beberapa design), sisa kain per
-- marker (RETURNED/KEPT), dan ringkasan material client. Rollback di akhir.
--   psql -X -v ON_ERROR_STOP=1 -U konveksi_local_admin -d konveksi_local \
--        -f tests/marker-shared-remnants.rehearsal.sql
BEGIN;

INSERT INTO public.production_orders (id, product_note, product, brand, lifecycle_stage, status, production_date)
VALUES
  ('rpc_shared_a', 'PO/REH/2612/P001/B00/G9101', 'Rehearsal A', 'Cassca', 'RECEIVE', 'PULLED', current_date),
  ('rpc_shared_b', 'PO/REH/2612/P001/B00/G9102', 'Rehearsal B', 'Cassca', 'PREPARE', 'PULLED', current_date);

INSERT INTO public.production_order_variations
  (id, production_order_id, color, size, quantity, variation_id, sort_order, planned_quantity)
VALUES
  ('11111111-1111-1111-1111-111111111111', 'rpc_shared_a', 'Black', 'M', 20, 'A-BLK-M', 1, 20),
  ('22222222-2222-2222-2222-222222222222', 'rpc_shared_a', 'Black', 'L', 20, 'A-BLK-L', 2, 20),
  ('33333333-3333-3333-3333-333333333333', 'rpc_shared_a', 'Champagne', 'M', 10, 'A-CME-M', 3, 10),
  ('44444444-4444-4444-4444-444444444444', 'rpc_shared_b', 'Black', 'M', 10, 'B-BLK-M', 1, 10),
  ('55555555-5555-5555-5555-555555555555', 'rpc_shared_b', 'White', 'M', 10, 'B-WHT-M', 2, 10);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"04640263-ba8d-4463-81b8-b1e0ae28a4a0","role":"authenticated"}', true);

-- ---------------------------------------------------------------------------
-- 1. Order A menyimpan marker: Black dipakai bersama order B, Champagne sendiri.
-- ---------------------------------------------------------------------------
DO $$
DECLARE v jsonb; saved jsonb; blk jsonb; cme jsonb; marker_black uuid; marker_cme uuid;
BEGIN
  saved := public.production_marker_gelar_save(jsonb_build_object(
    'orderId', 'rpc_shared_a',
    'picId', '12',
    'date', '2026-11-12',
    'rows', jsonb_build_array(
      jsonb_build_object('color','Black','workCode','FP00013_BLK','panjangPerGelar',2.5,'jumlahGelar',10,'notes','bareng B',
        'pcsPerGelar',3,
        'sharedWith', jsonb_build_array(jsonb_build_object('orderId','rpc_shared_b','pcsPerGelar',1))),
      jsonb_build_object('color','Champagne','workCode','FP00013_CME','panjangPerGelar',2,'jumlahGelar',5,'notes',NULL)
    ),
    'photos', jsonb_build_object('marker','marker/PO-A/marker-1.jpg','onFabric',NULL,'cutResult',NULL)
  ));

  IF saved->>'orderId' <> 'rpc_shared_a' OR saved->>'picId' <> '12' OR saved->>'date' <> '2026-11-12' THEN
    RAISE EXCEPTION 'header mismatch: %', saved;
  END IF;
  IF jsonb_array_length(saved->'rows') <> 2 THEN RAISE EXCEPTION 'rows count wrong: %', saved; END IF;

  blk := saved->'rows'->0;
  IF blk->>'color' <> 'Black' OR (blk->>'isOwner')::boolean IS NOT TRUE
     OR (blk->>'pcsPerGelar')::numeric <> 3
     OR (blk->>'totalPcsPerGelar')::numeric <> 4
     OR abs((blk->>'metresPerPiece')::numeric - 0.625) > 0.000001
     OR jsonb_array_length(blk->'members') <> 2 THEN
    RAISE EXCEPTION 'black shared marker mismatch: %', blk;
  END IF;
  cme := saved->'rows'->1;
  IF cme->>'color' <> 'Champagne'
     OR (cme->>'pcsPerGelar')::numeric <> 2
     OR (cme->>'totalPcsPerGelar')::numeric <> 2
     OR abs((cme->>'metresPerPiece')::numeric - 1) > 0.000001 THEN
    RAISE EXCEPTION 'champagne single marker mismatch: %', cme;
  END IF;
  marker_black := (blk->>'markerId')::uuid;
  marker_cme := (cme->>'markerId')::uuid;

  IF (SELECT count(*) FROM public.production_markers WHERE owner_order_id = 'rpc_shared_a') <> 2 THEN
    RAISE EXCEPTION 'markers not created';
  END IF;
  IF (SELECT count(*) FROM public.production_marker_members WHERE marker_id = marker_black) <> 2 THEN
    RAISE EXCEPTION 'black marker members wrong';
  END IF;

  -- Order B melihat marker bersama (read-only), PIC/tanggal/foto ikut pemilik.
  v := public.production_marker_gelar_get('rpc_shared_b');
  IF v->>'picId' <> '12' OR v->>'date' <> '2026-11-12' OR v->'photos'->>'marker' <> 'marker/PO-A/marker-1.jpg' THEN
    RAISE EXCEPTION 'member inheritance mismatch: %', v;
  END IF;
  IF jsonb_array_length(v->'rows') <> 1 OR v->'rows'->0->>'color' <> 'Black'
     OR (v->'rows'->0->>'isOwner')::boolean IS NOT FALSE
     OR (v->'rows'->0->>'pcsPerGelar')::numeric <> 1
     OR (v->'rows'->0->>'totalPcsPerGelar')::numeric <> 4
     OR abs((v->'rows'->0->>'metresPerPiece')::numeric - 0.625) > 0.000001 THEN
    RAISE EXCEPTION 'member view mismatch: %', v;
  END IF;

  -- Proyeksi gate order B berisi baris Black.
  IF (SELECT count(*) FROM public.production_marker_gelar_rows WHERE order_id='rpc_shared_b' AND lower(color)='black') <> 1 THEN
    RAISE EXCEPTION 'projection row missing for member';
  END IF;

  -- Order B tidak boleh mengubah marker milik A.
  BEGIN
    PERFORM public.production_marker_gelar_save(jsonb_build_object(
      'orderId','rpc_shared_b','picId',NULL,'date',NULL,
      'rows', jsonb_build_array(jsonb_build_object('color','Black','workCode',NULL,'panjangPerGelar',9,'jumlahGelar',9,'notes',NULL,'markerId',marker_black)),
      'photos', jsonb_build_object('marker',NULL,'onFabric',NULL,'cutResult',NULL)));
    RAISE EXCEPTION 'member edited owner marker';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;

  -- Order B menambah marker sendiri (White); baris bersama tetap ada.
  v := public.production_marker_gelar_save(jsonb_build_object(
    'orderId','rpc_shared_b','picId',NULL,'date',NULL,
    'rows', jsonb_build_array(jsonb_build_object('color','White','workCode','B-WHT','panjangPerGelar',1.5,'jumlahGelar',5,'notes',NULL)),
    'photos', jsonb_build_object('marker',NULL,'onFabric',NULL,'cutResult',NULL)));
  IF jsonb_array_length(v->'rows') <> 2 THEN RAISE EXCEPTION 'member rows wrong: %', v; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v->'rows') e WHERE e->>'color'='White' AND (e->>'isOwner')::boolean AND (e->>'metresPerPiece')::numeric = 0.75) THEN
    RAISE EXCEPTION 'member own marker wrong: %', v;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v->'rows') e WHERE e->>'color'='Black' AND NOT (e->>'isOwner')::boolean) THEN
    RAISE EXCEPTION 'shared row lost: %', v;
  END IF;

  -- ------------------------------------------------ remnants (sisa kain)
  -- Status PENDING/ngawur ditolak.
  BEGIN
    PERFORM public.production_marker_remnants_save(jsonb_build_object(
      'orderId','rpc_shared_a',
      'rows', jsonb_build_array(jsonb_build_object('markerId',marker_black,'quantityM',2,'status','PENDING'))));
    RAISE EXCEPTION 'pending status accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.production_marker_remnants_save(jsonb_build_object(
      'orderId','rpc_shared_a',
      'rows', jsonb_build_array(jsonb_build_object('markerId',marker_black,'quantityM',-1,'status','RETURNED'))));
    RAISE EXCEPTION 'negative remnant accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;
  -- Order B tidak boleh menyimpan sisa kain marker milik A.
  BEGIN
    PERFORM public.production_marker_remnants_save(jsonb_build_object(
      'orderId','rpc_shared_b',
      'rows', jsonb_build_array(jsonb_build_object('markerId',marker_black,'quantityM',1,'status','KEPT'))));
    RAISE EXCEPTION 'member saved owner remnant';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;

  v := public.production_marker_remnants_save(jsonb_build_object(
    'orderId','rpc_shared_a',
    'rows', jsonb_build_array(
      jsonb_build_object('markerId',marker_black,'quantityM',2,'status','RETURNED','photoPath','marker-remnants/PO-A/Black-1.jpg','picId','12','date','2026-11-13','notes','dikembalikan'),
      jsonb_build_object('markerId',marker_cme,'quantityM',1,'status','KEPT','photoPath',NULL,'picId','12','date','2026-11-13','notes',NULL)
    )));
  IF jsonb_array_length(v->'rows') <> 2 THEN RAISE EXCEPTION 'remnants rows wrong: %', v; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v->'rows') e WHERE e->>'color'='Black' AND (e->>'quantityM')::numeric=2 AND e->>'status'='RETURNED' AND (e->>'isOwner')::boolean) THEN
    RAISE EXCEPTION 'black remnant mismatch: %', v;
  END IF;

  -- Order B melihat remnant marker bersama (read-only).
  v := public.production_marker_remnants_get('rpc_shared_b');
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v->'rows') e WHERE e->>'color'='Black' AND e->>'status'='RETURNED' AND NOT (e->>'isOwner')::boolean) THEN
    RAISE EXCEPTION 'member remnant view wrong: %', v;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v->'rows') e WHERE e->>'color'='White' AND e->>'status' IS NULL) THEN
    RAISE EXCEPTION 'own marker remnant placeholder missing: %', v;
  END IF;

  -- B menyimpan sisa kain marker sendiri.
  v := public.production_marker_remnants_save(jsonb_build_object(
    'orderId','rpc_shared_b',
    'rows', jsonb_build_array(jsonb_build_object('markerId',
      (SELECT (e->>'markerId')::uuid FROM jsonb_array_elements(public.production_marker_gelar_get('rpc_shared_b')->'rows') e WHERE e->>'color'='White'),
      'quantityM',0,'status','KEPT','photoPath',NULL,'picId','12','date','2026-11-13','notes',NULL))));
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v->'rows') e WHERE e->>'color'='White' AND e->>'status'='KEPT' AND (e->>'isOwner')::boolean) THEN
    RAISE EXCEPTION 'member own remnant save failed: %', v;
  END IF;

  -- ------------------------------------------------- material client summary
  -- Order A menerima kain 35 m dari client.
  PERFORM public.production_material_receipt_save(jsonb_build_object(
    'orderId','rpc_shared_a',
    'lines', jsonb_build_array(jsonb_build_object('material','Kain Rehearsal','qty',35,'unit','m')),
    'photoPath',NULL,'picId','12','date','2026-11-10'));

  v := public.production_material_client_summary('rpc_shared_a');
  IF (v->>'hasReceipt')::boolean IS NOT TRUE OR (v->>'receivedM')::numeric <> 35 THEN
    RAISE EXCEPTION 'summary receipt wrong: %', v;
  END IF;
  -- konsumsi A = 3/4*2.5*10 (18.75) + 2*5 (10) = 28.75
  -- sisa A = 3/4*2 (1.5) + 1 = 2.5 ; returned 1.5 ; kept 1
  IF (v->>'consumedM')::numeric <> 28.75 OR (v->>'remnantM')::numeric <> 2.5
     OR (v->>'returnedM')::numeric <> 1.5 OR (v->>'keptM')::numeric <> 1
     OR (v->>'pendingM')::numeric <> 0 OR (v->>'balanceM')::numeric <> 3.75 THEN
    RAISE EXCEPTION 'summary A wrong: %', v;
  END IF;

  v := public.production_material_client_summary('rpc_shared_b');
  -- konsumsi B = 1/4*2.5*10 (6.25) + 1.5*5 (7.5) = 13.75 ; sisa B = 1/4*2 = 0.5
  IF (v->>'consumedM')::numeric <> 13.75 OR (v->>'remnantM')::numeric <> 0.5
     OR (v->>'balanceM') IS NOT NULL THEN
    RAISE EXCEPTION 'summary B wrong: %', v;
  END IF;

  -- ---------------------------------------- A melepas sharing dari order B
  v := public.production_marker_gelar_save(jsonb_build_object(
    'orderId','rpc_shared_a','picId','12','date','2026-11-12',
    'rows', jsonb_build_array(
      jsonb_build_object('color','Black','workCode','FP00013_BLK','panjangPerGelar',2.5,'jumlahGelar',10,'notes',NULL,'markerId',marker_black),
      jsonb_build_object('color','Champagne','workCode','FP00013_CME','panjangPerGelar',2,'jumlahGelar',5,'notes',NULL,'markerId',marker_cme)),
    'photos', jsonb_build_object('marker','marker/PO-A/marker-1.jpg','onFabric',NULL,'cutResult',NULL)));
  IF jsonb_array_length(v->'rows') <> 2 THEN RAISE EXCEPTION 'unshare rows wrong: %', v; END IF;
  IF (v->'rows'->0->>'totalPcsPerGelar')::numeric <> 4 THEN RAISE EXCEPTION 'unshare owner pcs wrong: %', v; END IF;

  v := public.production_marker_gelar_get('rpc_shared_b');
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v->'rows') e WHERE e->>'color'='Black') THEN
    RAISE EXCEPTION 'unshared row still visible to B: %', v;
  END IF;
  IF (SELECT count(*) FROM public.production_marker_gelar_rows WHERE order_id='rpc_shared_b' AND lower(color)='black') <> 0 THEN
    RAISE EXCEPTION 'projection row not removed for B';
  END IF;

  -- sharedWith ke diri sendiri / order tidak dikenal ditolak
  BEGIN
    PERFORM public.production_marker_gelar_save(jsonb_build_object(
      'orderId','rpc_shared_a','picId','12','date','2026-11-12',
      'rows', jsonb_build_array(jsonb_build_object('color','Black','workCode',NULL,'panjangPerGelar',2.5,'jumlahGelar',10,'notes',NULL,'markerId',marker_black,
        'pcsPerGelar',3,'sharedWith', jsonb_build_array(jsonb_build_object('orderId','rpc_shared_a','pcsPerGelar',1)))),
      'photos', jsonb_build_object('marker',NULL,'onFabric',NULL,'cutResult',NULL)));
    RAISE EXCEPTION 'self share accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'INVALID_INPUT%' THEN RAISE; END IF;
  END;
END$$;

RESET ROLE;
ROLLBACK;