-- Rollback-only historical Waiting fixtures, NOT fabricated upload evidence.
CREATE TEMP TABLE sampling_contract_results(name text PRIMARY KEY,passed boolean);
CREATE FUNCTION pg_temp.sampling_expect(q text,wanted text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN IF position(wanted IN SQLERRM)>0 THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'expected %',wanted; END $$;
DO $$
DECLARE actor uuid; denied uuid; cid bigint; rid uuid; aid uuid:=gen_random_uuid(); aid2 uuid:=gen_random_uuid(); x jsonb; y jsonb; z jsonb; base jsonb; aud jsonb:=jsonb_build_object('clientReportedDate','2026-11-13','note','client feedback','evidenceRef',null);
BEGIN
 SELECT id INTO actor FROM public.profiles WHERE role='owner' LIMIT 1; SELECT id INTO denied FROM public.profiles WHERE role='staff' LIMIT 1; SELECT id INTO cid FROM public.register_client LIMIT 1;
 IF actor IS NULL OR denied IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'missing fixture prerequisites'; END IF;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 x:=public.sampling_create_request(jsonb_build_object('actionKey',gen_random_uuid(),'clientId',cid::text,'product','__rollback_sampling_contract__')); rid:=(x->>'requestId')::uuid;
 base:=jsonb_build_object('requestId',rid,'attemptId',aid);
 x:=public.sampling_start_attempt(base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',0));
 x:=public.sampling_progress_save(base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',1,'completionDate','2026-11-12','note','work note','mediaRefs','[]'::jsonb));
 IF x->'request'->'attempts'->0->>'completionDate'<>'2026-11-12' THEN RAISE EXCEPTION 'date readback'; END IF;
 PERFORM pg_temp.sampling_expect(format('select public.sampling_progress_save(%L::jsonb)',base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',2,'completionDate','2026-02-30','note','','mediaRefs','[]'::jsonb)),'INVALID_INPUT');
 PERFORM pg_temp.sampling_expect(format('select public.sampling_progress_submit(%L::jsonb)',base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',2,'note','done','mediaRefs','[]'::jsonb)),'INVALID_INPUT');
 x:=public.sampling_progress_save(base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',2,'note','work note','mediaRefs','[]'::jsonb));
 IF x->'request'->'attempts'->0->>'completionDate'<>'2026-11-12' THEN RAISE EXCEPTION 'legacy preserves date'; END IF;
 -- Existing historical Waiting fixture, no upload association or verifier fabricated.
 UPDATE public.sampling_attempts SET stage='WAITING_CONFIRMATION' WHERE id=aid; UPDATE public.sampling_requests SET stage='WAITING_CONFIRMATION' WHERE id=rid;
 y:=base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',3,'proofPola',null,'polaMaster','master A');
 x:=public.sampling_waiting_details_save(y);
 IF public.sampling_waiting_details_save(y)<>x OR x->'request'->'attempts'->0->>'polaMaster'<>'master A' THEN RAISE EXCEPTION 'waiting readback replay'; END IF;
 PERFORM pg_temp.sampling_expect(format('select public.sampling_waiting_details_save(%L::jsonb)',y||jsonb_build_object('polaMaster','changed')),'ACTION_KEY_REUSED');
 PERFORM pg_temp.sampling_expect(format('select public.sampling_waiting_details_save(%L::jsonb)',y||jsonb_build_object('actionKey',gen_random_uuid())),'STALE_REVISION');
 PERFORM pg_temp.sampling_expect(format('select public.sampling_waiting_details_save(%L::jsonb)',y||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',4,'proofPola','unverified')),'UNVERIFIED_MEDIA');
 PERFORM set_config('request.jwt.claim.sub',denied::text,true);
 PERFORM pg_temp.sampling_expect(format('select public.sampling_waiting_details_save(%L::jsonb)',y),'FORBIDDEN');
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 z:=base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',4,'decision','REJECTED','audit',aud);
 x:=public.sampling_record_decision(z);
 IF x->'request'->>'stage'<>'COMPLETED' OR jsonb_array_length(x->'request'->'attempts'->0->'bomRevisions')<>0 THEN RAISE EXCEPTION 'rejected not terminal without BOM'; END IF;
 x:=public.sampling_start_attempt(jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'attemptId',aid2,'expectedRevision',5));
 IF x->'request'->'attempts'->0->>'stage'<>'COMPLETED' OR x->'request'->'attempts'->0->'decision'->'audit'->>'note'<>'client feedback' OR jsonb_array_length(x->'request'->'attempts')<>2 THEN RAISE EXCEPTION 'history lost'; END IF;
 IF public.sampling_record_decision(z)->'request'->>'stage'<>'COMPLETED' THEN RAISE EXCEPTION 'immutable receipt replay'; END IF;
 UPDATE public.sampling_attempts SET stage='WAITING_CONFIRMATION' WHERE id=aid2; UPDATE public.sampling_requests SET stage='WAITING_CONFIRMATION' WHERE id=rid;
 base:=jsonb_build_object('requestId',rid,'attemptId',aid2);
 x:=public.sampling_record_decision(base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',6,'decision','APPROVED','audit',aud));
 IF x->'request'->>'stage'<>'WAITING_CONFIRMATION' THEN RAISE EXCEPTION 'approval completed prematurely'; END IF;
 PERFORM pg_temp.sampling_expect(format('select public.sampling_waiting_details_save(%L::jsonb)',base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',7,'proofPola',null,'polaMaster','immutable')),'INVALID_STATE');
 x:=public.sampling_save_bom_draft(base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',7,'expectedBomRevision',0,'materialSource','CLIENT','lines',jsonb_build_array(jsonb_build_object('id','line','materialId','fabric','category','Fabric','quantity',1.5,'unit','YARD'))));
 x:=public.sampling_confirm_bom(base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',8,'bomRevision',1,'audit',aud));
 IF x->'request'->>'stage'<>'COMPLETED' OR x->'request'->'attempts'->1->'bomRevisions'->0->'confirmation' IS NULL THEN RAISE EXCEPTION 'BOM completion'; END IF;
 INSERT INTO sampling_contract_results VALUES ('rejected completed no BOM manual retry preserves history and receipt',true),('approval waiting confirmed BOM completed',true),('manual valid date invalid calendar and legacy omitted date',true),('waiting facts text null proof verified gate immutable decision role replay stale',true),('progress submit remains evidence gated',true);
END $$;
SELECT jsonb_agg(to_jsonb(r) ORDER BY name) AS assertions FROM sampling_contract_results r;
