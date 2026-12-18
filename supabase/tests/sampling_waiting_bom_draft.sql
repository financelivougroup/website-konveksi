-- Local Supabase MCP only. REHEARSAL_PASS deliberately rolls back the test.
DO $test$
DECLARE
  actor uuid; staff uuid; cid text; rid uuid; aid uuid:=gen_random_uuid(); next_id uuid:=gen_random_uuid();
  base jsonb; draft jsonb; receipt jsonb; result jsonb; confirmation jsonb; decision jsonb; po jsonb;
BEGIN
  IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  -- Approval registers a master product. Transactionally isolate its serial.
  ALTER SEQUENCE public.master_products_id_seq RESTART WITH 1900000000;
  SELECT id INTO STRICT actor FROM public.profiles WHERE role='inventory' ORDER BY id LIMIT 1;
  SELECT id INTO STRICT staff FROM public.profiles WHERE role='staff' ORDER BY id LIMIT 1;
  SELECT client_id::text INTO STRICT cid FROM public.sampling_client_numbers ORDER BY client_id LIMIT 1;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  result:=public.sampling_create_request(jsonb_build_object('actionKey',gen_random_uuid(),
    'clientId',cid,'product','Waiting BOM rehearsal '||gen_random_uuid()));
  rid:=(result->>'requestId')::uuid;
  base:=jsonb_build_object('requestId',rid,'attemptId',aid);
  PERFORM public.sampling_start_attempt(base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',0));
  draft:=base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',1,'expectedBomRevision',0,
    'materialSource','CLIENT','lines','[{"id":"1","category":"fabric","materialId":"1","quantity":1,"unit":"m"}]'::jsonb);
  BEGIN
    PERFORM public.sampling_save_bom_draft(draft);
    RAISE EXCEPTION 'Expected INVALID_STATE';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'INVALID_STATE' THEN RAISE; END IF;
  END;
  PERFORM public.sampling_progress_submit(base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',1,
    'note','','completionDate',current_date,'mediaRefs',jsonb_build_array(jsonb_build_object(
      'path',rid::text||'/'||aid::text||'/'||gen_random_uuid()::text||'.jpg',
      'contentType','image/jpeg','mediaType','PHOTO','sizeBytes',1024))));
  draft:=draft||'{"expectedRevision":2}'::jsonb;
  PERFORM set_config('request.jwt.claim.sub',staff::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',staff,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.sampling_save_bom_draft(draft);
    RAISE EXCEPTION 'Expected FORBIDDEN';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  BEGIN
    PERFORM public.sampling_save_bom_draft(draft||'{"materialSource":"OTHER"}'::jsonb);
    RAISE EXCEPTION 'Expected INVALID_INPUT: materialSource';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM<>'INVALID_INPUT: materialSource' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.sampling_save_bom_draft(jsonb_set(draft,'{lines,0,quantity}','0'));
    RAISE EXCEPTION 'Expected INVALID_INPUT: quantity';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM<>'INVALID_INPUT: quantity' THEN RAISE; END IF;
  END;
  receipt:=public.sampling_save_bom_draft(draft);
  IF public.sampling_save_bom_draft(draft) IS DISTINCT FROM receipt
    OR receipt->>'appliedRevision' IS DISTINCT FROM '3'
    OR receipt#>>'{request,stage}' IS DISTINCT FROM 'WAITING_CONFIRMATION'
    OR receipt#>'{request,attempts,0,decision}' IS DISTINCT FROM 'null'::jsonb
    OR receipt#>'{request,attempts,0,bomRevisions,0}' IS DISTINCT FROM
       jsonb_build_object('revision',1,'lines',draft->'lines','materialSource','CLIENT','confirmation',null)
    THEN RAISE EXCEPTION 'bad draft receipt'; END IF;
  draft:=draft||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',3);
  BEGIN
    PERFORM public.sampling_save_bom_draft(draft);
    RAISE EXCEPTION 'Expected STALE_BOM_REVISION';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'STALE_BOM_REVISION' THEN RAISE; END IF;
  END;
  confirmation:=base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',3,'bomRevision',1,
    'audit',jsonb_build_object('clientReportedDate',current_date,'note','','evidenceRef',null));
  po:=jsonb_build_object('selection',base||jsonb_build_object('clientId',cid,'bomRevision',1),
    'order','{"id":null,"productionCode":null,"clientProductionCode":null,"productId":null,
      "product":"probe","brand":"probe","variations":[],"components":[]}'::jsonb);
  BEGIN
    PERFORM public.sampling_confirm_bom(confirmation);
    RAISE EXCEPTION 'Expected INVALID_STATE';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'INVALID_STATE' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.order_entry_save_with_sample(po);
    RAISE EXCEPTION 'Expected INELIGIBLE_SAMPLE';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'INELIGIBLE_SAMPLE' THEN RAISE; END IF;
  END;
  decision:=base||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',3,
    'decision','REJECTED','audit','{"clientReportedDate":null,"note":"revise","evidenceRef":null}'::jsonb);
  -- Fork at the same undecided draft, then undo only the rejection branch.
  BEGIN
    result:=public.sampling_record_decision(decision);
    IF result#>>'{request,stage}' IS DISTINCT FROM 'PROGRESS' THEN RAISE EXCEPTION 'bad rejection'; END IF;
    draft:=draft||'{"expectedRevision":4,"expectedBomRevision":1}'::jsonb;
    confirmation:=confirmation||'{"expectedRevision":4}'::jsonb;
    BEGIN
      PERFORM public.sampling_save_bom_draft(draft);
      RAISE EXCEPTION 'Expected INVALID_STATE';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM<>'INVALID_STATE' THEN RAISE; END IF;
    END;
    BEGIN
      PERFORM public.sampling_confirm_bom(confirmation);
      RAISE EXCEPTION 'Expected INVALID_STATE';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM<>'INVALID_STATE' THEN RAISE; END IF;
    END;
    BEGIN
      PERFORM public.order_entry_save_with_sample(po);
      RAISE EXCEPTION 'Expected INELIGIBLE_SAMPLE';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM<>'INELIGIBLE_SAMPLE' THEN RAISE; END IF;
    END;
    result:=public.sampling_start_attempt(jsonb_build_object('actionKey',gen_random_uuid(),
      'requestId',rid,'attemptId',next_id,'expectedRevision',4));
    IF result#>>'{request,activeAttemptId}' IS DISTINCT FROM next_id::text
      OR result#>>'{request,attempts,0,decision,value}' IS DISTINCT FROM 'REJECTED'
      OR result#>'{request,attempts,0,bomRevisions}' IS DISTINCT FROM receipt#>'{request,attempts,0,bomRevisions}'
      OR result#>'{request,attempts,1,bomRevisions}' IS DISTINCT FROM '[]'::jsonb
      THEN RAISE EXCEPTION 'incorrect draft history'; END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL; END;
  result:=public.sampling_record_decision(decision||'{"decision":"APPROVED"}'::jsonb);
  IF result#>>'{request,stage}' IS DISTINCT FROM 'WAITING_CONFIRMATION'
    OR result#>'{request,attempts,0,bomRevisions}' IS DISTINCT FROM receipt#>'{request,attempts,0,bomRevisions}'
    THEN RAISE EXCEPTION 'approval changed draft'; END IF;
  BEGIN
    PERFORM public.order_entry_save_with_sample(po);
    RAISE EXCEPTION 'Expected INELIGIBLE_SAMPLE';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'INELIGIBLE_SAMPLE' THEN RAISE; END IF;
  END;
  confirmation:=confirmation||'{"expectedRevision":4}'::jsonb;
  result:=public.sampling_confirm_bom(confirmation);
  IF result#>>'{request,stage}' IS DISTINCT FROM 'COMPLETED'
    OR result#>>'{request,attempts,0,bomRevisions,0,confirmation,recordedBy}' IS DISTINCT FROM actor::text
    THEN RAISE EXCEPTION 'confirmation failed'; END IF;
  -- Deliberately wrong identity reaches the guard immediately AFTER sample eligibility.
  BEGIN
    PERFORM public.order_entry_save_with_sample(po);
    RAISE EXCEPTION 'Expected SAMPLE_IDENTITY_MISMATCH';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'SAMPLE_IDENTITY_MISMATCH' THEN RAISE; END IF;
  END;
  RAISE EXCEPTION 'REHEARSAL_PASS waiting draft, validation, rejection history, retry isolation, approval, confirmation, PO eligibility';
END $test$;
