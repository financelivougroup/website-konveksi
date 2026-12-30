-- Disposable schema-only clone only. Fixtures roll back; never run on shared databases.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); warehouse uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid();
  inventory uuid:=gen_random_uuid(); finance uuid:=gen_random_uuid(); role_id uuid; rev int;
  o text:='qa-'||gen_random_uuid(); sid uuid:=gen_random_uuid(); sid2 uuid:=gen_random_uuid();
  f text:=o||'/'||gen_random_uuid()||'.png'; t text:=gen_random_uuid()::text;
  b text:='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  img text:='data:image/png;base64,'||b; dt date:=(now() AT TIME ZONE 'Asia/Jakarta')::date;
  a jsonb; j jsonb; x jsonb; cmd text; member uuid; r uuid:=gen_random_uuid();
BEGIN
  IF EXISTS(SELECT FROM public.profiles) THEN RAISE EXCEPTION 'Requires empty disposable schema'; END IF;
  INSERT INTO public.dashboard_access_roles(name,base,system_role,rules)
    SELECT initcap(k),k,true,CASE WHEN k='staff' THEN '{"delivery":"none","receive-barang":"none"}'::jsonb ELSE '{}' END
    FROM unnest(ARRAY['finance','inventory','supervisor','staff']) k ON CONFLICT DO NOTHING;
  INSERT INTO auth.users(id) VALUES(owner_id),(staff),(inventory),(finance);
  INSERT INTO public.profiles(id,username,display_name,role) VALUES(owner_id,'qa_owner','Owner','owner'),
    (staff,'qa_staff','Gudang','staff'),(inventory,'qa_inventory','Inventory','inventory'),(finance,'qa_finance','Finance','finance');
  INSERT INTO auth.users(id,email,raw_app_meta_data) VALUES(warehouse,'qa_gudang@konveksi.local',
    jsonb_build_object('dashboard_provision',jsonb_build_object('actor',owner_id,'username','qa_gudang','displayName','QA Gudang','role','gudang')));
  SELECT id,revision INTO STRICT role_id,rev FROM public.dashboard_access_roles WHERE role_key='gudang';
  INSERT INTO public.register_client(id,nama_client,kode_client) VALUES(-28989999,'QA Gudang','QAG');
  INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi) VALUES(98230001,o,'Aktif','Penjahit');
  INSERT INTO public.production_code_counters(scope,brand,product_key,next_value) VALUES('P','QA Gudang',o,2);
  INSERT INTO public.production_orders(id,product_id,brand,product,lifecycle_stage,material_sourcing)
    VALUES(o,o,'QA Gudang','QA','RECEIVE','[{"materialId":"QA","qtyPerPiece":1,"providedBy":"CLIENT","unit":"Meter","shippedUnit":"Roll","shippedQty":2}]');
  INSERT INTO public.receive_form_links(order_id,created_at,token_hash) VALUES(o,now(),encode(sha256(convert_to(t,'UTF8')),'hex'));
  INSERT INTO public.work_orders(id) VALUES(o);
  INSERT INTO public.delivery_notes(id,number,client,ship_date,sender,actor,intent,booked_by,address)
    VALUES(sid,'SJ/QAG/2612/001','QA Gudang',dt,'QA',owner_id,'{}','CLIENT','QA'),
          (sid2,'SJ/QAG/2612/002','QA Gudang',dt,'QA',owner_id,'{}','KONVEKSI','QA');
  INSERT INTO public.delivery_items(note_id,wo_id,order_id,code,product,color,size,qty,note)
    VALUES(sid,o,o,'QA','QA','Red','S',2,''),(sid2,o,o,'QA','QA','Red','S',1,'');
  INSERT INTO public.delivery_logistics(note_id,number,reference,amount,attachment,actor)
    VALUES(sid2,'INV-LOG/QAG/001','PRIVATE-BILL',999999,img,owner_id);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET LOCAL ROLE anon;
  BEGIN PERFORM public.delivery_read(); RAISE EXCEPTION 'anon delivery'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM public.receive_form_public_get(t);
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  FOREACH member IN ARRAY ARRAY[owner_id,staff,inventory,finance,warehouse] LOOP
    PERFORM set_config('request.jwt.claim.sub',member::text,true);
    PERFORM set_config('request.jwt.claims',json_build_object('sub',member,'role','authenticated')::text,true);
    a:=public.dashboard_access_me();
    IF (a->>'isGudang')::boolean IS DISTINCT FROM (member=warehouse) THEN RAISE EXCEPTION 'wrong identity %',a; END IF;
    IF member=owner_id THEN
      IF NOT (public.dashboard_access_admin()->'roles' @> '[{"roleKey":"gudang","base":"staff","builtin":true}]') THEN RAISE EXCEPTION 'missing admin'; END IF;
      j:=jsonb_build_object('id',role_id,'revision',rev,'base','staff','name','Gudang','members',jsonb_build_array(warehouse));
      FOR x IN SELECT value FROM jsonb_array_elements('[{}, {"delivery":"full","receive-barang":"edit"},{"delivery":"view","receive-barang":"edit","expense":"view"}]') LOOP
        BEGIN PERFORM public.dashboard_access_save(j||jsonb_build_object('rules',x)); RAISE EXCEPTION 'scope allowed'; EXCEPTION WHEN check_violation THEN NULL; END;
      END LOOP;
    END IF;
    IF member=staff THEN
      BEGIN PERFORM public.delivery_read(); RAISE EXCEPTION 'staff allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    ELSIF member<>warehouse THEN
      IF public.delivery_read()::text NOT LIKE '%PRIVATE-BILL%' THEN RAISE EXCEPTION 'lost existing delivery access'; END IF;
    END IF;
    IF member=finance THEN
      BEGIN PERFORM public.delivery_dispatch(sid2,'KONVEKSI',dt,'QA',null,null); RAISE EXCEPTION 'finance write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
  END LOOP;
  IF NOT (a->'rules' @> '{"delivery":"edit","receive-barang":"edit","production-monitoring":"none","invoicing":"none"}') THEN RAISE EXCEPTION 'rules %',a; END IF;
  IF has_table_privilege('authenticated','public.production_orders','TRUNCATE') THEN RAISE EXCEPTION 'TRUNCATE'; END IF;
  IF (SELECT count(*) FROM public.profiles)<>1 OR NOT EXISTS(SELECT FROM public.profiles WHERE id=warehouse)
     OR EXISTS(SELECT FROM public.production_orders) OR EXISTS(SELECT FROM public.register_client) THEN RAISE EXCEPTION 'RLS'; END IF;
  FOREACH cmd IN ARRAY ARRAY[
    'select public.dashboard_access_admin()', 'select public.dashboard_access_save(null)',
    'select public.delivery_create(''{}'')','select public.delivery_close(null,null)',
    'select public.delivery_logistics_attach(null,null)','select public.delivery_logistics_file(null)',
    'select public.production_material_receipt_save(null)','select public.production_order_price_save(null)',
    'select public.production_lifecycle_states()','select public.production_lifecycle_advance(null)',
    'select public.staff_settlement_read(null)','select * from public.kpi_resolve_rate(null,current_date,null)',
    'select public.control_approvals()','select public.cash_overview()', 'select public.receive_form_link(null)',
    'select public.permanent_delete_graph(''delivery_notes'',null)', 'select public.permanent_delete_execute(''delivery_notes'',null,null)',
    'select public.gudang_shipments()', 'select * from public.delivery_notes','select * from public.delivery_logistics',
    'insert into public.register_client(id) values(-987654)', 'select public.receive_form_public_get(null)',
    'select public.receive_form_public_save(''bad'',null)', 'select public.receive_proof_part(null,''bad'',0,1,null,null)'
  ] LOOP
    BEGIN EXECUTE cmd; RAISE EXCEPTION 'unguarded: %',cmd; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  x:=public.delivery_read();
  IF x->'lines' IS DISTINCT FROM '[]'::jsonb OR jsonb_array_length(x->'shipments')<>2 OR x::text ~ 'PRIVATE-BILL|999999|invoice|payment'
      OR NOT (x->'shipments' @> jsonb_build_array(jsonb_build_object('id',sid2,'logistics',null))) THEN RAISE EXCEPTION 'data leak %',x; END IF;
  IF jsonb_array_length(public.receive_warehouse_queue())<>1 THEN RAISE EXCEPTION 'queue'; END IF;
  x:=public.receive_stage_get(o);
  IF x#>>'{employees,0,id}' IS DISTINCT FROM '98230001' THEN RAISE EXCEPTION 'employee'; END IF;
  IF to_regprocedure('public.production_local_photo(text,text,text)') IS NOT NULL THEN
    PERFORM public.production_local_photo(o||'/local-'||gen_random_uuid()||'.jpg',null,b);
    BEGIN PERFORM public.production_local_photo('marker/'||o||'/local-'||gen_random_uuid()||'.jpg',null,b); RAISE EXCEPTION 'marker'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END IF;
  PERFORM public.receive_proof_part(f,null,0,1,'image/png',b);
  a:=jsonb_build_object('orderId',o,'actionKey',gen_random_uuid(),'revision',x->'revision','lines',jsonb_build_array(jsonb_build_object('material','QA','qty',2,'unit','Roll','photoPath',f)),'picId','98230001','date',dt,'final',true);
  PERFORM public.receive_form_public_save(null,a);
  IF public.receive_form_public_save(null,a)->>'stage' IS DISTINCT FROM 'PREPARE' OR public.receive_proof_read(f) IS DISTINCT FROM img
    OR public.receive_warehouse_history()#>>'{0,orderId}' IS DISTINCT FROM o THEN RAISE EXCEPTION 'inbound'; END IF;
  BEGIN PERFORM public.delivery_dispatch(sid,'CLIENT',dt,'QA',null,null); RAISE EXCEPTION 'missing proof'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_PROOF' THEN RAISE; END IF; END;
  BEGIN PERFORM public.delivery_dispatch(sid2,'KONVEKSI',dt,'QA',null,'{}'); RAISE EXCEPTION 'invoice allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM public.delivery_handover(sid,dt,'QA',img);
  PERFORM public.delivery_dispatch(sid2,'KONVEKSI',dt,'QA','TRACK',null);
  PERFORM public.delivery_receive(sid2,'QA',dt,img,img);
  a:=jsonb_build_object('id',r,'noteId',sid,'date',dt,'photo',img,'receiver','QA','lines',jsonb_build_array(jsonb_build_object('woId',o,'qty',1)));
  PERFORM public.delivery_receive_partial(a);
  PERFORM public.delivery_receive_partial(a);
  IF NOT (public.delivery_read()->'shipments' @> jsonb_build_array(jsonb_build_object('id',sid,'receivedDate',null,'lines','[{"received":1}]'::jsonb))) THEN RAISE EXCEPTION 'partial'; END IF;
  PERFORM public.delivery_receive_partial(a||jsonb_build_object('id',gen_random_uuid()));
  IF NOT (public.delivery_read()->'shipments' @> jsonb_build_array(jsonb_build_object('id',sid,'receivedDate',dt))) THEN RAISE EXCEPTION 'final'; END IF;
  IF public.delivery_evidence(sid,'handover') IS DISTINCT FROM img OR public.delivery_receipt_evidence(r,'photo') IS DISTINCT FROM img THEN RAISE EXCEPTION 'proof'; END IF;
  IF public.order_entry_get(o) IS NOT NULL OR public.order_entry_list() IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'order leak'; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements('[{"receive-barang":"view","delivery":"view"},{"receive-barang":"none","delivery":"none"},{"receive-barang":"edit","delivery":"none"}]') LOOP
    PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
    PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true);
    PERFORM public.dashboard_access_save(j||jsonb_build_object('revision',rev,'rules',x)); rev:=rev+1;
    PERFORM set_config('request.jwt.claim.sub',warehouse::text,true);
    PERFORM set_config('request.jwt.claims',json_build_object('sub',warehouse,'role','authenticated')::text,true);
    IF NOT (public.dashboard_access_me()->'rules' @> x) THEN RAISE EXCEPTION 'save'; END IF;
    BEGIN PERFORM public.delivery_receive_partial(a); RAISE EXCEPTION 'view write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM public.delivery_handover(sid,dt,'QA',img); RAISE EXCEPTION 'view handover'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM public.delivery_dispatch(sid2,'KONVEKSI',dt,'QA','TRACK',null); RAISE EXCEPTION 'view dispatch'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM public.delivery_receive(sid2,'QA',dt,img,img); RAISE EXCEPTION 'legacy write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF x->>'receive-barang'<>'edit' THEN
      BEGIN PERFORM public.receive_form_public_save(null,null); RAISE EXCEPTION 'view save'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN PERFORM public.receive_proof_part(f,null,0,1,'image/png',b); RAISE EXCEPTION 'view proof'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    IF x->>'delivery'='view' THEN
      PERFORM public.delivery_read(); PERFORM public.delivery_evidence(sid,'handover');
    ELSE
      BEGIN PERFORM public.delivery_read(); RAISE EXCEPTION 'hide read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN PERFORM public.delivery_evidence(sid,'handover'); RAISE EXCEPTION 'hide photo'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN PERFORM public.delivery_receipt_evidence(r,'photo'); RAISE EXCEPTION 'hide receipt'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    IF x->>'receive-barang'='none' THEN
      BEGIN PERFORM public.receive_warehouse_queue(); RAISE EXCEPTION 'hide queue'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN PERFORM public.receive_warehouse_history(); RAISE EXCEPTION 'hide history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN PERFORM public.receive_proof_read(f); RAISE EXCEPTION 'hide proof'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    ELSE
      PERFORM public.receive_warehouse_history(); PERFORM public.receive_proof_read(f);
    END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',owner_id,'role','authenticated')::text,true);
  PERFORM public.dashboard_access_save(j||jsonb_build_object('revision',rev,'members',jsonb_build_array(staff),'rules',x));
  PERFORM set_config('request.jwt.claim.sub',warehouse::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',warehouse,'role','authenticated')::text,true);
  IF public.is_gudang() OR public.dashboard_access_me()#>>'{rules,receive-barang}' IS DISTINCT FROM 'none' THEN RAISE EXCEPTION 'not removed'; END IF;
  PERFORM set_config('request.jwt.claim.sub',staff::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',staff,'role','authenticated')::text,true);
  IF NOT public.is_gudang() THEN RAISE EXCEPTION 'not assigned'; END IF;
  RESET ROLE;
  IF (SELECT actor FROM public.receive_deliveries WHERE order_id=o) IS DISTINCT FROM warehouse OR
     (SELECT dispatched_by FROM public.delivery_notes WHERE id=sid) IS DISTINCT FROM warehouse THEN RAISE EXCEPTION 'actor'; END IF;
  RAISE NOTICE 'PASS gudang';
END $test$;
ROLLBACK;
