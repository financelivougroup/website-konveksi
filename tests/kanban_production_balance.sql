-- Disposable schema clone only, with an Owner profile. No customer records needed.
BEGIN;
DO $test$
DECLARE
  actor uuid; v uuid; sid uuid := gen_random_uuid();
  dt date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  r record; stages jsonb; slip jsonb;
BEGIN
  IF current_database() <> 'konveksi_local' THEN RAISE EXCEPTION 'local test only'; END IF;
  SELECT id INTO STRICT actor FROM public.profiles WHERE role='owner' LIMIT 1;
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.register_client(id,nama_client,kode_client) VALUES(-28231111,'QA Alpha','QAAL');
  FOR r IN SELECT * FROM (VALUES
    ('gena',1,300,300,300,'PROGRESS'), ('gena',2,51,21,21,'PROGRESS'),
    ('sewing',1,10,9,10,NULL), ('sewing',2,10,11,10,NULL),
    ('finish',1,10,10,9,'PREPARE'), ('finish',2,10,10,11,'PREPARE'),
    ('legacy',1,0,0,0,'CUTTING'), ('legacy',2,10,10,10,'CUTTING'),
    ('empty',1,0,0,0,'PREPARE'), ('uncut',1,0,5,5,'PROGRESS'),
    ('early',1,10,10,10,'CUTTING'), ('done',1,10,5,5,'COMPLETED')
  ) q(po,n,c,s,f,stage) LOOP
    v := gen_random_uuid();
    IF r.n=1 THEN
      INSERT INTO public.production_orders(id,brand,product,product_id,product_note,lifecycle_stage,status,created_by)
      VALUES(r.po,'QA Alpha','Gena Pants',r.po,'QA-'||r.po,r.stage,'PULLED',
        CASE WHEN r.po IN ('finish','legacy','empty') THEN 'excel' ELSE 'qa' END);
    END IF;
    INSERT INTO public.production_order_variations(id,production_order_id,color,size,quantity,planned_quantity)
      VALUES(v,r.po,'Blue',r.n::text,0,greatest(1,r.c));
    INSERT INTO public.work_orders(id,source_order_id,source_variation_id,work_code,quantity,prod_status,invoice_status)
      VALUES(r.po||r.n,r.po,v,'QA-'||r.po||r.n,0,'INVOICED','PAID');
    INSERT INTO public.cutting_records(id,work_order_id,total_cutting) SELECT r.po||r.n,r.po||r.n,r.c WHERE r.c>0;
    INSERT INTO public.sewing_records(id,work_order_id,qty_selesai) SELECT r.po||r.n,r.po||r.n,r.s WHERE r.s>0;
    INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) SELECT r.po||r.n,r.po||r.n,r.f WHERE r.f>0;
  END LOOP;
  SET LOCAL session_replication_role = origin;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true),
    set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  stages := public.production_lifecycle_states();
  IF NOT stages @> '{"gena":"PROGRESS","sewing":"PROGRESS","finish":"PROGRESS","legacy":"DELIVERY",
    "empty":"PREPARE","uncut":"PROGRESS","early":"CUTTING","done":"COMPLETED"}' THEN
    RAISE EXCEPTION 'wrong stages: %', stages;
  END IF;
  PERFORM public.delivery_create(jsonb_build_object('id',sid,'date',dt,'bookedBy','KONVEKSI','address','QA',
    'lines','[{"woId":"gena1","qty":300},{"woId":"gena2","qty":21}]'::jsonb));
  IF public.production_lifecycle_states() IS DISTINCT FROM stages THEN RAISE EXCEPTION 'reservation moved PO'; END IF;
  PERFORM public.delivery_dispatch(sid,'KONVEKSI',dt,'QA',NULL,NULL);
  slip := public.delivery_read();
  IF public.production_lifecycle_states() IS DISTINCT FROM stages OR NOT (slip->'lines' @>
    '[{"woId":"gena1","cutting":300,"delivered":300},{"woId":"gena2","cutting":51,"delivered":21}]')
    THEN RAISE EXCEPTION 'dispatch changed lane or sent qty'; END IF;
  PERFORM public.delivery_receive_partial(jsonb_build_object('id',gen_random_uuid(),'noteId',sid,'date',dt,'receiver','QA',
    'lines','[{"woId":"gena1","qty":100}]'::jsonb));
  IF public.production_lifecycle_states() IS DISTINCT FROM stages THEN RAISE EXCEPTION 'receipt moved PO'; END IF;
  BEGIN
    PERFORM public.delivery_close('gena',NULL); RAISE EXCEPTION 'missing reason accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'DELIVERY_REASON' THEN RAISE; END IF; END;
  PERFORM public.delivery_close('gena','QA discrepancy');
  IF public.production_lifecycle_states()->>'gena' IS DISTINCT FROM 'COMPLETED' THEN RAISE EXCEPTION 'closure ignored'; END IF;
  RESET ROLE;
  RAISE NOTICE 'PASS Gena Pants 351/321, per-WO deficits, legacy, receipt and closure';
END $test$;
ROLLBACK;
