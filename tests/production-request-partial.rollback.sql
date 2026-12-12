-- Run in same transaction after candidate migration, then ROLLBACK.
CREATE TEMP TABLE partial_request_evidence(checks jsonb);
DO $test$
DECLARE actor uuid; cid bigint; buyer text; sid uuid:=gen_random_uuid(); aid uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); input jsonb; original jsonb; result jsonb; oid text; vid text; denied boolean; role_row record; ready jsonb; components jsonb;
BEGIN
 SELECT id INTO actor FROM public.profiles WHERE role='owner' LIMIT 1;
 SELECT id,nama_client INTO cid,buyer FROM public.register_client ORDER BY id LIMIT 1;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO public.sampling_requests(id,sample_code,client_id,product,stage,created_by) VALUES(sid,'PARTIAL-ROLLBACK-'||sid,cid,'Partial verification','COMPLETED',actor);
 INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,decision,created_by) VALUES(aid,sid,1,'COMPLETED',jsonb_build_object('value','APPROVED','by',actor,'at',now()),actor);
 UPDATE public.sampling_requests SET active_attempt_id=aid WHERE id=sid;
 INSERT INTO public.sampling_bom_revisions(request_id,attempt_id,revision,lines,confirmation,material_source) VALUES(sid,aid,1,'[{"material":"Cotton","category":"Fabric","quantity":1,"unit":"M"}]',jsonb_build_object('by',actor,'at',now()),'CLIENT');
 input:=jsonb_build_object('actionKey',k,'order',jsonb_build_object('id',NULL,'productionCode','preview','clientProductionCode','','productId','partial-verification','product','Partial verification','brand',buyer,'variations','[]'::jsonb,'components','[]'::jsonb),'selection',jsonb_build_object('clientId',cid::text,'requestId',sid,'attemptId',aid,'bomRevision',1));
 original:=public.order_entry_save_sample_once(input); oid:=original->>'id';
 IF jsonb_array_length(original->'variations')<>0 OR original->'pricing'->'totalPerPiece'<>'null'::jsonb THEN RAISE EXCEPTION 'empty unknown'; END IF;
 IF original<>public.order_entry_save_sample_once(input) THEN RAISE EXCEPTION 'exact replay'; END IF;
 denied:=false; BEGIN PERFORM public.order_entry_save_sample_once(jsonb_set(input,'{order,clientProductionCode}','"changed"')); EXCEPTION WHEN OTHERS THEN IF SQLERRM='ACTION_KEY_REUSED' THEN denied:=true; ELSE RAISE; END IF; END; IF NOT denied THEN RAISE EXCEPTION 'changed key accepted'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.order_entry_list()) x WHERE x->>'id'=oid AND x->>'status'='DRAFT') THEN RAISE EXCEPTION 'board omitted'; END IF;
 input:=jsonb_set(jsonb_set(jsonb_set(input,'{actionKey}',to_jsonb(gen_random_uuid())),'{order,id}',to_jsonb(oid)),'{order,productionCode}',original->'productionCode');
 input:=jsonb_set(input,'{order,variations}','[{"color":"Navy","size":null,"plannedQuantity":null}]'); result:=public.order_entry_save_sample_once(input); vid:=result->'variations'->0->>'id';
 IF result->'variations'->0->'size'<>'null'::jsonb OR result->'variations'->0->'workCode'<>'null'::jsonb THEN RAISE EXCEPTION 'partial identity fabricated'; END IF;
 denied:=false; BEGIN PERFORM public.production_preparation_save(jsonb_build_object('orderId',oid,'expectedRevision',0,'readiness','{}'::jsonb,'marker',NULL)); EXCEPTION WHEN OTHERS THEN IF SQLERRM='REQUEST_PLAN_INCOMPLETE' THEN denied:=true; ELSE RAISE; END IF; END; IF NOT denied THEN RAISE EXCEPTION 'partial prepare accepted'; END IF;
 denied:=false; BEGIN PERFORM public.pull_production_order_to_konveksi(oid,actor::text); EXCEPTION WHEN OTHERS THEN IF SQLERRM='PREPARATION_NOT_READY' THEN denied:=true; ELSE RAISE; END IF; END; IF NOT denied THEN RAISE EXCEPTION 'legacy partial pull accepted'; END IF;
 input:=jsonb_set(jsonb_set(input,'{actionKey}',to_jsonb(gen_random_uuid())),'{order,variations}',jsonb_build_array(jsonb_build_object('id',vid,'color','Navy','size','M','plannedQuantity',10)));
 result:=public.order_entry_save_sample_once(input); IF result->'variations'->0->>'id'<>vid OR (result->'variations'->0->>'plannedQuantity')::integer<>10 THEN RAISE EXCEPTION 'identity or plan lost'; END IF;
 IF EXISTS(SELECT 1 FROM public.production_order_prices WHERE production_order_id=oid) OR EXISTS(SELECT 1 FROM public.register_harga WHERE production_order_id=oid) THEN RAISE EXCEPTION 'fabricated prices'; END IF;
 FOR role_row IN SELECT id FROM public.profiles WHERE role IN ('finance','supervisor','staff') LOOP
   PERFORM set_config('request.jwt.claim.sub',role_row.id::text,true); denied:=false; BEGIN PERFORM public.order_entry_save_sample_once(jsonb_set(input,'{actionKey}',to_jsonb(gen_random_uuid()))); EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM='FORBIDDEN' THEN denied:=true; ELSE RAISE; END IF; END; IF NOT denied THEN RAISE EXCEPTION 'role accepted'; END IF;
 END LOOP;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 SELECT jsonb_agg(jsonb_build_object('key',key,'value',100)) INTO components FROM unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing']) key;
 input:=jsonb_set(jsonb_set(input,'{actionKey}',to_jsonb(gen_random_uuid())),'{order,components}',components); result:=public.order_entry_save_sample_once(input);
 ready:=jsonb_build_object('ready',true,'picId',actor::text,'date',current_date::text,'evidenceRef','rollback-fixture');
 result:=public.production_preparation_save(jsonb_build_object('orderId',oid,'expectedRevision',(SELECT preparation_revision FROM public.production_orders WHERE id=oid),'readiness',jsonb_build_object('fabric',ready,'material',ready,'marker',ready),'marker',jsonb_build_object('lengthMetres',2,'widthMetres',1,'layers',10,'allowanceMetres',0,'wastePercent',0,'composition',jsonb_build_array(jsonb_build_object('variationId',vid,'piecesPerLayer',1)))));
 IF NOT public.production_preparation_ready(oid) THEN RAISE EXCEPTION 'complete preparation regressed'; END IF;
 PERFORM public.pull_production_order_to_konveksi(oid,actor::text);
 IF (SELECT count(*) FROM public.work_orders WHERE source_order_id=oid)<>1 THEN RAISE EXCEPTION 'complete fanout'; END IF;
 INSERT INTO partial_request_evidence VALUES(jsonb_build_object('empty_variations',true,'unknown_price',true,'blank_ref',true,'exact_replay',true,'changed_key_denied',true,'board_list',true,'partial_identity',true,'stable_uuid',true,'prepare_denied',true,'legacy_pull_denied',true,'denied_roles',true,'complete_flow',true));
END $test$;
SELECT checks FROM partial_request_evidence;
