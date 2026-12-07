-- Additive contract; inspected live via Supabase MCP. No historical business updates.
ALTER TABLE public.sampling_attempts ADD COLUMN completion_date date, ADD COLUMN proof_pola text, ADD COLUMN pola_master text;
CREATE FUNCTION public.sampling_completion_date(v jsonb) RETURNS date LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE d date;
BEGIN
 IF v='null'::jsonb THEN RETURN NULL; END IF;
 IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR (v#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'INVALID_INPUT: completionDate'; END IF;
 BEGIN d:=(v#>>'{}')::date; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'INVALID_INPUT: completionDate'; END;
 IF to_char(d,'YYYY-MM-DD')<>v#>>'{}' THEN RAISE EXCEPTION 'INVALID_INPUT: completionDate'; END IF;
 RETURN d;
END $$;
DO $$ DECLARE f text; a text; BEGIN
 SELECT pg_get_functiondef('public.sampling_project(uuid)'::regprocedure) INTO f;
 a:='''workNote'',a.work_note'; IF position(a IN f)=0 THEN RAISE EXCEPTION 'projection drift'; END IF;
 EXECUTE replace(f,a,'''completionDate'',a.completion_date::text,''proofPola'',a.proof_pola,''polaMaster'',a.pola_master,'||a);
 SELECT pg_get_functiondef('public.sampling_mutate(text,jsonb)'::regprocedure) INTO f;
 a:='IF req.stage=''COMPLETED'' THEN'; IF position(a IN f)=0 THEN RAISE EXCEPTION 'completed guard drift'; END IF;
 f:=replace(f,a,'IF req.stage=''COMPLETED'' AND p_action<>''start'' THEN');
 a:='req.stage=''PROGRESS'' AND att.id IS NOT NULL'; IF position(a IN f)=0 THEN RAISE EXCEPTION 'retry guard drift'; END IF;
 f:=replace(f,a,'req.stage IN (''PROGRESS'',''COMPLETED'') AND att.id IS NOT NULL');
 a:='THEN ''WAITING_CONFIRMATION'' ELSE ''PROGRESS'' END'; IF position(a IN f)=0 THEN RAISE EXCEPTION 'decision stage drift'; END IF;
 EXECUTE replace(f,a,'THEN ''WAITING_CONFIRMATION'' ELSE ''COMPLETED'' END');
 SELECT pg_get_functiondef('public.sampling_progress_write(jsonb,boolean)'::regprocedure) INTO f;
 a:='sampling_check_keys(p_input,ARRAY[''actionKey'''; IF position(a IN f)=0 THEN RAISE EXCEPTION 'progress keys drift'; END IF;
 f:=replace(f,a,'sampling_check_keys(p_input - ''completionDate'',ARRAY[''actionKey''');
 a:='UPDATE public.sampling_attempts SET work_note='; IF position(a IN f)=0 THEN RAISE EXCEPTION 'progress update drift'; END IF;
 f:=replace(f,a,'IF p_input ? ''completionDate'' THEN PERFORM public.sampling_completion_date(p_input->''completionDate''); END IF; UPDATE public.sampling_attempts SET completion_date=CASE WHEN p_input ? ''completionDate'' THEN public.sampling_completion_date(p_input->''completionDate'') ELSE completion_date END,work_note=');
 EXECUTE f;
END $$;
CREATE FUNCTION public.sampling_waiting_details_save(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=public.sampling_require_role(false); k uuid; rid uuid; aid uuid; req public.sampling_requests%ROWTYPE; rec public.sampling_action_receipts%ROWTYPE; result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN ('owner','inventory','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: size'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','proofPola','polaMaster']);
 k:=public.sampling_uuid(p_input->'actionKey'); rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId'); PERFORM public.sampling_int(p_input->'expectedRevision');
 IF jsonb_typeof(p_input->'proofPola') NOT IN ('string','null') OR jsonb_typeof(p_input->'polaMaster') NOT IN ('string','null') OR length(p_input->>'polaMaster')>20000 THEN RAISE EXCEPTION 'INVALID_INPUT: waiting details'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||k::text,0));
 IF EXISTS(SELECT 1 FROM public.sampling_deletion_receipts WHERE actor_id=actor AND action_key=k) THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
 SELECT * INTO rec FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=k;
 IF FOUND THEN
  IF rec.result->>'deleted'='true' THEN RAISE EXCEPTION 'SAMPLE_DELETED'; END IF;
  IF rec.action_type<>'waiting-details' OR rec.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
  RETURN rec.result;
 END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.stage<>'WAITING_CONFIRMATION' OR req.active_attempt_id IS DISTINCT FROM aid OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=aid AND request_id=rid AND stage='WAITING_CONFIRMATION' AND decision IS NULL) THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 IF p_input->>'proofPola' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sampling_media_objects WHERE path=p_input->>'proofPola' AND request_id=rid AND attempt_id=aid AND verified_at IS NOT NULL) THEN RAISE EXCEPTION 'UNVERIFIED_MEDIA'; END IF;
 UPDATE public.sampling_attempts SET proof_pola=p_input->>'proofPola',pola_master=p_input->>'polaMaster' WHERE id=aid;
 UPDATE public.sampling_requests SET revision=revision+1 WHERE id=rid;
 result:=jsonb_build_object('actionKey',k::text,'requestId',rid::text,'appliedRevision',req.revision+1,'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,k,'waiting-details',p_input,rid,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.sampling_waiting_details_save(jsonb),public.sampling_completion_date(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sampling_waiting_details_save(jsonb) TO authenticated;
