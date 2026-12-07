-- MCP-inspected cloud target ihmhxacmvvsqtnylnwrs; additive verified R2 evidence.
CREATE TABLE public.sampling_media_objects (
 path text PRIMARY KEY, request_id uuid NOT NULL, attempt_id uuid NOT NULL,
 actor_id uuid NOT NULL, content_type text NOT NULL, size_bytes bigint NOT NULL CHECK(size_bytes BETWEEN 1 AND 20971520),
 etag text, verified_at timestamptz, reserved_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sampling_media_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sampling_media_objects FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.sampling_media_reserve(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=public.sampling_require_role(false); rid uuid; aid uuid; p text; ct text; sz bigint; ext text; req public.sampling_requests%ROWTYPE; obj public.sampling_media_objects%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN ('owner','inventory','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['requestId','attemptId','path','contentType','sizeBytes']);
 rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId'); p:=p_input->>'path'; ct:=p_input->>'contentType';
 IF jsonb_typeof(p_input->'sizeBytes') IS DISTINCT FROM 'number' OR (p_input->>'sizeBytes') !~ '^[1-9][0-9]{0,7}$' THEN RAISE EXCEPTION 'INVALID_INPUT: size'; END IF;
 sz:=(p_input->>'sizeBytes')::bigint;
 ext:=CASE ct WHEN 'image/jpeg' THEN 'jpe?g' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' WHEN 'video/mp4' THEN 'mp4' WHEN 'video/webm' THEN 'webm' END;
 IF jsonb_typeof(p_input->'path') IS DISTINCT FROM 'string' OR jsonb_typeof(p_input->'contentType') IS DISTINCT FROM 'string' OR ext IS NULL OR sz>20971520 OR p !~ ('^'||rid::text||'/'||aid::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.('||ext||')$') THEN RAISE EXCEPTION 'INVALID_INPUT: media'; END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.stage<>'PROGRESS' OR req.active_attempt_id IS DISTINCT FROM aid OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=aid AND request_id=rid AND stage='PROGRESS' AND decision IS NULL) THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 IF EXISTS(SELECT 1 FROM public.deletion_cleanup_jobs j,jsonb_array_elements(j.original_files) f WHERE f->>'bucket'='sampling-evidence' AND f->>'path'=p) THEN RAISE EXCEPTION 'MEDIA_KEY_RETIRED'; END IF;
 SELECT * INTO obj FROM public.sampling_media_objects WHERE path=p;
 IF FOUND THEN
  IF obj.request_id<>rid OR obj.attempt_id<>aid OR obj.actor_id<>actor OR obj.content_type<>ct OR obj.size_bytes<>sz THEN RAISE EXCEPTION 'MEDIA_RESERVATION_MISMATCH'; END IF;
 ELSE
  INSERT INTO public.sampling_media_objects(path,request_id,attempt_id,actor_id,content_type,size_bytes) VALUES(p,rid,aid,actor,ct,sz);
 END IF;
 RETURN jsonb_build_object('requestId',rid,'attemptId',aid,'path',p,'actorId',actor,'contentType',ct,'sizeBytes',sz);
END $$;

CREATE FUNCTION public.sampling_media_verify(p_actor uuid,p_path text,p_etag text,p_size_bytes bigint,p_content_type text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE obj public.sampling_media_objects%ROWTYPE; req public.sampling_requests%ROWTYPE;
BEGIN
 SELECT * INTO obj FROM public.sampling_media_objects WHERE path=p_path;
 IF NOT FOUND THEN RAISE EXCEPTION 'UNVERIFIED_MEDIA'; END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=obj.request_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.stage<>'PROGRESS' OR req.active_attempt_id IS DISTINCT FROM obj.attempt_id OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=obj.attempt_id AND request_id=req.id AND stage='PROGRESS' AND decision IS NULL) THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND role IN ('owner','inventory','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_actor IS DISTINCT FROM obj.actor_id OR p_size_bytes IS DISTINCT FROM obj.size_bytes OR p_content_type IS DISTINCT FROM obj.content_type OR nullif(btrim(p_etag),'') IS NULL OR length(p_etag)>256 OR (obj.etag IS NOT NULL AND obj.etag<>p_etag) THEN RAISE EXCEPTION 'MEDIA_VERIFICATION_MISMATCH'; END IF;
 UPDATE public.sampling_media_objects SET etag=p_etag,verified_at=COALESCE(verified_at,clock_timestamp()) WHERE path=p_path;
 RETURN jsonb_build_object('requestId',obj.request_id,'attemptId',obj.attempt_id,'path',p_path,'actorId',p_actor,'contentType',obj.content_type,'sizeBytes',obj.size_bytes);
END $$;

CREATE FUNCTION public.sampling_progress_write(p_input jsonb,p_submit boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=public.sampling_require_role(false); k uuid; rid uuid; aid uuid; req public.sampling_requests%ROWTYPE; rec public.sampling_action_receipts%ROWTYPE; result jsonb; m jsonb; typ text:=CASE WHEN p_submit THEN 'progress-submit' ELSE 'progress-draft' END;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN ('owner','inventory','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: size'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','note','mediaRefs']);
 k:=public.sampling_uuid(p_input->'actionKey'); rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId'); PERFORM public.sampling_int(p_input->'expectedRevision');
 IF jsonb_typeof(p_input->'note') IS DISTINCT FROM 'string' OR length(p_input->>'note')>20000 OR jsonb_typeof(p_input->'mediaRefs') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_INPUT: progress'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||k::text,0));
 IF EXISTS(SELECT 1 FROM public.sampling_deletion_receipts WHERE actor_id=actor AND action_key=k) THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
 SELECT * INTO rec FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=k;
 IF FOUND THEN
  IF rec.result->>'deleted'='true' THEN RAISE EXCEPTION 'SAMPLE_DELETED'; END IF;
  IF rec.action_type<>typ OR rec.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
  RETURN rec.result;
 END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.stage<>'PROGRESS' OR req.active_attempt_id IS DISTINCT FROM aid OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=aid AND request_id=rid AND stage='PROGRESS' AND decision IS NULL) THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 IF jsonb_array_length(p_input->'mediaRefs')>100 OR (p_submit AND (btrim(p_input->>'note')='' OR jsonb_array_length(p_input->'mediaRefs')=0)) THEN RAISE EXCEPTION 'INVALID_INPUT: note and evidence required'; END IF;
 IF (SELECT count(DISTINCT value->>'path') FROM jsonb_array_elements(p_input->'mediaRefs'))<>jsonb_array_length(p_input->'mediaRefs') THEN RAISE EXCEPTION 'INVALID_INPUT: duplicate media'; END IF;
 FOR m IN SELECT value FROM jsonb_array_elements(p_input->'mediaRefs') LOOP
  PERFORM public.sampling_check_keys(m,ARRAY['path','contentType','mediaType','sizeBytes']);
  IF NOT EXISTS(SELECT 1 FROM public.sampling_media_objects o WHERE o.path=m->>'path' AND o.request_id=rid AND o.attempt_id=aid AND o.verified_at IS NOT NULL AND to_jsonb(o.content_type)=m->'contentType' AND to_jsonb(o.size_bytes)=m->'sizeBytes' AND to_jsonb(CASE WHEN o.content_type LIKE 'image/%' THEN 'image' ELSE 'video' END)=m->'mediaType') THEN RAISE EXCEPTION 'UNVERIFIED_MEDIA'; END IF;
 END LOOP;
 UPDATE public.sampling_attempts SET work_note=p_input->>'note',media_refs=p_input->'mediaRefs',progress_recorded_by=actor,progress_recorded_at=clock_timestamp(),stage=CASE WHEN p_submit THEN 'WAITING_CONFIRMATION' ELSE 'PROGRESS' END WHERE id=aid;
 UPDATE public.sampling_requests SET revision=revision+1,stage=CASE WHEN p_submit THEN 'WAITING_CONFIRMATION' ELSE 'PROGRESS' END WHERE id=rid;
 result:=jsonb_build_object('actionKey',k::text,'requestId',rid::text,'appliedRevision',req.revision+1,'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,k,typ,p_input,rid,result);
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.sampling_progress_save(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT public.sampling_progress_write(p_input,false) $$;
CREATE OR REPLACE FUNCTION public.sampling_progress_submit(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT public.sampling_progress_write(p_input,true) $$;
REVOKE ALL ON FUNCTION public.sampling_media_reserve(jsonb),public.sampling_media_verify(uuid,text,text,bigint,text),public.sampling_progress_write(jsonb,boolean),public.sampling_progress_save(jsonb),public.sampling_progress_submit(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.sampling_media_reserve(jsonb),public.sampling_progress_save(jsonb),public.sampling_progress_submit(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sampling_media_verify(uuid,text,text,bigint,text) TO service_role;

-- Preserve exact approved deletion guards and terminal receipts; enqueue even reservations.
DO $$ DECLARE f text; anchor text:='UPDATE public.sampling_requests SET active_attempt_id=NULL WHERE id=rid;'; BEGIN
 SELECT pg_get_functiondef('public.sampling_request_delete(jsonb)'::regprocedure) INTO f;
 IF position(anchor IN f)=0 THEN RAISE EXCEPTION 'deletion anchor changed'; END IF;
 EXECUTE replace(f,anchor,$patch$INSERT INTO public.deletion_cleanup_jobs(created_by,remaining_files,original_files)
 SELECT actor,files,files FROM (SELECT jsonb_agg(jsonb_build_object('bucket','sampling-evidence','path',path,'backend','r2') ORDER BY path) files FROM public.sampling_media_objects WHERE request_id=rid) q WHERE files IS NOT NULL;
 DELETE FROM public.sampling_media_objects WHERE request_id=rid;
 UPDATE public.sampling_requests SET active_attempt_id=NULL WHERE id=rid;$patch$);
 SELECT pg_get_functiondef('public.permanent_delete_file_referenced(text,text)'::regprocedure) INTO f;
 anchor:='ELSE true END';
 IF position(anchor IN f)=0 THEN RAISE EXCEPTION 'cleanup reference anchor changed'; END IF;
 EXECUTE replace(f,anchor,'WHEN ''sampling-evidence'' THEN EXISTS(SELECT FROM public.sampling_media_objects WHERE path=p_path) ELSE true END');
END $$;
