BEGIN;
DO $test$
DECLARE p text:='qa-del-'||gen_random_uuid(); u uuid; v uuid; i int; sid uuid:=gen_random_uuid(); sid2 uuid:=gen_random_uuid(); x jsonb; y jsonb; num text; orig int;
 dt date:=(now() AT TIME ZONE 'Asia/Jakarta')::date; proof uuid; design text; snap jsonb;
 jpg text:='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCEBUF//9k=';
 img text:='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
BEGIN
 IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'wrong target';END IF;
 SELECT id INTO STRICT u FROM public.profiles WHERE role='owner' LIMIT 1;
 SELECT count(*) INTO orig FROM public.invoices;
 -- Fixture mandiri: kode produksi, ACC penjahit dan planning bulan berjalan.
 INSERT INTO public.register_client(id,nama_client,kode_client) VALUES(-28230001,'QA Alpha','QAAL'),(-28230002,'QA Beta','QABE');
 INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi) VALUES(-28230001,p,'Aktif','Penjahit');
 INSERT INTO public.production_code_counters(scope,brand,product_key,next_value) VALUES('P','QA Alpha',p,2),('P','QA Beta',p,2);
 PERFORM set_config('request.jwt.claim.sub',u::text,true);PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
 FOR i IN 1..3 LOOP
  v:=gen_random_uuid();
  INSERT INTO public.production_orders(id,brand,product_id,product,lifecycle_stage,status) VALUES(p||i,CASE WHEN i=3 THEN 'QA Beta' ELSE 'QA Alpha' END,p,'QA','PROGRESS','PULLED');
  INSERT INTO public.production_order_variations(id,production_order_id,color,size,quantity,planned_quantity) VALUES(v,p||i,'Test','S',5,6);
  INSERT INTO public.work_orders(id,source_order_id,source_variation_id,quantity,prod_status,invoice_status,work_code) VALUES(p||i,p||i,v,5,'FINISHED','NONE',p||i);
  INSERT INTO public.cutting_records(id,work_order_id,total_cutting) VALUES(p||i,p||i,5);
  IF i<>2 THEN -- Kedua order QA Alpha memakai desain yang sama.
   SELECT design_key INTO STRICT design FROM public.tailor_design_catalog WHERE oid=p||i;
   proof:=public.tailor_design_submit(jsonb_build_object('id',gen_random_uuid(),'tailorId',-28230001,'designKey',design,'testDate',dt,'qty',1,'photos',jsonb_build_array(jpg)));
   PERFORM public.tailor_design_review(jsonb_build_object('id',proof,'status','approved'));
  END IF;
  INSERT INTO public.planning_produksi(id,nama_penjahit,product,product_note,qty,bulan_target,status)
    SELECT -28230000-i,p,product,product_note,5,to_char(dt,'YYYY-MM'),'approved' FROM public.production_orders WHERE id=p||i;
  INSERT INTO public.sewing_records(id,work_order_id,work_code,pic_penjahit,tgl_laporan,qty_selesai) VALUES(p||i,p||i,p||i,p,dt,5);
  INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) VALUES(p||i,p||i,CASE WHEN i=1 THEN 4 ELSE 5 END);
 END LOOP;
 SET LOCAL ROLE authenticated;
 x:=jsonb_build_object('id',sid,'date',(now() at time zone 'Asia/Jakarta')::date,'bookedBy','KONVEKSI','address','Alamat Uji','sender','Tidak sah','lines',jsonb_build_array(jsonb_build_object('woId',p||1,'qty',3,'note','Karton A'),jsonb_build_object('woId',p||2,'qty',5)));
 BEGIN PERFORM public.delivery_create(jsonb_set(x,'{lines,1,woId}',to_jsonb(p||3))); RAISE EXCEPTION 'mixed client accepted';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_CLIENT' THEN RAISE; END IF; END;
 num:=public.delivery_create(x); IF num !~ ('^SJ/QAAL/'||to_char(dt,'YYMM')||'/[0-9]{3,}$') OR public.delivery_create(x)<>num THEN RAISE EXCEPTION 'bad replay'; END IF;
 IF NOT(public.delivery_read()->'lines' @> jsonb_build_array(jsonb_build_object('woId',p||1,'available',1,'delivered',0))) THEN RAISE EXCEPTION 'partial';END IF;
 IF public.production_lifecycle_states()->>(p||1) IS DISTINCT FROM 'PROGRESS' THEN RAISE EXCEPTION 'unfinished variation left Progress'; END IF;
 IF public.production_lifecycle_states()->>(p||2) IS DISTINCT FROM 'DELIVERY' THEN RAISE EXCEPTION 'fully finished order not in Delivery'; END IF;
 y:=jsonb_set((x-'lines')||'{"bookedBy":"CLIENT"}'::jsonb,'{id}',to_jsonb(sid2))||jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('woId',p||1,'qty',3)));
 BEGIN PERFORM public.delivery_create(y);RAISE EXCEPTION 'overship';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_BALANCE' THEN RAISE;END IF; END;
 IF NOT (public.delivery_read()->'shipments' @> jsonb_build_array(jsonb_build_object('id',sid,'sender','Konveksi Livou','bookedBy','KONVEKSI','address','Alamat Uji','lines',jsonb_build_array(jsonb_build_object('woId',p||1,'note','Karton A'))))) THEN RAISE EXCEPTION 'document mismatch'; END IF;
 PERFORM public.delivery_create(jsonb_set(y,'{lines,0,qty}','1'));
 BEGIN PERFORM public.delivery_close(p||1,'QA');RAISE EXCEPTION 'premature closure';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_PENDING' THEN RAISE;END IF;END;
 BEGIN PERFORM public.delivery_receive(sid,'Test',(x->>'date')::date,img,img); RAISE EXCEPTION 'receive before dispatch'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_RECEIPT' THEN RAISE; END IF;END;
 BEGIN PERFORM public.delivery_handover(sid,dt,'QA',jpg); RAISE EXCEPTION 'Konveksi via handover';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_TRANSPORT' THEN RAISE; END IF; END;
 PERFORM public.delivery_dispatch(sid,'KONVEKSI',dt,'QA Kurir','QA',NULL);
 PERFORM public.delivery_dispatch(sid,'KONVEKSI',dt,'QA Kurir','QA',NULL);
 BEGIN
  PERFORM public.delivery_dispatch(sid2,'CLIENT',dt,'Ambil sendiri',NULL,NULL);
  RAISE EXCEPTION 'Client dispatched without handover photo';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_PROOF' THEN RAISE; END IF; END;
 BEGIN PERFORM public.delivery_handover(sid2,dt,'Ambil sendiri',NULL); RAISE EXCEPTION 'missing proof';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_PROOF' THEN RAISE; END IF; END;
 BEGIN PERFORM public.delivery_handover(sid2,dt,'Ambil sendiri','data:text/plain;base64,SGVsbG8gV29ybGQh'); RAISE EXCEPTION 'non-image proof';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'INVALID_FILE' THEN RAISE; END IF; END;
 BEGIN PERFORM public.delivery_handover(sid2,dt,'  ',jpg); RAISE EXCEPTION 'missing carrier';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_TRANSPORT' THEN RAISE; END IF; END;
 IF public.delivery_evidence(sid2,'handover') IS NOT NULL THEN RAISE EXCEPTION 'proof left on rejected dispatch'; END IF;
 IF public.delivery_handover(sid2,dt,'Ambil sendiri',jpg) IS DISTINCT FROM true THEN RAISE EXCEPTION 'handover failed'; END IF;
 IF public.delivery_handover(sid2,dt,'Ambil sendiri',jpg) IS DISTINCT FROM true THEN RAISE EXCEPTION 'handover replay failed'; END IF;
 BEGIN PERFORM public.delivery_handover(sid2,dt,'Ambil sendiri',img); RAISE EXCEPTION 'changed proof';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_CONFLICT' THEN RAISE; END IF; END;
 BEGIN PERFORM public.delivery_handover(sid2,dt,'Pengambil lain',jpg); RAISE EXCEPTION 'changed carrier';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_CONFLICT' THEN RAISE; END IF; END;
 IF public.delivery_evidence(sid2,'handover') IS DISTINCT FROM jpg OR public.delivery_evidence(sid2,'photo') IS NOT NULL THEN RAISE EXCEPTION 'wrong evidence'; END IF;
 snap:=public.delivery_read();
 IF NOT (snap->'shipments' @> jsonb_build_array(
     jsonb_build_object('id',sid2,'hasHandover',true,'bookedBy','CLIENT','dispatchedDate',dt,'carrier','Ambil sendiri','tracking',NULL,'logistics',NULL,'receivedDate',NULL),
     jsonb_build_object('id',sid,'hasHandover',false,'bookedBy','KONVEKSI','dispatchedDate',dt,'tracking','QA')))
    OR strpos(snap::text,jpg)>0 THEN RAISE EXCEPTION 'dispatch readback / photo leaked'; END IF;
 BEGIN PERFORM public.delivery_logistics_attach(sid2,jsonb_build_object('reference','TEST','amount',1000,'data',img)); RAISE EXCEPTION 'billed client booking'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_INVOICE' THEN RAISE; END IF; END;
 PERFORM public.delivery_logistics_attach(sid,jsonb_build_object('reference','TEST','amount',1000,'data',img));
 PERFORM public.delivery_logistics_attach(sid,jsonb_build_object('reference','TEST','amount',1000,'data',img));
 IF public.delivery_logistics_file(sid) IS DISTINCT FROM img OR NOT(public.delivery_read()->'shipments' @> jsonb_build_array(jsonb_build_object('id',sid,'logistics',jsonb_build_object('amount',1000)))) THEN RAISE EXCEPTION 'logistics readback'; END IF;
 IF NOT(public.delivery_read()->'lines' @> jsonb_build_array(jsonb_build_object('woId',p||1,'available',0,'delivered',4))) THEN RAISE EXCEPTION 'not dispatched'; END IF;
 PERFORM public.delivery_receive(sid,'Test',(x->>'date')::date,img,img);
 PERFORM public.delivery_receive(sid2,'Test',(x->>'date')::date,img,img);
 IF public.delivery_evidence(sid,'photo') IS DISTINCT FROM img OR public.delivery_evidence(sid2,'photo') IS DISTINCT FROM img
    OR public.delivery_evidence(sid2,'signature') IS DISTINCT FROM img OR public.delivery_evidence(sid2,'handover') IS DISTINCT FROM jpg THEN RAISE EXCEPTION 'proof';END IF;
 BEGIN PERFORM public.delivery_close(p||1,NULL);RAISE EXCEPTION 'missing reason';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_REASON' THEN RAISE;END IF;END;
 PERFORM public.delivery_close(p||1,'short');
 IF public.production_lifecycle_states()->>(p||1) IS DISTINCT FROM 'COMPLETED' THEN RAISE EXCEPTION 'not closed';END IF;
 RESET ROLE;
 SELECT id INTO STRICT u FROM public.profiles WHERE role='finance' LIMIT 1;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);SET LOCAL ROLE authenticated;
 PERFORM public.delivery_read();
 BEGIN PERFORM public.delivery_create(x);RAISE EXCEPTION 'Finance created shipment';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.delivery_handover(sid2,dt,'Ambil sendiri',jpg); RAISE EXCEPTION 'finance handover'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.delivery_dispatch(sid2,'CLIENT',dt,'Ambil sendiri',NULL,NULL); RAISE EXCEPTION 'finance dispatch'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 SET LOCAL ROLE anon;
 BEGIN PERFORM public.delivery_handover(sid2,dt,'Ambil sendiri',jpg); RAISE EXCEPTION 'anon handover'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.delivery_dispatch(sid2,'CLIENT',dt,'Ambil sendiri',NULL,NULL); RAISE EXCEPTION 'anon dispatch'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 SELECT id INTO STRICT u FROM public.profiles WHERE role='inventory' LIMIT 1;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.delivery_close(p||2,'inventory');RAISE EXCEPTION 'Inventory closed order';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE;END IF;END;
 RESET ROLE;
 BEGIN DELETE FROM public.finishing_records WHERE id=p||2;RAISE EXCEPTION 'shipped qty lost';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DELIVERY_BALANCE' THEN RAISE;END IF;END;
 IF (SELECT count(*) FROM public.invoices)<>orig THEN RAISE EXCEPTION 'invoice mutation';END IF;
END $test$;
SELECT 'PASS' result;
ROLLBACK;
