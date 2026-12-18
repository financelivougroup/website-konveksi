-- Run as one statement via local Supabase MCP only. Success is a deliberate rollback exception.
DO $test$
DECLARE
  actor uuid; rid uuid; aid uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid();
  payload jsonb; first_receipt jsonb; started jsonb; retried jsonb; result jsonb; filter jsonb;
  label text:='workcode test '||gen_random_uuid();
  n integer; baseline integer; prefix text; old_code text;
BEGIN
  IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  SELECT id INTO STRICT actor FROM public.profiles WHERE role='owner' ORDER BY id LIMIT 1;
  SELECT last_product INTO STRICT baseline FROM public.sampling_client_numbers WHERE client_id=2;
  SELECT last_attempt INTO STRICT n FROM public.sampling_product_numbers WHERE client_id=2 AND product_number=14;
  prefix:='SMPL_CSC-'||(baseline+1)||'_AT-';
  SELECT legacy_sample_code INTO STRICT old_code FROM public.sampling_requests WHERE sample_code='SMPL_CSC-14_AT-1';
  BEGIN
    INSERT INTO public.sampling_client_numbers VALUES(-999,'CSC',0);
    RAISE EXCEPTION 'suffix collision accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.sampling_product_numbers VALUES(2,label,14,1);
    RAISE EXCEPTION 'product collision accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    UPDATE public.sampling_attempts SET sample_code='SMPL_CSC-14_AT-1' WHERE sample_code='SMPL_CSC-14_AT-2';
    RAISE EXCEPTION 'attempt collision accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.sampling_allocate_code(2,label);
    RAISE EXCEPTION 'private allocator exposed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  filter:='{"clientId":null,"stage":null,"afterRequestId":null,"limit":100}';
  IF NOT (public.sampling_list(filter||jsonb_build_object('search',old_code))->'items' @>
    '[{"sampleCode":"SMPL_CSC-14_AT-1"}]'::jsonb) THEN RAISE EXCEPTION 'legacy search'; END IF;
  result:=public.sampling_create_request(jsonb_build_object('actionKey',gen_random_uuid(),'clientId','2','product',E'  STRAP\tTOP  pleats '));
  IF result#>>'{request,sampleCode}' IS DISTINCT FROM 'SMPL_CSC-14_AT-'||(n+1) THEN RAISE EXCEPTION 'imported counter'; END IF;
  payload:=jsonb_build_object('actionKey',gen_random_uuid(),'clientId','2','product',label);
  first_receipt:=public.sampling_create_request(payload);
  rid:=(first_receipt->>'requestId')::uuid;
  IF first_receipt#>>'{request,sampleCode}' IS DISTINCT FROM prefix||1 OR public.sampling_create_request(payload) IS DISTINCT FROM first_receipt THEN RAISE EXCEPTION 'creation'; END IF;
  BEGIN
    PERFORM public.sampling_create_request(payload||jsonb_build_object('product',label||'!'));
    RAISE EXCEPTION 'action key reused';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACTION_KEY_REUSED' THEN RAISE; END IF; END;
  started:=public.sampling_start_attempt(jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'expectedRevision',0,'attemptId',aid));
  IF started#>>'{request,attempts,0,sampleCode}' IS DISTINCT FROM prefix||1 THEN RAISE EXCEPTION 'initial start'; END IF;
  PERFORM public.sampling_record_decision(jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'expectedRevision',1,'attemptId',aid,
    'decision','REJECTED','audit',jsonb_build_object('clientReportedDate','2026-12-01','note','test','evidenceRef',null)));
  result:=public.sampling_create_request(payload||jsonb_build_object('actionKey',gen_random_uuid(),'product',upper(label)));
  IF result#>>'{request,sampleCode}' IS DISTINCT FROM prefix||2 THEN RAISE EXCEPTION 'second request'; END IF;
  result:=public.sampling_create_request(payload||jsonb_build_object('actionKey',gen_random_uuid(),'clientId','1'));
  IF result#>>'{request,sampleCode}' NOT LIKE 'SMPL\_LVU-%\_AT-1' THEN RAISE EXCEPTION 'other client'; END IF;
  result:=public.sampling_create_request(payload||jsonb_build_object('actionKey',gen_random_uuid(),'product',label||'!'));
  IF result#>>'{request,sampleCode}' IS DISTINCT FROM 'SMPL_CSC-'||(baseline+2)||'_AT-1' THEN RAISE EXCEPTION 'punctuation'; END IF;
  payload:=jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'expectedRevision',2,'attemptId',second_id);
  retried:=public.sampling_start_attempt(payload);
  IF retried#>>'{request,sampleCode}' IS DISTINCT FROM prefix||3 OR retried#>>'{request,attempts,0,sampleCode}' IS DISTINCT FROM prefix||1
    OR retried#>>'{request,attempts,1,sampleCode}' IS DISTINCT FROM prefix||3 OR retried#>>'{request,attempts,1,sequence}' IS DISTINCT FROM '2'
    OR public.sampling_start_attempt(payload) IS DISTINCT FROM retried THEN RAISE EXCEPTION 'retry history'; END IF;
  IF public.sampling_get(jsonb_build_object('requestId',rid)) IS DISTINCT FROM retried->'request' THEN RAISE EXCEPTION 'readback'; END IF;
  IF public.sampling_action_get(jsonb_build_object('actionKey',first_receipt->>'actionKey')) IS DISTINCT FROM first_receipt THEN RAISE EXCEPTION 'receipt drift'; END IF;
  IF public.sampling_billing_get(jsonb_build_object('requestId',rid))#>>'{candidates,0,sampleCode}' IS DISTINCT FROM prefix||1 THEN RAISE EXCEPTION 'billing history'; END IF;
  IF public.sampling_list(filter||jsonb_build_object('search',lower(prefix)||1))#>>'{items,0,sampleCode}' IS DISTINCT FROM prefix||3 THEN RAISE EXCEPTION 'historical search'; END IF;
  payload:=jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'expectedRevision',3,'confirmationCode',prefix||1);
  BEGIN
    PERFORM public.sampling_request_delete(payload);
    RAISE EXCEPTION 'accepted stale confirmation';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'CONFIRMATION_MISMATCH' THEN RAISE; END IF; END;
  payload:=payload||jsonb_build_object('confirmationCode',prefix||3);
  result:=public.sampling_request_delete(payload);
  IF result->>'deleted' IS DISTINCT FROM 'true' OR public.sampling_request_delete(payload) IS DISTINCT FROM result THEN RAISE EXCEPTION 'delete'; END IF;
  result:=public.sampling_create_request(jsonb_build_object('actionKey',gen_random_uuid(),'clientId','2','product',label));
  IF result#>>'{request,sampleCode}' IS DISTINCT FROM prefix||4 THEN RAISE EXCEPTION 'deleted code reused'; END IF;
  RAISE EXCEPTION 'REHEARSAL_PASS sampling workcodes, history, search, receipts, deletion, ACL and uniqueness';
END $test$;
