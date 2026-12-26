-- Run via local Supabase MCP, never against a remote target.
BEGIN;
DO $test$
DECLARE p text:='qa-inv-'||gen_random_uuid(); v uuid; price uuid; u uuid; i int; bill uuid;
BEGIN
 IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'local only'; END IF;
 SELECT id INTO STRICT u FROM public.profiles WHERE role='owner' LIMIT 1;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
 -- Produk uji tidak ada di Register Product; penghitung P lama membuat kodenya tetap bisa terbit.
 INSERT INTO public.production_code_counters(scope,brand,product_key,next_value) SELECT 'P',nama_client,p,2 FROM public.register_client WHERE kode_client IS NOT NULL;
 INSERT INTO public.production_orders(id,brand,product_id,client_production_code)
 SELECT p,nama_client,p,p FROM public.register_client WHERE kode_client IS NOT NULL LIMIT 1;
 INSERT INTO public.production_order_prices(production_order_id) VALUES(p) RETURNING id INTO price;
 INSERT INTO public.production_order_price_components(order_price_id,component_key,label,amount_per_piece)
 SELECT price,x,x,100 FROM unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing']) x;
 FOR i IN 1..2 LOOP
  v:=gen_random_uuid();
  INSERT INTO public.production_order_variations(id,production_order_id,color,size,quantity) VALUES(v,p,'test',i::text,5);
  INSERT INTO public.work_orders(id,source_order_id,source_variation_id,quantity,prod_status,invoice_status) VALUES(p||i,p,v,5,'FINISHED','NONE');
  INSERT INTO public.cutting_records(id,work_order_id,total_cutting) VALUES(p||i,p||i,5);
  INSERT INTO public.sewing_records(id,work_order_id,qty_selesai) VALUES(p||i,p||i,5);
  INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) VALUES(p||i,p||i,6-i);
 END LOOP;
 SET LOCAL ROLE authenticated;
 BEGIN
  INSERT INTO public.invoices(id,auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES(gen_random_uuid(),true,p,p||1,10,price,800,8000,p);
  RAISE EXCEPTION 'incomplete sibling accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'INVOICE_PRODUCTION_INCOMPLETE' THEN RAISE; END IF; END;
 UPDATE public.finishing_records SET qty_finishing=5 WHERE id=p||2;
 BEGIN
  INSERT INTO public.invoices(auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES(true,p,p||1,10,price,801,8010,p);
  RAISE EXCEPTION 'stale price accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'INVOICE_ORDER_MISMATCH' THEN RAISE; END IF; END;
 INSERT INTO public.invoices(auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES(true,p,p||1,10,price,800,8000,p) RETURNING id INTO bill;
 IF bill IS NULL OR NOT EXISTS(SELECT FROM public.invoices WHERE id=bill AND created_at IS NOT NULL AND total_amount=8000) THEN RAISE EXCEPTION 'readback failed'; END IF;
 BEGIN
  INSERT INTO public.invoices(auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES(true,p,p||2,10,price,800,8000,p||'other');
  RAISE EXCEPTION 'duplicate accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 RESET ROLE;
 DELETE FROM public.invoices WHERE id=bill;
 INSERT INTO public.invoices(work_code,client_production_code,invoice_code)
 SELECT client_production_code,product_note,p||'legacy' FROM public.production_orders WHERE id=p;
 SET LOCAL ROLE authenticated;
 BEGIN
  INSERT INTO public.invoices(auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES(true,p,p||2,10,price,800,8000,p||'again');
  RAISE EXCEPTION 'legacy duplicate accepted';
 EXCEPTION WHEN unique_violation THEN IF SQLERRM<>'INVOICE_ALREADY_EXISTS' THEN RAISE; END IF; END;
 RESET ROLE;
END $test$;
SELECT 'PASS' AS result;
ROLLBACK;
