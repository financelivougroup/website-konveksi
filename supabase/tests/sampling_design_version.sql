-- Local Supabase MCP, one statement. Only REHEARSAL_PASS indicates success (forced rollback).
DO $test$
DECLARE
  actor uuid; rid uuid; aid uuid; payload jsonb; fingerprint text; obj jsonb; p text; other_id uuid; v integer;
BEGIN
  IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  -- Compare every version/code pair in the projection to the original workbook UUID digest.
  SELECT encode(sha256(convert_to(string_agg(a.id::text||':'||(item->>'sampleCode')||':'||
    (item->>'designVersion'), '|' ORDER BY a.id), 'UTF8')), 'hex') INTO fingerprint
  FROM public.sampling_requests r
  CROSS JOIN LATERAL jsonb_array_elements(public.sampling_project(r.id)->'attempts') item
  JOIN public.sampling_attempts a ON a.id=(item->>'id')::uuid AND a.request_id=r.id
  WHERE substring(a.id::text,15,1)='5' -- imported UUIDv5 rows only
    AND item->'designVersion'=to_jsonb(a.design_version) AND item->>'sampleCode'=a.sample_code
    AND item->'sequence'=to_jsonb(a.sequence) AND item->>'stage'=a.stage
    AND item->>'workNote' IS NOT DISTINCT FROM a.work_note;
  IF fingerprint IS DISTINCT FROM '0a0b7a3ddf8e1c9a3edbe1495aa09560607e19cf6d85c5adfe20a3507a6e5dfe' THEN
    RAISE EXCEPTION 'version projection mismatch';
  END IF;
  SELECT id,request_id INTO STRICT aid,rid FROM public.sampling_attempts WHERE sample_code='SMPL_LVU-06_AT-14' AND design_version=3;
  BEGIN
    UPDATE public.sampling_attempts SET design_version=0 WHERE id=aid;
    RAISE EXCEPTION 'accepted zero version';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE public.sampling_attempts SET work_note='edited note' WHERE id=aid;
  SELECT id INTO STRICT actor FROM public.profiles WHERE role='owner' ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  payload:=public.sampling_get(jsonb_build_object('requestId',rid));
  IF NOT (payload->'attempts' @> jsonb_build_array(jsonb_build_object('id',aid,
    'designVersion',3,'workNote','edited note'))) THEN RAISE EXCEPTION 'edited note changed version'; END IF;
  payload:=public.sampling_create_request(jsonb_build_object('actionKey',gen_random_uuid(),
    'clientId','2','product','version test '||gen_random_uuid()));
  payload:=public.sampling_start_attempt(jsonb_build_object('actionKey',gen_random_uuid(),
    'requestId',payload->>'requestId','expectedRevision',0,'attemptId',gen_random_uuid()));
  IF payload#>'{request,attempts,0,designVersion}' IS DISTINCT FROM '1'::jsonb THEN
    RAISE EXCEPTION 'incorrect first version'; END IF;
  rid:=(payload->>'requestId')::uuid;
  aid:=(payload#>>'{request,attempts,0,id}')::uuid;
  payload:=jsonb_build_object('requestId',rid,'attemptId',aid,'actionKey',gen_random_uuid(),
    'expectedRevision',payload->'appliedRevision','note','','completionDate',current_date,'mediaRefs','[]'::jsonb);
  BEGIN
    PERFORM public.sampling_progress_submit(payload||'{"allowMissingEvidenceForTesting":true}'::jsonb);
    RAISE EXCEPTION 'waiver accepted';
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'INVALID_INPUT: testing waiver disabled' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.sampling_progress_submit(payload);
    RAISE EXCEPTION 'empty evidence accepted';
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'INVALID_INPUT: evidence required' THEN RAISE; END IF; END;
  PERFORM public.sampling_progress_save(payload);
  p:=rid||'/'||aid||'/'||gen_random_uuid()||'.png';
  obj:=jsonb_build_object('path',p,'contentType','image/png','sizeBytes',100);
  PERFORM public.sampling_media_reserve(obj||jsonb_build_object('requestId',rid,'attemptId',aid));
  payload:=payload||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',2,
    'mediaRefs',jsonb_build_array(obj||'{"mediaType":"PHOTO"}'::jsonb));
  BEGIN
    PERFORM public.sampling_progress_submit(payload);
    RAISE EXCEPTION 'reservation alone accepted';
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'UNVERIFIED_MEDIA' THEN RAISE; END IF; END;
  IF has_table_privilege('sampling_attempts','INSERT,UPDATE') OR has_table_privilege('sampling_media_objects','INSERT,UPDATE') THEN
    RAISE EXCEPTION 'direct write bypass'; END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.sampling_media_verify(actor,p,'rollback-only',100,'image/png');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  IF public.sampling_progress_submit(payload)#>>'{request,stage}' IS DISTINCT FROM 'WAITING_CONFIRMATION' THEN
    RAISE EXCEPTION 'submission failed'; END IF;
  RESET ROLE;
  SELECT id INTO STRICT other_id FROM public.sampling_requests WHERE client_id=1 LIMIT 1;
  INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,created_by,sample_code,design_version) VALUES
    (gen_random_uuid(),rid,2,'PROGRESS',actor,'SMPL_PROBE-01_AT-9',7),
    (gen_random_uuid(),rid,3,'PROGRESS',actor,'SMPL_PROBE-01_AT-10',3),
    (gen_random_uuid(),other_id,1000,'PROGRESS',actor,'SMPL_PROBE-01_AT-11',8),
    (gen_random_uuid(),rid,4,'PROGRESS',actor,'SMPL_PROBE-02_AT-12',9),
    (gen_random_uuid(),rid,5,'PROGRESS',actor,'SMPL_PROBE-01_AT-14',4);
  INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,created_by,sample_code)
    VALUES(gen_random_uuid(),rid,6,'PROGRESS',actor,'SMPL_PROBE-01_AT-13') RETURNING design_version INTO v;
  IF v IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'wrong predecessor: %',v; END IF;
  RAISE EXCEPTION 'REHEARSAL_PASS imports, numeric prior version, first attempt, draft, waiver, verification, submission';
END $test$;
