BEGIN;
DO $test$
DECLARE o text:='test-'||gen_random_uuid(); t text:=gen_random_uuid()::text; f text:=o||'/'||gen_random_uuid()||'.png'; b text:='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='; u uuid; v jsonb; j jsonb; a uuid:=gen_random_uuid();
BEGIN
 SELECT id INTO STRICT u FROM public.profiles WHERE role='owner' LIMIT 1;
 -- Produk uji tidak ada di Register Product; penghitung P lama membuat kodenya tetap bisa terbit.
 INSERT INTO public.production_code_counters(scope,brand,product_key,next_value) VALUES('P','Livou',o,2);
 INSERT INTO public.production_orders(id,product_id,brand,product,lifecycle_stage,material_sourcing) VALUES(o,o,'Livou','QA','RECEIVE','[{"materialId":"QA","qtyPerPiece":1,"providedBy":"CLIENT","unit":"Meter","shippedUnit":"Roll","shippedQty":2}]');
 INSERT INTO public.receive_form_links(order_id,created_at,token_hash) VALUES(o,now(),encode(sha256(convert_to(t,'UTF8')),'hex'));
 INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi) VALUES(98230001,o,'Aktif','Penjahit');
 SET LOCAL ROLE anon;
 v:=public.receive_form_public_get(t);
 IF v#>>'{materials,0,unit}' IS DISTINCT FROM 'Roll' THEN RAISE EXCEPTION 'wrong unit';END IF;
 BEGIN PERFORM public.receive_proof_part(f,t||'bad',0,1,'image/png',b); RAISE EXCEPTION 'bad token accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM public.receive_proof_part(f,t,0,1,'image/png',b);
 j:=jsonb_build_object('orderId',o,'actionKey',a,'revision',v->'revision','lines',jsonb_build_array(jsonb_build_object('material','QA','qty',2,'unit','Roll','photoPath',f)),'picId','98230001','date',current_date,'final',true);
 PERFORM public.receive_form_public_save(t,j); PERFORM public.receive_form_public_save(t,j);
 IF (public.receive_form_public_get(t)->>'complete')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'incomplete';END IF;
 RESET ROLE;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true); SET LOCAL ROLE authenticated;
 IF NOT EXISTS (SELECT FROM jsonb_array_elements(public.receive_warehouse_history()) e WHERE e->>'orderId'=o AND e->>'qty'='2' AND e->>'receiptNo' ~ ('^IN/[^/]+/'||to_char(current_date,'DDMMYY')||'/[0-9]{3,}$')) THEN RAISE EXCEPTION 'inbound missing';END IF;
 IF public.receive_proof_read(f) IS DISTINCT FROM 'data:image/png;base64,'||b THEN RAISE EXCEPTION 'proof mismatch';END IF;
 RESET ROLE;
 IF (SELECT count(*) FROM public.receive_deliveries WHERE order_id=o)<>1 THEN RAISE EXCEPTION 'duplicate';END IF;
END $test$;
SELECT 'PASS' result;
ROLLBACK;