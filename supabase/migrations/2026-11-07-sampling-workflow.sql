-- Additive Sampling workflow. Existing production/invoice rows are not modified.
BEGIN;
CREATE SEQUENCE public.sampling_code_seq;
CREATE TABLE public.sampling_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sample_code text NOT NULL UNIQUE,
 client_id bigint NOT NULL REFERENCES public.register_client(id) ON DELETE RESTRICT,
 product text NOT NULL CHECK (btrim(product) <> ''), revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
 stage text NOT NULL DEFAULT 'REQUEST' CHECK(stage IN ('REQUEST','PROGRESS','WAITING_CONFIRMATION','COMPLETED')),
 active_attempt_id uuid, created_by uuid NOT NULL REFERENCES public.profiles(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.sampling_attempts (
 id uuid PRIMARY KEY, request_id uuid NOT NULL REFERENCES public.sampling_requests(id) ON DELETE RESTRICT,
 sequence integer NOT NULL CHECK(sequence>0), stage text NOT NULL CHECK(stage IN ('PROGRESS','WAITING_CONFIRMATION','COMPLETED')),
 decision jsonb, created_by uuid NOT NULL REFERENCES public.profiles(id), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(request_id,sequence), UNIQUE(request_id,id),
 CHECK(decision IS NULL OR (decision->>'value' IN ('APPROVED','REJECTED') AND jsonb_typeof(decision->'audit')='object'))
);
ALTER TABLE public.sampling_requests ADD CONSTRAINT sampling_active_attempt_fk FOREIGN KEY(id,active_attempt_id)
 REFERENCES public.sampling_attempts(request_id,id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE public.sampling_bom_revisions (
 request_id uuid NOT NULL, attempt_id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
 lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array' AND jsonb_array_length(lines)>0), confirmation jsonb,
 PRIMARY KEY(attempt_id,revision), FOREIGN KEY(request_id,attempt_id) REFERENCES public.sampling_attempts(request_id,id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX sampling_one_confirmation ON public.sampling_bom_revisions(attempt_id) WHERE confirmation IS NOT NULL;
CREATE TABLE public.sampling_action_receipts (
 actor_id uuid NOT NULL REFERENCES public.profiles(id), action_key uuid NOT NULL,
 action_type text NOT NULL, input jsonb NOT NULL, request_id uuid NOT NULL REFERENCES public.sampling_requests(id),
 result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(actor_id,action_key)
);
CREATE INDEX sampling_requests_client ON public.sampling_requests(client_id,id);
ALTER TABLE public.sampling_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sampling_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sampling_bom_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sampling_action_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sampling_requests,public.sampling_attempts,public.sampling_bom_revisions,public.sampling_action_receipts FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE public.sampling_code_seq FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.sampling_require_role(p_write boolean) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_id uuid:=auth.uid(); v_role text;
BEGIN
 IF v_id IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED' USING ERRCODE='42501'; END IF;
 SELECT role INTO v_role FROM public.profiles WHERE id=v_id;
 IF v_role IS NULL OR v_role NOT IN ('owner','inventory','finance','supervisor','staff') OR (p_write AND v_role NOT IN ('owner','inventory')) THEN
 RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN v_id;
END $$;
CREATE FUNCTION public.sampling_check_keys(p_input jsonb,p_keys text[]) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR NOT(p_input ?& p_keys)
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE NOT(k=ANY(p_keys))) THEN
 RAISE EXCEPTION 'INVALID_INPUT: fields' USING ERRCODE='22023'; END IF;
END $$;
CREATE FUNCTION public.sampling_uuid(p_value jsonb) RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' OR (p_value#>>'{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
 RAISE EXCEPTION 'INVALID_INPUT: uuid' USING ERRCODE='22023'; END IF;
 RETURN (p_value#>>'{}')::uuid;
END $$;
CREATE FUNCTION public.sampling_int(p_value jsonb) RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'number' OR (p_value#>>'{}') !~ '^[0-9]+$' THEN
 RAISE EXCEPTION 'INVALID_INPUT: integer' USING ERRCODE='22023'; END IF;
 RETURN (p_value#>>'{}')::integer;
END $$;
CREATE FUNCTION public.sampling_audit(p_value jsonb,p_actor uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE d text;
BEGIN
 PERFORM public.sampling_check_keys(p_value,ARRAY['clientReportedDate','note','evidenceRef']);
 d:=p_value->>'clientReportedDate';
 IF jsonb_typeof(p_value->'clientReportedDate') IS DISTINCT FROM 'string' OR d !~ '^\d{4}-\d{2}-\d{2}$'
 OR to_char(d::date,'YYYY-MM-DD')<>d OR jsonb_typeof(p_value->'note') IS DISTINCT FROM 'string'
 OR (p_value->'evidenceRef'<>'null'::jsonb AND jsonb_typeof(p_value->'evidenceRef') IS DISTINCT FROM 'string') THEN
 RAISE EXCEPTION 'INVALID_INPUT: audit' USING ERRCODE='22023'; END IF;
 RETURN p_value||jsonb_build_object('recordedBy',p_actor::text,'recordedAt',clock_timestamp());
END $$;
CREATE FUNCTION public.sampling_validate_lines(p_lines jsonb) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE l jsonb; q double precision;
BEGIN
 IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines)<1 OR jsonb_array_length(p_lines)>500 THEN
 RAISE EXCEPTION 'INVALID_INPUT: BOM lines' USING ERRCODE='22023'; END IF;
 FOR l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
 PERFORM public.sampling_check_keys(l,ARRAY['id','materialId','quantity','unit']);
 IF jsonb_typeof(l->'id') IS DISTINCT FROM 'string' OR btrim(l->>'id')='' OR jsonb_typeof(l->'materialId') IS DISTINCT FROM 'string' OR btrim(l->>'materialId')=''
 OR jsonb_typeof(l->'unit') IS DISTINCT FROM 'string' OR btrim(l->>'unit')='' OR jsonb_typeof(l->'quantity') IS DISTINCT FROM 'number' THEN
 RAISE EXCEPTION 'INVALID_INPUT: BOM line' USING ERRCODE='22023'; END IF;
 q:=(l->>'quantity')::double precision;
 IF q<=0 OR q='Infinity'::double precision OR q='NaN'::double precision THEN RAISE EXCEPTION 'INVALID_INPUT: quantity' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(p_lines))<>jsonb_array_length(p_lines) THEN
 RAISE EXCEPTION 'INVALID_INPUT: duplicate BOM line' USING ERRCODE='22023'; END IF;
END $$;
CREATE FUNCTION public.sampling_project(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',r.id::text,'sampleCode',r.sample_code,'clientId',r.client_id::text,'product',r.product,
 'revision',r.revision,'stage',r.stage,'activeAttemptId',r.active_attempt_id::text,'attempts',COALESCE((
 SELECT jsonb_agg(jsonb_build_object('id',a.id::text,'sequence',a.sequence,'stage',a.stage,'decision',a.decision,
 'bomRevisions',COALESCE((SELECT jsonb_agg(jsonb_build_object('revision',b.revision,'lines',b.lines,'confirmation',b.confirmation) ORDER BY b.revision)
 FROM public.sampling_bom_revisions b WHERE b.attempt_id=a.id),'[]'::jsonb)) ORDER BY a.sequence)
 FROM public.sampling_attempts a WHERE a.request_id=r.id),'[]'::jsonb)) FROM public.sampling_requests r WHERE r.id=p_id;
$$;
CREATE FUNCTION public.sampling_get(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v jsonb;
BEGIN
 PERFORM public.sampling_require_role(false); PERFORM public.sampling_check_keys(p_input,ARRAY['requestId']);
 v:=public.sampling_project(public.sampling_uuid(p_input->'requestId'));
 IF v IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='P0002'; END IF; RETURN v;
END $$;
CREATE FUNCTION public.sampling_list(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE lim integer; cid bigint; after_id uuid; st text; ids uuid[]; items jsonb;
BEGIN
 PERFORM public.sampling_require_role(false); PERFORM public.sampling_check_keys(p_input,ARRAY['clientId','stage','afterRequestId','limit']);
 lim:=public.sampling_int(p_input->'limit'); IF lim<1 OR lim>100 THEN RAISE EXCEPTION 'INVALID_INPUT: limit'; END IF;
 IF p_input->'clientId'<>'null'::jsonb THEN
 IF jsonb_typeof(p_input->'clientId')<>'string' OR (p_input->>'clientId') !~ '^(0|[1-9][0-9]*|-[1-9][0-9]*)$' THEN RAISE EXCEPTION 'INVALID_INPUT: client'; END IF;
 cid:=(p_input->>'clientId')::bigint; END IF;
 IF p_input->'afterRequestId'<>'null'::jsonb THEN after_id:=public.sampling_uuid(p_input->'afterRequestId'); END IF;
 IF p_input->'stage'<>'null'::jsonb THEN st:=p_input->>'stage'; IF st NOT IN ('REQUEST','PROGRESS','WAITING_CONFIRMATION','COMPLETED') THEN RAISE EXCEPTION 'INVALID_INPUT: stage'; END IF; END IF;
 SELECT array_agg(id ORDER BY id) INTO ids FROM (SELECT id FROM public.sampling_requests WHERE (cid IS NULL OR client_id=cid) AND (st IS NULL OR stage=st) AND (after_id IS NULL OR id>after_id) ORDER BY id LIMIT lim+1) q;
 SELECT COALESCE(jsonb_agg(public.sampling_project(x.id) ORDER BY x.id),'[]'::jsonb) INTO items FROM unnest(ids[1:lim]) x(id);
 RETURN jsonb_build_object('items',items,'nextRequestId',CASE WHEN cardinality(ids)>lim THEN ids[lim]::text ELSE NULL END);
END $$;
CREATE FUNCTION public.sampling_action_get(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid; v jsonb;
BEGIN actor:=public.sampling_require_role(false); PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey']);
 SELECT result INTO v FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=public.sampling_uuid(p_input->'actionKey'); RETURN v;
END $$;
CREATE FUNCTION public.sampling_mutate(p_action text,p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid; key uuid; rid uuid; aid uuid; req public.sampling_requests%ROWTYPE; att public.sampling_attempts%ROWTYPE;
 rec public.sampling_action_receipts%ROWTYPE; aud jsonb; n integer; expected integer; br integer; result jsonb; cid bigint;
BEGIN
 actor:=public.sampling_require_role(true);
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: payload too large'; END IF;
 IF p_action='create' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','clientId','product']);
 ELSIF p_action='start' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId']);
 ELSIF p_action='decision' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','decision','audit']);
 ELSIF p_action='draft' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','expectedBomRevision','lines']);
 ELSIF p_action='confirm' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','bomRevision','audit']);
 ELSE RAISE EXCEPTION 'INVALID_INPUT: action'; END IF;
 key:=public.sampling_uuid(p_input->'actionKey');
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||key::text,0));
 SELECT * INTO rec FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=key;
 IF FOUND THEN IF rec.action_type<>p_action OR rec.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF; RETURN rec.result; END IF;
 IF p_action='create' THEN
 IF jsonb_typeof(p_input->'clientId') IS DISTINCT FROM 'string' OR (p_input->>'clientId') !~ '^(0|[1-9][0-9]*|-[1-9][0-9]*)$'
 OR jsonb_typeof(p_input->'product') IS DISTINCT FROM 'string' OR btrim(p_input->>'product')='' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 cid:=(p_input->>'clientId')::bigint;
 INSERT INTO public.sampling_requests(sample_code,client_id,product,created_by) VALUES ('SMP-'||nextval('public.sampling_code_seq'),cid,p_input->>'product',actor) RETURNING id INTO rid;
 ELSE
 rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId'); expected:=public.sampling_int(p_input->'expectedRevision');
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>expected THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.stage='COMPLETED' THEN RAISE EXCEPTION 'INVALID_STATE: completed'; END IF;
 SELECT * INTO att FROM public.sampling_attempts WHERE request_id=rid AND id=req.active_attempt_id;
 IF p_action='start' THEN
 IF ((req.stage='REQUEST' AND req.active_attempt_id IS NULL) OR (req.stage='PROGRESS' AND att.id IS NOT NULL AND att.decision->>'value'='REJECTED')) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 SELECT count(*)+1 INTO n FROM public.sampling_attempts WHERE request_id=rid;
 INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,created_by) VALUES(aid,rid,n,'PROGRESS',actor);
 UPDATE public.sampling_requests SET active_attempt_id=aid,stage='PROGRESS' WHERE id=rid;
 ELSE
 IF req.active_attempt_id IS DISTINCT FROM aid OR att.id IS NULL THEN RAISE EXCEPTION 'ATTEMPT_MISMATCH'; END IF;
 IF p_action='decision' THEN
 IF att.stage<>'PROGRESS' OR att.decision IS NOT NULL THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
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
 PERFORM public.sampling_validate_lines(p_input->'lines');
 INSERT INTO public.sampling_bom_revisions(request_id,attempt_id,revision,lines) VALUES(rid,aid,br+1,p_input->'lines');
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
 UPDATE public.sampling_requests SET revision=revision+1 WHERE id=rid;
 END IF;
 result:=jsonb_build_object('actionKey',key::text,'requestId',rid::text,'appliedRevision',(SELECT revision FROM public.sampling_requests WHERE id=rid),'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,key,p_action,p_input,rid,result);
 RETURN result;
END $$;
CREATE FUNCTION public.sampling_create_request(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT public.sampling_mutate('create',p_input) $$;
CREATE FUNCTION public.sampling_start_attempt(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT public.sampling_mutate('start',p_input) $$;
CREATE FUNCTION public.sampling_record_decision(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT public.sampling_mutate('decision',p_input) $$;
CREATE FUNCTION public.sampling_save_bom_draft(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT public.sampling_mutate('draft',p_input) $$;
CREATE FUNCTION public.sampling_confirm_bom(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT public.sampling_mutate('confirm',p_input) $$;
REVOKE ALL ON FUNCTION public.sampling_require_role(boolean),public.sampling_check_keys(jsonb,text[]),public.sampling_uuid(jsonb),public.sampling_int(jsonb),public.sampling_audit(jsonb,uuid),public.sampling_validate_lines(jsonb),public.sampling_project(uuid),public.sampling_mutate(text,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.sampling_get(jsonb),public.sampling_list(jsonb),public.sampling_action_get(jsonb),public.sampling_create_request(jsonb),public.sampling_start_attempt(jsonb),public.sampling_record_decision(jsonb),public.sampling_save_bom_draft(jsonb),public.sampling_confirm_bom(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sampling_get(jsonb),public.sampling_list(jsonb),public.sampling_action_get(jsonb),public.sampling_create_request(jsonb),public.sampling_start_attempt(jsonb),public.sampling_record_decision(jsonb),public.sampling_save_bom_draft(jsonb),public.sampling_confirm_bom(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
