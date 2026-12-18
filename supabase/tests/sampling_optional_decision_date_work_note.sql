-- Local MCP: only REHEARSAL_PASS means success; the exception rolls back all fixtures.
DO $test$
DECLARE
  actor uuid; staff uuid; rid uuid:=gen_random_uuid(); aid uuid:=gen_random_uuid();
  base jsonb; payload jsonb; result jsonb; audit jsonb; media jsonb;
  started timestamptz:=clock_timestamp();
BEGIN
  IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  -- The approval trigger consumes a serial. RESTART is transactional, unlike nextval.
  ALTER SEQUENCE public.master_products_id_seq RESTART WITH 1900000000;
  SELECT id INTO STRICT actor FROM public.profiles WHERE role='owner' ORDER BY id LIMIT 1;
  SELECT id INTO STRICT staff FROM public.profiles WHERE role='staff' ORDER BY id LIMIT 1;
  INSERT INTO public.sampling_requests(id,sample_code,client_id,product,stage,active_attempt_id,created_by)
    SELECT rid,'SMPL_TEST-99999',client_id,'Optional fields rehearsal','PROGRESS',aid,actor
    FROM public.sampling_requests ORDER BY id LIMIT 1;
  INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,created_by,sample_code)
    VALUES(aid,rid,1,'PROGRESS',actor,'SMPL_TEST-99999_AT-1');
  base:=jsonb_build_object('requestId',rid,'attemptId',aid);
  payload:=base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',0,'note','','mediaRefs','[]'::jsonb);
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',staff::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',staff,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.sampling_progress_save(payload);
    RAISE EXCEPTION 'staff write accepted';
  EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  result:=public.sampling_progress_save(payload);
  IF result#>>'{request,attempts,0,workNote}' IS DISTINCT FROM '' THEN RAISE EXCEPTION 'blank draft lost'; END IF;
  payload:=payload||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',1);
  BEGIN
    PERFORM public.sampling_progress_submit(payload);
    RAISE EXCEPTION 'missing completion accepted';
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'INVALID_INPUT: completionDate' THEN RAISE; END IF; END;
  payload:=payload||jsonb_build_object('completionDate',current_date);
  BEGIN
    PERFORM public.sampling_progress_submit(payload);
    RAISE EXCEPTION 'missing evidence accepted';
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'INVALID_INPUT: evidence required' THEN RAISE; END IF; END;
  audit:='{"clientReportedDate":null,"note":"","evidenceRef":null}';
  BEGIN
    result:=public.sampling_progress_submit(payload||'{"allowMissingEvidenceForTesting":true}'::jsonb);
    RAISE EXCEPTION 'testing waiver accepted';
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'INVALID_INPUT: testing waiver disabled' THEN RAISE; END IF; END;
  media:=jsonb_build_object('path',rid::text||'/'||aid::text||'/'||gen_random_uuid()::text||'.jpg',
    'contentType','image/jpeg','mediaType','PHOTO','sizeBytes',1024);
  BEGIN
    PERFORM public.sampling_progress_submit(payload||jsonb_build_object('mediaRefs',jsonb_build_array(media||'{"path":"bad"}'::jsonb)));
    RAISE EXCEPTION 'bad media accepted';
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'INVALID_INPUT: media path' THEN RAISE; END IF; END;
  PERFORM public.sampling_media_reserve(base||(media-'mediaType'));
  RESET ROLE;
  SET LOCAL ROLE service_role;
  PERFORM public.sampling_media_verify(actor,media->>'path','rollback-only',1024,'image/jpeg');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  result:=public.sampling_progress_submit(payload||jsonb_build_object('mediaRefs',jsonb_build_array(media)));
  IF result#>>'{request,stage}' IS DISTINCT FROM 'WAITING_CONFIRMATION'
    OR result#>>'{request,attempts,0,workNote}' IS DISTINCT FROM ''
    OR result#>'{request,attempts,0,mediaRefs,0}' IS DISTINCT FROM media THEN RAISE EXCEPTION 'submit failed'; END IF;
  BEGIN
    result:=public.sampling_record_decision(base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',2,
      'decision','REJECTED','audit',audit||'{"note":"revise"}'::jsonb));
    IF result#>>'{request,stage}' IS DISTINCT FROM 'PROGRESS' THEN RAISE EXCEPTION 'rejection lost'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
  payload:=base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',2,'decision','APPROVED','audit',audit);
  BEGIN
    PERFORM public.sampling_record_decision(payload||'{"decision":"REJECTED"}'::jsonb);
    RAISE EXCEPTION 'missing reason accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'INVALID_INPUT: rejection reason' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.sampling_record_decision(jsonb_set(payload,'{audit,recordedAt}','"spoof"'));
    RAISE EXCEPTION 'spoof accepted';
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'INVALID_INPUT: fields' THEN RAISE; END IF; END;
  result:=public.sampling_record_decision(payload);
  IF public.sampling_record_decision(payload) IS DISTINCT FROM result THEN RAISE EXCEPTION 'replay changed'; END IF;
  result:=result#>'{request,attempts,0,decision,audit}';
  IF result->'clientReportedDate' IS DISTINCT FROM 'null'::jsonb OR result->>'recordedBy' IS DISTINCT FROM actor::text
    OR ((result->>'recordedAt')::timestamptz BETWEEN started AND clock_timestamp()) IS NOT TRUE THEN RAISE EXCEPTION 'bad audit'; END IF;
  PERFORM public.sampling_save_bom_draft(base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',3,
    'expectedBomRevision',0,'materialSource','CLIENT','lines','[{"id":"1","category":"fabric","materialId":"1","quantity":1,"unit":"m"}]'::jsonb));
  payload:=base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',4,'bomRevision',1,'audit',audit);
  BEGIN
    PERFORM public.sampling_confirm_bom(payload);
    RAISE EXCEPTION 'null BOM date accepted';
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'INVALID_INPUT: audit' THEN RAISE; END IF; END;
  result:=public.sampling_confirm_bom(jsonb_set(payload,'{audit,clientReportedDate}',to_jsonb(current_date)));
  IF result#>>'{request,stage}' IS DISTINCT FROM 'COMPLETED' THEN RAISE EXCEPTION 'not completed'; END IF;
  RESET ROLE;
  IF NOT EXISTS(SELECT FROM public.master_products WHERE sampling_attempt_id=aid) THEN RAISE EXCEPTION 'registration missing'; END IF;
  RAISE EXCEPTION 'REHEARSAL_PASS blank progress, evidence, waiver, decisions, master product and BOM completion';
END $test$;