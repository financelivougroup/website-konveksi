-- Photo Design Sample for the REQUEST stage: verified upload + durable association.
-- Additive only. Mirrors the PROGRESS evidence pattern in
-- 2026-11-13-sampling-verified-media.sql, but those RPCs require an active PROGRESS
-- attempt, so they cannot be reused before any attempt exists. This migration adds a
-- REQUEST-stage media table with its own reserve (caller JWT) / verify (service role)
-- pair, and extends sampling_validate_request_details + sampling_mutate so a
-- request_details.designPhoto reference is accepted ONLY when it exactly matches a
-- verified row for that same request. The canonical 2026-12-13 definitions are
-- superseded below with OR REPLACE, so the live definitions change regardless of the
-- 2026-12-16 tranche copies.
BEGIN;

CREATE TABLE IF NOT EXISTS public.sampling_request_media_objects (
 path text PRIMARY KEY, request_id uuid NOT NULL REFERENCES public.sampling_requests(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind='design'), actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp')),
 size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 20971520),
 etag text, reserved_at timestamptz NOT NULL DEFAULT now(), verified_at timestamptz
);
CREATE INDEX IF NOT EXISTS sampling_request_media_objects_request_idx
 ON public.sampling_request_media_objects(request_id, verified_at);
ALTER TABLE public.sampling_request_media_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sampling_request_media_objects FROM PUBLIC, anon, authenticated, service_role;

-- designPhoto shape guard shared by the details/create branches. A null designPhoto is
-- an explicit clear; any object must match its verified media row field-for-field.
CREATE OR REPLACE FUNCTION public.sampling_validate_design_photo(p_details jsonb,p_request_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE photo jsonb; media public.sampling_request_media_objects%ROWTYPE;
BEGIN
 IF NOT (p_details ? 'designPhoto') OR p_details->'designPhoto'='null'::jsonb THEN RETURN; END IF;
 photo:=p_details->'designPhoto';
 IF jsonb_typeof(photo) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'INVALID_INPUT: designPhoto' USING ERRCODE='22023'; END IF;
 PERFORM public.sampling_check_keys(photo,ARRAY['path','fileName','contentType','sizeBytes']);
 IF jsonb_typeof(photo->'path') IS DISTINCT FROM 'string'
  OR jsonb_typeof(photo->'fileName') IS DISTINCT FROM 'string' OR btrim(photo->>'fileName')=''
  OR jsonb_typeof(photo->'contentType') IS DISTINCT FROM 'string'
  OR jsonb_typeof(photo->'sizeBytes') IS DISTINCT FROM 'number' THEN
  RAISE EXCEPTION 'INVALID_INPUT: designPhoto' USING ERRCODE='22023'; END IF;
 IF p_request_id IS NULL THEN RETURN; END IF;
 IF (photo->>'path') !~ ('^'||p_request_id::text||'/design/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') THEN
  RAISE EXCEPTION 'INVALID_INPUT: designPhoto path' USING ERRCODE='22023'; END IF;
 SELECT * INTO media FROM public.sampling_request_media_objects WHERE path=photo->>'path';
 IF NOT FOUND OR media.request_id IS DISTINCT FROM p_request_id OR media.verified_at IS NULL
  OR media.content_type IS DISTINCT FROM photo->>'contentType'
  OR media.size_bytes IS DISTINCT FROM (photo->>'sizeBytes')::bigint THEN
  RAISE EXCEPTION 'INVALID_INPUT: designPhoto unverified' USING ERRCODE='22023'; END IF;
END $fn$;

-- Validator extended with the designPhoto shape (association check stays in sampling_mutate,
-- which knows the request id; create validates shape only because the id is server-generated).
CREATE OR REPLACE FUNCTION public.sampling_validate_request_details(p_details jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE l jsonb; k text; q double precision;
BEGIN
 IF jsonb_typeof(p_details) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'INVALID_INPUT: requestDetails' USING ERRCODE='22023'; END IF;
 PERFORM public.sampling_check_keys(p_details - 'picClient' - 'designPhoto',ARRAY['size','requestDate','materialSource','materials','additionalItems']);
 IF p_details ? 'picClient' AND jsonb_typeof(p_details->'picClient') IS DISTINCT FROM 'string' THEN
  RAISE EXCEPTION 'INVALID_INPUT: picClient' USING ERRCODE='22023'; END IF;
 PERFORM public.sampling_validate_design_photo(p_details,NULL);
 FOREACH k IN ARRAY ARRAY['size','requestDate','materialSource','additionalItems'] LOOP
  IF jsonb_typeof(p_details->k) IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION 'INVALID_INPUT: requestDetails string' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF btrim(p_details->>'size')='' THEN RAISE EXCEPTION 'INVALID_INPUT: size' USING ERRCODE='22023'; END IF;
 IF (p_details->>'materialSource' IN ('CLIENT','KONVEKSI')) IS NOT TRUE THEN
  RAISE EXCEPTION 'INVALID_INPUT: materialSource' USING ERRCODE='22023'; END IF;
 PERFORM public.sampling_date(p_details->'requestDate');
 IF jsonb_typeof(p_details->'materials') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_details->'materials') NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'INVALID_INPUT: materials' USING ERRCODE='22023'; END IF;
 FOR l IN SELECT value FROM jsonb_array_elements(p_details->'materials') LOOP
  PERFORM public.sampling_check_keys(l,ARRAY['materialId','name','category','quantity','unit']);
  FOREACH k IN ARRAY ARRAY['materialId','name','category','unit'] LOOP
   IF jsonb_typeof(l->k) IS DISTINCT FROM 'string' OR btrim(l->>k)='' THEN
    RAISE EXCEPTION 'INVALID_INPUT: material string' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF jsonb_typeof(l->'quantity') IS DISTINCT FROM 'number' THEN
   RAISE EXCEPTION 'INVALID_INPUT: quantity' USING ERRCODE='22023'; END IF;
  q:=(l->>'quantity')::double precision;
  IF q<=0 OR q='Infinity'::double precision OR q='-Infinity'::double precision OR q='NaN'::double precision THEN
   RAISE EXCEPTION 'INVALID_INPUT: quantity' USING ERRCODE='22023'; END IF;
 END LOOP;
END $fn$;

-- Reserve (authenticated, original caller JWT): REQUEST stage only, no active attempt yet.
CREATE OR REPLACE FUNCTION public.sampling_request_design_photo_reserve(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor uuid; v_request uuid; v_path text; v_type text; v_size bigint; req public.sampling_requests%ROWTYPE;
BEGIN
 actor:=public.sampling_require_role(false);
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_INPUT: input' USING ERRCODE='22023'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['requestId','kind','path','contentType','sizeBytes']);
 IF p_input->>'kind' IS DISTINCT FROM 'design' THEN RAISE EXCEPTION 'INVALID_INPUT: kind' USING ERRCODE='22023'; END IF;
 v_request:=public.sampling_uuid(p_input->'requestId'); v_path:=p_input->>'path'; v_type:=p_input->>'contentType';
 IF jsonb_typeof(p_input->'path') IS DISTINCT FROM 'string' OR jsonb_typeof(p_input->'contentType') IS DISTINCT FROM 'string'
  OR jsonb_typeof(p_input->'sizeBytes') IS DISTINCT FROM 'number' THEN
  RAISE EXCEPTION 'INVALID_INPUT: media' USING ERRCODE='22023'; END IF;
 v_size:=public.sampling_int(p_input->'sizeBytes');
 IF v_size NOT BETWEEN 1 AND 20971520 OR v_type NOT IN ('image/jpeg','image/png','image/webp')
  OR v_path !~ ('^'||v_request::text||'/design/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
  OR NOT ((v_type='image/jpeg' AND v_path LIKE '%.jpg') OR (v_type='image/png' AND v_path LIKE '%.png') OR (v_type='image/webp' AND v_path LIKE '%.webp')) THEN
  RAISE EXCEPTION 'INVALID_INPUT: media' USING ERRCODE='22023'; END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=v_request FOR UPDATE;
 IF NOT FOUND OR req.stage<>'REQUEST' OR req.active_attempt_id IS NOT NULL THEN
  RAISE EXCEPTION 'INVALID_STATE: request design photo' USING ERRCODE='22023'; END IF;
 INSERT INTO public.sampling_request_media_objects(path,request_id,kind,actor_id,content_type,size_bytes)
 VALUES(v_path,v_request,'design',actor,v_type,v_size)
 ON CONFLICT (path) DO NOTHING RETURNING path INTO v_path;
 IF NOT FOUND THEN RAISE EXCEPTION 'MEDIA_ALREADY_RESERVED' USING ERRCODE='23505'; END IF;
 RETURN jsonb_build_object('requestId',v_request::text,'kind','design','path',v_path,'contentType',v_type,'sizeBytes',v_size);
END $fn$;

-- Verify (service_role only): re-checks the REQUEST lifecycle before stamping verified_at.
CREATE OR REPLACE FUNCTION public.sampling_request_design_photo_verify(
 p_actor uuid,p_path text,p_etag text,p_size_bytes bigint,p_content_type text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE media public.sampling_request_media_objects%ROWTYPE; req public.sampling_requests%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'FORBIDDEN: verify' USING ERRCODE='42501'; END IF;
 IF p_actor IS NULL OR p_path IS NULL OR p_etag IS NULL OR btrim(p_etag)=''
  OR p_size_bytes NOT BETWEEN 1 AND 20971520
  OR p_content_type NOT IN ('image/jpeg','image/png','image/webp') THEN
  RAISE EXCEPTION 'INVALID_INPUT: verify' USING ERRCODE='22023'; END IF;
 SELECT * INTO media FROM public.sampling_request_media_objects WHERE path=p_path FOR UPDATE;
 IF NOT FOUND OR media.actor_id IS DISTINCT FROM p_actor OR media.content_type IS DISTINCT FROM p_content_type
  OR media.size_bytes<>p_size_bytes THEN RAISE EXCEPTION 'MEDIA_MISMATCH' USING ERRCODE='23514'; END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=media.request_id FOR UPDATE;
 IF NOT FOUND OR req.stage<>'REQUEST' OR req.active_attempt_id IS NOT NULL THEN
  RAISE EXCEPTION 'INVALID_STATE: request design photo' USING ERRCODE='22023'; END IF;
 UPDATE public.sampling_request_media_objects SET etag=p_etag,verified_at=now()
 WHERE path=p_path AND verified_at IS NULL RETURNING * INTO media;
 IF NOT FOUND THEN RAISE EXCEPTION 'MEDIA_ALREADY_VERIFIED' USING ERRCODE='23505'; END IF;
 RETURN jsonb_build_object('requestId',media.request_id::text,'path',media.path,'actorId',media.actor_id::text,
  'kind',media.kind,'contentType',media.content_type,'sizeBytes',media.size_bytes);
END $fn$;

-- sampling_mutate superseded in full (2026-12-13 canonical + verified designPhoto association).
CREATE OR REPLACE FUNCTION public.sampling_mutate(p_action text,p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor uuid; key uuid; rid uuid; aid uuid; req public.sampling_requests%ROWTYPE; att public.sampling_attempts%ROWTYPE;
 rec public.sampling_action_receipts%ROWTYPE; aud jsonb; n integer; expected integer; br integer; result jsonb; cid bigint;
BEGIN
 actor:=public.sampling_require_role(true);
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: payload too large'; END IF;
 IF p_action='create' THEN PERFORM public.sampling_check_keys(p_input - 'requestDetails',ARRAY['actionKey','clientId','product']);
 ELSIF p_action='details' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','requestDetails']);
 ELSIF p_action='start' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId']);
 ELSIF p_action='decision' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','decision','audit']);
 ELSIF p_action='draft' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','expectedBomRevision','materialSource','lines']);
 ELSIF p_action='confirm' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','bomRevision','audit']);
 ELSE RAISE EXCEPTION 'INVALID_INPUT: action'; END IF;
 key:=public.sampling_uuid(p_input->'actionKey');
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||key::text,0));
 SELECT * INTO rec FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=key;
 IF FOUND THEN
  IF rec.result->>'deleted'='true' THEN RAISE EXCEPTION 'SAMPLE_DELETED'; END IF;
  IF rec.action_type<>p_action OR rec.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
  RETURN rec.result;
 END IF;
 IF p_action='create' THEN
 IF jsonb_typeof(p_input->'clientId') IS DISTINCT FROM 'string' OR (p_input->>'clientId') !~ '^(0|[1-9][0-9]*|-[1-9][0-9]*)$'
 OR jsonb_typeof(p_input->'product') IS DISTINCT FROM 'string' OR btrim(p_input->>'product')='' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF p_input ? 'requestDetails' AND jsonb_typeof(p_input->'requestDetails')<>'null' THEN
  PERFORM public.sampling_validate_request_details(p_input->'requestDetails'); END IF;
 cid:=(p_input->>'clientId')::bigint;
 INSERT INTO public.sampling_requests(sample_code,client_id,product,created_by,request_details)
 VALUES ('SMP-'||nextval('public.sampling_code_seq'),cid,p_input->>'product',actor,
 CASE WHEN p_input ? 'requestDetails' AND jsonb_typeof(p_input->'requestDetails')<>'null' THEN p_input->'requestDetails' END) RETURNING id INTO rid;
 -- A create-time designPhoto can never be pre-verified (the id is minted here), so only a
 -- cleared/absent ref is accepted; entrants must attach via the details branch after upload.
 IF p_input ? 'requestDetails' AND jsonb_typeof(p_input->'requestDetails')='object'
  AND (p_input->'requestDetails')->'designPhoto' IS NOT NULL
  AND jsonb_typeof((p_input->'requestDetails')->'designPhoto')<>'null' THEN
  RAISE EXCEPTION 'INVALID_INPUT: designPhoto on create' USING ERRCODE='22023'; END IF;
 ELSE
 rid:=public.sampling_uuid(p_input->'requestId'); expected:=public.sampling_int(p_input->'expectedRevision');
 IF p_action<>'details' THEN aid:=public.sampling_uuid(p_input->'attemptId'); END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>expected THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.stage='COMPLETED' THEN RAISE EXCEPTION 'INVALID_STATE: completed'; END IF;
 IF p_action='details' THEN
 IF req.stage<>'REQUEST' OR req.active_attempt_id IS NOT NULL THEN RAISE EXCEPTION 'INVALID_STATE: request details'; END IF;
 PERFORM public.sampling_validate_request_details(p_input->'requestDetails');
 PERFORM public.sampling_validate_design_photo(p_input->'requestDetails',rid);
 UPDATE public.sampling_requests SET request_details=p_input->'requestDetails' WHERE id=rid;
 ELSE
 SELECT * INTO att FROM public.sampling_attempts WHERE request_id=rid AND id=req.active_attempt_id;
 IF p_action='start' THEN
 IF ((req.stage='REQUEST' AND req.active_attempt_id IS NULL) OR (req.stage='PROGRESS' AND att.id IS NOT NULL AND att.decision->>'value'='REJECTED')) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 SELECT count(*)+1 INTO n FROM public.sampling_attempts WHERE request_id=rid;
 INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,created_by) VALUES(aid,rid,n,'PROGRESS',actor);
 UPDATE public.sampling_requests SET active_attempt_id=aid,stage='PROGRESS' WHERE id=rid;
 ELSE
 IF req.active_attempt_id IS DISTINCT FROM aid OR att.id IS NULL THEN RAISE EXCEPTION 'ATTEMPT_MISMATCH'; END IF;
 IF p_action='decision' THEN
 IF att.stage NOT IN ('PROGRESS','WAITING_CONFIRMATION') OR att.decision IS NOT NULL THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 IF jsonb_typeof(p_input->'decision') IS DISTINCT FROM 'string' OR p_input->>'decision' NOT IN ('APPROVED','REJECTED') THEN RAISE EXCEPTION 'INVALID_INPUT: decision'; END IF;
 aud:=public.sampling_audit(p_input->'audit',actor);
 IF p_input->>'decision'='REJECTED' AND btrim(aud->>'note')='' AND COALESCE(btrim(aud->>'evidenceRef'),'')='' THEN RAISE EXCEPTION 'INVALID_INPUT: rejection reason'; END IF;
 UPDATE public.sampling_attempts SET decision=jsonb_build_object('value',p_input->>'decision','audit',aud),stage=CASE WHEN p_input->>'decision'='APPROVED' THEN 'WAITING_CONFIRMATION' ELSE 'PROGRESS' END WHERE id=aid;
 UPDATE public.sampling_requests SET stage=CASE WHEN p_input->>'decision'='APPROVED' THEN 'WAITING_CONFIRMATION' ELSE 'PROGRESS' END WHERE id=rid;
 ELSE
 IF att.stage<>'WAITING_CONFIRMATION' OR att.decision->>'value' IS DISTINCT FROM 'APPROVED' THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 SELECT COALESCE(max(revision),0) INTO br FROM public.sampling_bom_revisions WHERE attempt_id=aid;
 IF p_action='draft' THEN
 IF public.sampling_int(p_input->'expectedBomRevision')<>br THEN RAISE EXCEPTION 'STALE_BOM_REVISION'; END IF;
 PERFORM public.sampling_validate_sourced_lines(p_input->'lines',p_input->>'materialSource');
 INSERT INTO public.sampling_bom_revisions(request_id,attempt_id,revision,lines,material_source) VALUES(rid,aid,br+1,p_input->'lines',p_input->>'materialSource');
 ELSE
 IF br=0 OR public.sampling_int(p_input->'bomRevision')<>br THEN RAISE EXCEPTION 'STALE_BOM_REVISION'; END IF;
 aud:=public.sampling_audit(p_input->'audit',actor);
 UPDATE public.sampling_bom_revisions SET confirmation=aud WHERE attempt_id=aid AND revision=br AND confirmation IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_STATE: confirmed'; END IF;
 UPDATE public.sampling_attempts SET stage='COMPLETED' WHERE id=aid;
 UPDATE public.sampling_requests SET stage='COMPLETED' WHERE id=rid;
 END IF;
 END IF;
 END IF;
 END IF;
 UPDATE public.sampling_requests SET revision=revision+1 WHERE id=rid;
 END IF;
 result:=jsonb_build_object('actionKey',key::text,'requestId',rid::text,'appliedRevision',(SELECT revision FROM public.sampling_requests WHERE id=rid),'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,key,p_action,p_input,rid,result);
 RETURN result;
END $fn$;

REVOKE ALL ON FUNCTION public.sampling_validate_design_photo(jsonb,uuid),
 public.sampling_validate_request_details(jsonb),public.sampling_mutate(text,jsonb),
 public.sampling_request_design_photo_reserve(jsonb),public.sampling_request_design_photo_verify(uuid,text,text,bigint,text)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON TABLE public.sampling_request_media_objects FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.sampling_request_design_photo_reserve(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sampling_request_design_photo_verify(uuid,text,text,bigint,text) TO service_role;

COMMIT;
