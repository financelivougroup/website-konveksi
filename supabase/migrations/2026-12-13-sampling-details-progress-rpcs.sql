-- Sampling: rich requestDetails on create/details plus the Waiting and Progress RPCs the
-- client contract (src/services/sampling.ts) already calls. Additive; no table drops.
-- Live definitions of sampling_mutate/sampling_project are replaced in full so the
-- requestDetails branch cannot drift from the retry/receipt behaviour it extends.
BEGIN;

-- BOM draft parity: the client sends category per line and materialSource per revision.
ALTER TABLE public.sampling_bom_revisions ADD COLUMN IF NOT EXISTS material_source text
 CHECK (material_source IN ('CLIENT','KONVEKSI'));

-- Calendar-valid ISO date (YYYY-MM-DD). Postgres rejects 2026-02-31 at cast time, so the
-- cast is caught and re-raised with the shared INVALID_INPUT code.
CREATE OR REPLACE FUNCTION public.sampling_date(p_value jsonb) RETURNS date
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE d text;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' OR (p_value#>>'{}') !~ '^\d{4}-\d{2}-\d{2}$' THEN
  RAISE EXCEPTION 'INVALID_INPUT: date' USING ERRCODE='22023'; END IF;
 d:=p_value#>>'{}';
 BEGIN
  RETURN d::date;
 EXCEPTION WHEN others THEN RAISE EXCEPTION 'INVALID_INPUT: date' USING ERRCODE='22023';
 END;
END $fn$;

-- Draft BOM lines: category is required by the client draft contract; materialSource is validated
-- against the enum. Catalog cross-checks stay out: material_catalog is not the client's source here.
CREATE OR REPLACE FUNCTION public.sampling_validate_sourced_lines(p_lines jsonb,p_source text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE l jsonb; k text; q double precision;
BEGIN
 IF (p_source IN ('CLIENT','KONVEKSI')) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_INPUT: materialSource' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'INVALID_INPUT: BOM lines' USING ERRCODE='22023'; END IF;
 FOR l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
  PERFORM public.sampling_check_keys(l,ARRAY['id','category','materialId','quantity','unit']);
  FOREACH k IN ARRAY ARRAY['id','category','materialId','unit'] LOOP
   IF jsonb_typeof(l->k) IS DISTINCT FROM 'string' OR btrim(l->>k)='' THEN
    RAISE EXCEPTION 'INVALID_INPUT: BOM line' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF jsonb_typeof(l->'quantity') IS DISTINCT FROM 'number' THEN
   RAISE EXCEPTION 'INVALID_INPUT: quantity' USING ERRCODE='22023'; END IF;
  q:=(l->>'quantity')::double precision;
  IF q<=0 OR q='Infinity'::double precision OR q='-Infinity'::double precision OR q='NaN'::double precision THEN
   RAISE EXCEPTION 'INVALID_INPUT: quantity' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(p_lines))<>jsonb_array_length(p_lines) THEN
  RAISE EXCEPTION 'INVALID_INPUT: duplicate BOM line' USING ERRCODE='22023'; END IF;
END $fn$;

-- Strict shape of the client requestDetails object. Optional picClient may be any string.
CREATE OR REPLACE FUNCTION public.sampling_validate_request_details(p_details jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE l jsonb; k text; q double precision;
BEGIN
 IF jsonb_typeof(p_details) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'INVALID_INPUT: requestDetails' USING ERRCODE='22023'; END IF;
 PERFORM public.sampling_check_keys(p_details - 'picClient',ARRAY['size','requestDate','materialSource','materials','additionalItems']);
 IF p_details ? 'picClient' AND jsonb_typeof(p_details->'picClient') IS DISTINCT FROM 'string' THEN
  RAISE EXCEPTION 'INVALID_INPUT: picClient' USING ERRCODE='22023'; END IF;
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

-- Projection now carries requestDetails and every attempt fact the client validates.
CREATE OR REPLACE FUNCTION public.sampling_project(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('id',r.id::text,'sampleCode',r.sample_code,'clientId',r.client_id::text,'product',r.product,
 'requestDetails',r.request_details,
 'revision',r.revision,'stage',r.stage,'activeAttemptId',r.active_attempt_id::text,'attempts',COALESCE((
 SELECT jsonb_agg(jsonb_build_object('id',a.id::text,'sequence',a.sequence,'stage',a.stage,'decision',a.decision,
 'evidenceWaivedForTesting',a.evidence_waived_for_testing,'evidenceWaivedBy',a.evidence_waived_by::text,'evidenceWaivedAt',a.evidence_waived_at,
 'completionDate',a.completion_date,'proofPola',a.proof_pola,'polaMaster',a.pola_master,
 'workNote',a.work_note,'mediaRefs',COALESCE(a.media_refs,'[]'::jsonb),
 'progressRecordedBy',a.progress_recorded_by::text,'progressRecordedAt',a.progress_recorded_at,
 'bomRevisions',COALESCE((SELECT jsonb_agg(jsonb_build_object('revision',b.revision,'materialSource',b.material_source,'lines',b.lines,'confirmation',b.confirmation) ORDER BY b.revision)
 FROM public.sampling_bom_revisions b WHERE b.attempt_id=a.id),'[]'::jsonb)) ORDER BY a.sequence)
 FROM public.sampling_attempts a WHERE a.request_id=r.id),'[]'::jsonb)) FROM public.sampling_requests r WHERE r.id=p_id;
$fn$;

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

-- REQUEST-only details edit (revision bump + exact receipt through sampling_mutate).
CREATE OR REPLACE FUNCTION public.sampling_request_details_save(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT public.sampling_mutate('details',p_input) $fn$;

-- WAITING_CONFIRMATION facts; only while the submitted attempt has no decision yet.
CREATE OR REPLACE FUNCTION public.sampling_waiting_details_save(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor uuid; k uuid; rid uuid; aid uuid; req public.sampling_requests%ROWTYPE;
 rec public.sampling_action_receipts%ROWTYPE; result jsonb;
BEGIN
 actor:=public.sampling_require_role(true);
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: payload too large'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','proofPola','polaMaster']);
 k:=public.sampling_uuid(p_input->'actionKey'); rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId');
 PERFORM public.sampling_int(p_input->'expectedRevision');
 IF p_input->'proofPola'<>'null'::jsonb AND (jsonb_typeof(p_input->'proofPola') IS DISTINCT FROM 'string' OR btrim(p_input->>'proofPola')='') THEN
  RAISE EXCEPTION 'INVALID_INPUT: proofPola' USING ERRCODE='22023'; END IF;
 IF p_input->'polaMaster'<>'null'::jsonb AND (jsonb_typeof(p_input->'polaMaster') IS DISTINCT FROM 'string' OR length(p_input->>'polaMaster')>20000) THEN
  RAISE EXCEPTION 'INVALID_INPUT: polaMaster' USING ERRCODE='22023'; END IF;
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
 IF req.stage<>'WAITING_CONFIRMATION' OR req.active_attempt_id IS DISTINCT FROM aid
  OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=aid AND request_id=rid AND stage='WAITING_CONFIRMATION' AND decision IS NULL) THEN
  RAISE EXCEPTION 'INVALID_STATE'; END IF;
 UPDATE public.sampling_attempts SET proof_pola=CASE WHEN p_input->'proofPola'='null'::jsonb THEN NULL ELSE p_input->>'proofPola' END,
  pola_master=CASE WHEN p_input->'polaMaster'='null'::jsonb THEN NULL ELSE p_input->>'polaMaster' END WHERE id=aid;
 UPDATE public.sampling_requests SET revision=revision+1 WHERE id=rid;
 result:=jsonb_build_object('actionKey',k::text,'requestId',rid::text,'appliedRevision',req.revision+1,'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,k,'waiting-details',p_input,rid,result);
 RETURN result;
END $fn$;

-- Progress draft/submit share one body; submit moves the request to WAITING_CONFIRMATION.
CREATE OR REPLACE FUNCTION public.sampling_progress_write(p_input jsonb,p_submit boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor uuid; k uuid; rid uuid; aid uuid; req public.sampling_requests%ROWTYPE; rec public.sampling_action_receipts%ROWTYPE;
 result jsonb; m jsonb; typ text:=CASE WHEN p_submit THEN 'progress-submit' ELSE 'progress-draft' END;
 cdate date; waiver boolean:=false; ext text; p text; ct text; mt text; sz bigint;
BEGIN
 actor:=public.sampling_require_role(true);
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: payload too large'; END IF;
 PERFORM public.sampling_check_keys(p_input - 'completionDate' - 'allowMissingEvidenceForTesting',ARRAY['actionKey','requestId','expectedRevision','attemptId','note','mediaRefs']);
 k:=public.sampling_uuid(p_input->'actionKey'); rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId');
 PERFORM public.sampling_int(p_input->'expectedRevision');
 IF jsonb_typeof(p_input->'note') IS DISTINCT FROM 'string' OR length(p_input->>'note')>20000 THEN
  RAISE EXCEPTION 'INVALID_INPUT: note' USING ERRCODE='22023'; END IF;
 IF p_input ? 'completionDate' AND p_input->'completionDate'<>'null'::jsonb THEN cdate:=public.sampling_date(p_input->'completionDate'); END IF;
 IF p_submit AND cdate IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT: completionDate' USING ERRCODE='22023'; END IF;
 IF p_input ? 'allowMissingEvidenceForTesting' THEN
  IF jsonb_typeof(p_input->'allowMissingEvidenceForTesting') IS DISTINCT FROM 'boolean' THEN
   RAISE EXCEPTION 'INVALID_INPUT: allowMissingEvidenceForTesting' USING ERRCODE='22023'; END IF;
  waiver:=(p_input->>'allowMissingEvidenceForTesting')::boolean; END IF;
 IF jsonb_typeof(p_input->'mediaRefs') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'mediaRefs')>100 THEN
  RAISE EXCEPTION 'INVALID_INPUT: mediaRefs' USING ERRCODE='22023'; END IF;
 IF (SELECT count(DISTINCT value->>'path') FROM jsonb_array_elements(p_input->'mediaRefs'))<>jsonb_array_length(p_input->'mediaRefs') THEN
  RAISE EXCEPTION 'INVALID_INPUT: duplicate media' USING ERRCODE='22023'; END IF;
 FOR m IN SELECT value FROM jsonb_array_elements(p_input->'mediaRefs') LOOP
  PERFORM public.sampling_check_keys(m,ARRAY['path','contentType','mediaType','sizeBytes']);
  IF jsonb_typeof(m->'path') IS DISTINCT FROM 'string' OR jsonb_typeof(m->'contentType') IS DISTINCT FROM 'string'
   OR jsonb_typeof(m->'mediaType') IS DISTINCT FROM 'string' OR jsonb_typeof(m->'sizeBytes') IS DISTINCT FROM 'number'
   OR (m->>'sizeBytes') !~ '^[1-9][0-9]{0,7}$' THEN RAISE EXCEPTION 'INVALID_INPUT: media' USING ERRCODE='22023'; END IF;
  p:=m->>'path'; ct:=m->>'contentType'; mt:=m->>'mediaType'; sz:=(m->>'sizeBytes')::bigint;
  ext:=CASE ct WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' WHEN 'video/mp4' THEN 'mp4' WHEN 'video/webm' THEN 'webm' END;
  IF ext IS NULL OR sz>20971520 THEN RAISE EXCEPTION 'INVALID_INPUT: media' USING ERRCODE='22023'; END IF;
  IF p !~ ('^'||rid::text||'/'||aid::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.'||ext||'$') THEN
   RAISE EXCEPTION 'INVALID_INPUT: media path' USING ERRCODE='22023'; END IF;
  IF mt<>(CASE WHEN ct LIKE 'video/%' THEN 'VIDEO' ELSE 'PHOTO' END) THEN
   RAISE EXCEPTION 'INVALID_INPUT: media type' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF p_submit THEN
  IF (btrim(p_input->>'note')='' OR (jsonb_array_length(p_input->'mediaRefs')=0 AND NOT waiver)) THEN
   RAISE EXCEPTION 'INVALID_INPUT: note and evidence required' USING ERRCODE='22023'; END IF;
  waiver:=waiver AND jsonb_array_length(p_input->'mediaRefs')=0;
 END IF;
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
 IF req.stage<>'PROGRESS' OR req.active_attempt_id IS DISTINCT FROM aid
  OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=aid AND request_id=rid AND stage='PROGRESS' AND decision IS NULL) THEN
  RAISE EXCEPTION 'INVALID_STATE'; END IF;
 UPDATE public.sampling_attempts SET work_note=p_input->>'note',media_refs=p_input->'mediaRefs',completion_date=cdate,
  progress_recorded_by=actor,progress_recorded_at=clock_timestamp(),
  evidence_waived_for_testing=waiver,
  evidence_waived_by=CASE WHEN waiver THEN actor END,
  evidence_waived_at=CASE WHEN waiver THEN clock_timestamp() END,
  stage=CASE WHEN p_submit THEN 'WAITING_CONFIRMATION' ELSE 'PROGRESS' END WHERE id=aid;
 UPDATE public.sampling_requests SET revision=revision+1,stage=CASE WHEN p_submit THEN 'WAITING_CONFIRMATION' ELSE 'PROGRESS' END WHERE id=rid;
 result:=jsonb_build_object('actionKey',k::text,'requestId',rid::text,'appliedRevision',req.revision+1,'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,k,typ,p_input,rid,result);
 RETURN result;
END $fn$;
CREATE OR REPLACE FUNCTION public.sampling_progress_save(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT public.sampling_progress_write(p_input,false) $fn$;
CREATE OR REPLACE FUNCTION public.sampling_progress_submit(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT public.sampling_progress_write(p_input,true) $fn$;

REVOKE ALL ON FUNCTION public.sampling_date(jsonb),public.sampling_validate_sourced_lines(jsonb,text),public.sampling_validate_request_details(jsonb),public.sampling_project(uuid),public.sampling_mutate(text,jsonb),public.sampling_waiting_details_save(jsonb),public.sampling_progress_write(jsonb,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.sampling_request_details_save(jsonb),public.sampling_progress_save(jsonb),public.sampling_progress_submit(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sampling_request_details_save(jsonb),public.sampling_waiting_details_save(jsonb),public.sampling_progress_save(jsonb),public.sampling_progress_submit(jsonb) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
