-- Sampling Progress draft slice. Media and submission intentionally fail closed.
-- Target verified via Supabase MCP: ihmhxacmvvsqtnylnwrs.
ALTER TABLE public.sampling_attempts
 ADD COLUMN work_note text,
 ADD COLUMN media_refs jsonb,
 ADD COLUMN progress_recorded_by uuid REFERENCES public.profiles(id),
 ADD COLUMN progress_recorded_at timestamptz;

CREATE FUNCTION public.sampling_progress_save(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE actor uuid:=public.sampling_require_role(false); k uuid; rid uuid; aid uuid;
 req public.sampling_requests%ROWTYPE; rec public.sampling_action_receipts%ROWTYPE; result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN ('owner','inventory','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: size'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','note','mediaRefs']);
 k:=public.sampling_uuid(p_input->'actionKey'); rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId');
 PERFORM public.sampling_int(p_input->'expectedRevision');
 IF jsonb_typeof(p_input->'note') IS DISTINCT FROM 'string' OR length(p_input->>'note')>20000 OR jsonb_typeof(p_input->'mediaRefs') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_INPUT: progress'; END IF;
 -- No server-verified upload transport exists yet. Never accept client paths as proof.
 IF jsonb_array_length(p_input->'mediaRefs')<>0 THEN RAISE EXCEPTION 'UNVERIFIED_MEDIA'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||k::text,0));
 IF EXISTS(SELECT 1 FROM public.sampling_deletion_receipts WHERE actor_id=actor AND action_key=k) THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
 SELECT * INTO rec FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=k;
 IF FOUND THEN
  IF rec.result->>'deleted'='true' THEN RAISE EXCEPTION 'SAMPLE_DELETED'; END IF;
  IF rec.action_type<>'progress-draft' OR rec.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
  RETURN rec.result;
 END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.stage<>'PROGRESS' OR req.active_attempt_id IS DISTINCT FROM aid OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=aid AND request_id=rid AND stage='PROGRESS' AND decision IS NULL) THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 UPDATE public.sampling_attempts SET work_note=p_input->>'note',media_refs='[]'::jsonb,progress_recorded_by=actor,progress_recorded_at=clock_timestamp() WHERE id=aid;
 UPDATE public.sampling_requests SET revision=revision+1 WHERE id=rid;
 result:=jsonb_build_object('actionKey',k::text,'requestId',rid::text,'appliedRevision',req.revision+1,'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,k,'progress-draft',p_input,rid,result);
 RETURN result;
END $$;

CREATE FUNCTION public.sampling_progress_submit(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE actor uuid:=public.sampling_require_role(false);
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN ('owner','inventory','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 RAISE EXCEPTION 'SAMPLING_UPLOAD_NOT_CONFIGURED: verified media required';
END $$;
REVOKE ALL ON FUNCTION public.sampling_progress_save(jsonb),public.sampling_progress_submit(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sampling_progress_save(jsonb),public.sampling_progress_submit(jsonb) TO authenticated;

DO $$ DECLARE f text; anchor text; BEGIN
 SELECT pg_get_functiondef('public.sampling_project(uuid)'::regprocedure) INTO f;
 anchor:='''decision'',a.decision,''bomRevisions''';
 IF position(anchor IN f)=0 THEN RAISE EXCEPTION 'projection anchor changed'; END IF;
 EXECUTE replace(f,anchor,'''decision'',a.decision,''workNote'',a.work_note,''mediaRefs'',COALESCE(a.media_refs,''[]''::jsonb),''progressRecordedBy'',a.progress_recorded_by::text,''progressRecordedAt'',a.progress_recorded_at,''bomRevisions''');
 SELECT pg_get_functiondef('public.sampling_mutate(text,jsonb)'::regprocedure) INTO f;
 anchor:='IF att.stage<>''PROGRESS'' OR att.decision IS NOT NULL THEN';
 IF position(anchor IN f)=0 THEN RAISE EXCEPTION 'decision anchor changed'; END IF;
 EXECUTE replace(f,anchor,'IF att.stage<>''WAITING_CONFIRMATION'' OR att.decision IS NOT NULL THEN');
END $$;
