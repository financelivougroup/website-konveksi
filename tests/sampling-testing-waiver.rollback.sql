-- Run after candidate DDL inside the same BEGIN/ROLLBACK rehearsal, and after deployment.
BEGIN;
CREATE TEMP TABLE sampling_waiver_results(name text, passed boolean);
CREATE FUNCTION pg_temp.waiver_expect(q text,wanted text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN IF position(wanted IN SQLERRM)>0 THEN RETURN; END IF; RAISE; END;
 RAISE EXCEPTION 'expected %',wanted;
END $$;
DO $$ DECLARE actor uuid; denied uuid; cid bigint; rid uuid; aid uuid; inp jsonb; saved jsonb; dec jsonb; r record; BEGIN
 SELECT id INTO cid FROM public.register_client LIMIT 1;
 FOR r IN SELECT DISTINCT ON (role) id,role FROM public.profiles WHERE role IN ('owner','inventory','finance') ORDER BY role,id LOOP
 actor:=r.id; rid:=gen_random_uuid(); aid:=gen_random_uuid();
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 -- Explicit code avoids advancing or resetting any shared sequence.
 INSERT INTO public.sampling_requests(id,sample_code,client_id,product,created_by) VALUES(rid,'SMP-'||('9'||floor(random()*1000000000000000)::bigint::text),cid,'__testing_waiver_rollback__',actor);
 PERFORM public.sampling_start_attempt(jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'expectedRevision',0,'attemptId',aid));
 inp:=jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'expectedRevision',1,'attemptId',aid,'completionDate','2026-11-13','note','manual testing','mediaRefs','[]'::jsonb);
 PERFORM pg_temp.waiver_expect(format('select public.sampling_progress_submit(%L::jsonb)',inp),'INVALID_INPUT');
 inp:=inp||'{"allowMissingEvidenceForTesting":true}'::jsonb;
 PERFORM pg_temp.waiver_expect(format('select public.sampling_progress_submit(%L::jsonb)',inp-'completionDate'),'INVALID_INPUT');
 PERFORM pg_temp.waiver_expect(format('select public.sampling_progress_submit(%L::jsonb)',inp||'{"note":"  "}'::jsonb),'INVALID_INPUT');
 PERFORM pg_temp.waiver_expect(format('select public.sampling_progress_submit(%L::jsonb)',inp||jsonb_build_object('mediaRefs',jsonb_build_array(jsonb_build_object('path',rid::text||'/'||aid::text||'/'||gen_random_uuid()::text||'.png','contentType','image/png','mediaType','PHOTO','sizeBytes',8)))),'UNVERIFIED_MEDIA');
 saved:=public.sampling_progress_submit(inp);
 IF saved->'request'->>'stage'<>'WAITING_CONFIRMATION' OR saved->'request'->'attempts'->0->>'evidenceWaivedForTesting'<>'true' OR saved->'request'->'attempts'->0->>'evidenceWaivedBy'<>actor::text OR saved->'request'->'attempts'->0->>'evidenceWaivedAt' IS NULL OR saved->'request'->'attempts'->0->'mediaRefs'<>'[]'::jsonb OR saved->'request'->'attempts'->0->>'completionDate'<>'2026-11-13' THEN RAISE EXCEPTION 'waiver readback'; END IF;
 IF public.sampling_progress_submit(inp)<>saved OR public.sampling_get(jsonb_build_object('requestId',rid))<>saved->'request' THEN RAISE EXCEPTION 'replay readback'; END IF;
 PERFORM pg_temp.waiver_expect(format('select public.sampling_progress_submit(%L::jsonb)',inp||'{"allowMissingEvidenceForTesting":false}'::jsonb),'ACTION_KEY_REUSED');
 PERFORM pg_temp.waiver_expect(format('select public.sampling_progress_submit(%L::jsonb)',inp||jsonb_build_object('actionKey',gen_random_uuid())),'STALE_REVISION');
 FOR denied IN SELECT DISTINCT ON(role) id FROM public.profiles WHERE role IN ('staff','supervisor') ORDER BY role,id LOOP
 PERFORM set_config('request.jwt.claim.sub',denied::text,true);
 PERFORM pg_temp.waiver_expect(format('select public.sampling_progress_submit(%L::jsonb)',inp),'FORBIDDEN');
 END LOOP;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 dec:=jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'expectedRevision',2,'attemptId',aid,'decision',CASE WHEN r.role='owner' THEN 'APPROVED' ELSE 'REJECTED' END,'audit',jsonb_build_object('clientReportedDate','2026-11-13','note','decision','evidenceRef',null));
 saved:=public.sampling_record_decision(dec);
 IF saved->'request'->>'stage'<>(CASE WHEN r.role='owner' THEN 'WAITING_CONFIRMATION' ELSE 'COMPLETED' END) THEN RAISE EXCEPTION 'decision lifecycle'; END IF;
 IF saved->'request'->'attempts'->0->>'evidenceWaivedForTesting'<>'true' THEN RAISE EXCEPTION 'audit lost'; END IF;
 PERFORM set_config('request.jwt.claim.sub',(SELECT id::text FROM public.profiles WHERE role='owner' LIMIT 1),true);
 PERFORM public.sampling_request_delete(jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'expectedRevision',3,'confirmationCode',saved->'request'->>'sampleCode'));
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 PERFORM pg_temp.waiver_expect(format('select public.sampling_progress_submit(%L::jsonb)',inp),'SAMPLE_DELETED');
 INSERT INTO sampling_waiver_results VALUES(r.role||': normal denied, opted submit/readback/audit, note/date required, forged rejected, roles, replay/stale, decision lifecycle, deletion tombstone',true);
 END LOOP;
 IF (SELECT count(*) FROM sampling_waiver_results)<>3 THEN RAISE EXCEPTION 'missing authorized roles'; END IF;
END $$;
SELECT jsonb_agg(to_jsonb(r)) assertions FROM sampling_waiver_results r;
ROLLBACK;
