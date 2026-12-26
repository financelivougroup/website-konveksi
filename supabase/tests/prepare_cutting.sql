BEGIN;
DO $test$
DECLARE
  oid text := 'TEST-PREPARE-' || gen_random_uuid();
  actor uuid := (SELECT id FROM public.profiles WHERE role='owner' LIMIT 1);
  payload jsonb := jsonb_build_object('orderId',oid,'actionKey',gen_random_uuid(),'expectedStage','PREPARE','target','CUTTING');
  gelar jsonb := jsonb_build_object('orderId',oid,'picId','test','date','2026-12-18',
    'rows','[{"color":"Black","workCode":null,"panjangPerGelar":3,"jumlahGelar":4,"notes":null,"sisaKain":0}]'::jsonb,
    'photos','{"marker":"marker/test/marker.png","onFabric":"marker/test/onFabric.png","cutResult":"marker/test/cutResult.png"}'::jsonb);
  receipt jsonb;
BEGIN
  IF current_database() <> 'konveksi_local' THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  -- Produk uji tidak ada di Register Product; penghitung P lama membuat kodenya tetap bisa terbit.
  INSERT INTO public.production_code_counters(scope,brand,product_key,next_value) VALUES('P','Jojocara','TEST',2);
  INSERT INTO public.production_orders(id,brand,product_id,production_date,lifecycle_stage) VALUES(oid,'Jojocara','TEST',current_date,'PREPARE');
  INSERT INTO public.production_order_variations(id,production_order_id,color,size,planned_quantity) VALUES(gen_random_uuid(),oid,'Black','M',10);
  BEGIN
    PERFORM public.production_lifecycle_advance(payload);
    RAISE EXCEPTION 'missing gelar accepted';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'MARKER_NOT_READY' THEN RAISE; END IF; END;
  PERFORM public.production_marker_gelar_save(gelar);
  PERFORM public.production_marker_remnants_save(jsonb_build_object('orderId',oid,'rows','[{"color":"Black","yards":0,"photoPath":"marker-remnants/test/black.png"}]'::jsonb));
  PERFORM public.production_accessory_photos_save(jsonb_build_object('orderId',oid,'photos','{"Lace":"accessory-photos/test/lace.png"}'::jsonb));
  IF public.production_marker_gelar_get(oid)->'photos' IS DISTINCT FROM gelar->'photos'
    OR public.production_marker_remnants_get(oid)#>>'{rows,0,photoPath}' IS DISTINCT FROM 'marker-remnants/test/black.png'
    OR public.production_accessory_photos_get(oid)#>>'{photos,Lace}' IS DISTINCT FROM 'accessory-photos/test/lace.png'
  THEN RAISE EXCEPTION 'photo linkage failed'; END IF;
  receipt := public.production_lifecycle_advance(payload);
  IF receipt->>'stage' IS DISTINCT FROM 'CUTTING' OR public.production_lifecycle_advance(payload) IS DISTINCT FROM receipt
    OR (SELECT lifecycle_stage FROM public.production_orders WHERE id=oid) IS DISTINCT FROM 'CUTTING'
    OR (SELECT count(*) FROM public.production_lifecycle_events WHERE order_id=oid AND from_stage='PREPARE' AND to_stage='CUTTING') <> 1
  THEN RAISE EXCEPTION 'transition or replay failed'; END IF;
END
$test$;
ROLLBACK;
