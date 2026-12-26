BEGIN;
DO $test$
DECLARE l uuid; k uuid:=gen_random_uuid(); j2 jsonb; o text:='test-'||gen_random_uuid(); t text:=gen_random_uuid()::text; f text:=o||'/'||gen_random_uuid()||'.png'; b text:='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='; u uuid; v jsonb; j jsonb; a uuid:=gen_random_uuid();
BEGIN
 SELECT id INTO STRICT u FROM public.profiles WHERE role='owner' LIMIT 1;
 -- Produk uji tidak ada di Register Product; penghitung P lama membuat kodenya tetap bisa terbit.
 INSERT INTO public.production_code_counters(scope,brand,product_key,next_value) VALUES('P','Livou',o,2);
 INSERT INTO public.production_orders(id,product_id,brand,product,lifecycle_stage,material_sourcing) VALUES(o,o,'Livou','QA','RECEIVE','[{"materialId":"QA","qtyPerPiece":1,"providedBy":"CLIENT","unit":"Meter","shippedUnit":"Roll","shippedQty":2}]');
 INSERT INTO public.receive_form_links(order_id,created_at,token_hash) VALUES(o,now(),encode(sha256(convert_to(t,'UTF8')),'hex'));
 SET LOCAL ROLE anon;
 v:=public.receive_form_public_get(t);
 IF v#>>'{materials,0,unit}' IS DISTINCT FROM 'Roll' THEN RAISE EXCEPTION 'wrong unit';END IF;
 BEGIN PERFORM public.receive_proof_part(f,t||'bad',0,1,'image/png',b); RAISE EXCEPTION 'bad token accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM public.receive_proof_part(f,t,0,1,'image/png',b);
 j:=jsonb_build_object('orderId',o,'actionKey',a,'revision',v->'revision','lines',jsonb_build_array(jsonb_build_object('material','QA','qty',2,'unit','Roll','photoPath',f)),'picId','QA','date',current_date,'final',true);
 PERFORM public.receive_form_public_save(t,j); PERFORM public.receive_form_public_save(t,j);
 IF (public.receive_form_public_get(t)->>'complete')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'incomplete';END IF;
 RESET ROLE;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true); SET LOCAL ROLE authenticated;
 IF public.receive_proof_read(f) IS DISTINCT FROM 'data:image/png;base64,'||b THEN RAISE EXCEPTION 'proof mismatch';END IF;
 SELECT (public.material_inventory_read(50,0)#>>'{movements,0,lotId}')::uuid INTO STRICT l;
 IF NOT (public.material_inventory_read(50,0)->'balances' @> jsonb_build_array(jsonb_build_object('lotId',l,'onHand',2,'available',2,'reserved',0,'owner','Livou','unit','Roll'))) THEN RAISE EXCEPTION 'stock not received';END IF;
 j2:=jsonb_build_object('actionKey',k,'lotId',l,'kind','RESERVE','quantity',2,'orderId',o,'note',null);
 PERFORM public.material_inventory_move(j2);PERFORM public.material_inventory_move(j2);
 BEGIN PERFORM public.material_inventory_move(j2||jsonb_build_object('actionKey',gen_random_uuid()));RAISE EXCEPTION 'overreserved'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM public.material_inventory_move(j2||jsonb_build_object('actionKey',gen_random_uuid(),'kind','ISSUE'));
 PERFORM public.material_inventory_move(j2||jsonb_build_object('actionKey',gen_random_uuid(),'kind','RETURN','quantity',0.25));
 PERFORM public.material_inventory_move(j2||jsonb_build_object('actionKey',gen_random_uuid(),'kind','WASTE','quantity',0.25,'note','test'));
 PERFORM public.material_inventory_move(j2||jsonb_build_object('actionKey',gen_random_uuid(),'kind','CONSUME','quantity',1.5));
 BEGIN PERFORM public.material_inventory_move(j2||jsonb_build_object('actionKey',gen_random_uuid(),'kind','CONSUME','quantity',1));RAISE EXCEPTION 'double counted'; EXCEPTION WHEN check_violation THEN NULL; END;
 IF NOT (public.material_inventory_read(50,0)->'balances' @> jsonb_build_array(jsonb_build_object('lotId',l,'onHand',0.25,'available',0.25,'reserved',0,'consumed',1.5,'waste',0.25,'wip',0))) THEN RAISE EXCEPTION 'balance mismatch';END IF;
 RESET ROLE;
 IF (SELECT count(*) FROM public.receive_deliveries WHERE order_id=o)<>1 THEN RAISE EXCEPTION 'duplicate';END IF;
END $test$;
SELECT 'PASS' result;
ROLLBACK;
