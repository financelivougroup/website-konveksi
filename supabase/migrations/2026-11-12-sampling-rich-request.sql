-- Additive rich Request contract; target MCP-verified ihmhxacmvvsqtnylnwrs.
BEGIN;
ALTER TABLE public.sampling_requests ADD COLUMN request_details jsonb;

CREATE FUNCTION public.sampling_validate_request_details(p_details jsonb)
RETURNS void LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $fn$
DECLARE l jsonb; k text; q double precision; d date;
BEGIN
PERFORM public.sampling_check_keys(p_details - 'picClient',ARRAY['size','requestDate','materialSource','materials','additionalItems']);
IF p_details ? 'picClient' AND jsonb_typeof(p_details->'picClient') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'INVALID_INPUT: picClient'; END IF;
FOREACH k IN ARRAY ARRAY['size','requestDate','materialSource','additionalItems'] LOOP
 IF jsonb_typeof(p_details->k) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'INVALID_INPUT: requestDetails string'; END IF;
END LOOP;
IF btrim(p_details->>'size')='' OR (p_details->>'materialSource' IN ('CLIENT','KONVEKSI')) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_INPUT: requestDetails'; END IF;
IF (p_details->>'requestDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'INVALID_INPUT: requestDate'; END IF;
d := (p_details->>'requestDate')::date;
IF to_char(d,'YYYY-MM-DD') <> p_details->>'requestDate' THEN RAISE EXCEPTION 'INVALID_INPUT: requestDate'; END IF;
IF jsonb_typeof(p_details->'materials') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_INPUT: materials'; END IF;
IF jsonb_array_length(p_details->'materials') NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'INVALID_INPUT: materials'; END IF;
FOR l IN SELECT value FROM jsonb_array_elements(p_details->'materials') LOOP
 PERFORM public.sampling_check_keys(l,ARRAY['materialId','name','category','quantity','unit']);
 FOREACH k IN ARRAY ARRAY['materialId','name','category','unit'] LOOP
  IF jsonb_typeof(l->k) IS DISTINCT FROM 'string' OR btrim(l->>k)='' THEN RAISE EXCEPTION 'INVALID_INPUT: material string'; END IF;
 END LOOP;
 IF jsonb_typeof(l->'quantity') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'INVALID_INPUT: quantity'; END IF;
 q := (l->>'quantity')::double precision;
 IF q<=0 OR q='Infinity'::double precision OR q='-Infinity'::double precision OR q='NaN'::double precision THEN RAISE EXCEPTION 'INVALID_INPUT: quantity'; END IF;
END LOOP;
IF p_details->>'materialSource'='KONVEKSI' THEN
 PERFORM m.id FROM public.material_catalog m WHERE m.material_id IN (SELECT entry.value->>'materialId' FROM jsonb_array_elements(p_details->'materials') AS entry(value)) ORDER BY m.id FOR SHARE;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_details->'materials') AS entry(value) WHERE NOT EXISTS(SELECT 1 FROM public.material_catalog m WHERE m.material_id=entry.value->>'materialId' AND m.active AND m.name=entry.value->>'name' AND m.category=entry.value->>'category' AND m.unit=entry.value->>'unit')) THEN RAISE EXCEPTION 'INVALID_INPUT: catalog material/name/category/unit'; END IF;
END IF;
END $fn$;
REVOKE ALL ON FUNCTION public.sampling_validate_request_details(jsonb) FROM PUBLIC, anon, authenticated;

-- Apply narrowly scoped textual patches to MCP-verified definitions. Abort on any
-- missing/duplicate anchor; do not replace unrelated lifecycle or retry behavior.
DO $patch$
DECLARE src text; old text; replacement text; anchors text[]; replacements text[]; i integer;
BEGIN
src := pg_get_functiondef('public.sampling_mutate(text,jsonb)'::regprocedure);
anchors := ARRAY[
 'PERFORM public.sampling_check_keys(p_input,ARRAY[''actionKey'',''clientId'',''product'']);',
 'ELSIF p_action=''start'' THEN PERFORM public.sampling_check_keys',
 'INSERT INTO public.sampling_requests(sample_code,client_id,product,created_by) VALUES(''SMP-''||nextval(''public.sampling_code_seq''),cid,p_input->>''product'',actor) RETURNING id INTO rid;',
 'ELSE rid:=public.sampling_uuid(p_input->''requestId''); aid:=public.sampling_uuid(p_input->''attemptId'');',
 'IF req.revision<>expected THEN RAISE EXCEPTION ''STALE_REVISION''; END IF;',
 'IF p_action=''start'' THEN IF ((req.stage=',
 'END IF; END IF; END IF; UPDATE public.sampling_requests SET revision=revision+1 WHERE id=rid; END IF;'
];
replacements := ARRAY[
 'PERFORM public.sampling_check_keys(p_input - ''requestDetails'',ARRAY[''actionKey'',''clientId'',''product'']);',
 'ELSIF p_action=''details'' THEN PERFORM public.sampling_check_keys(p_input,ARRAY[''actionKey'',''requestId'',''expectedRevision'',''requestDetails'']); ELSIF p_action=''start'' THEN PERFORM public.sampling_check_keys',
 'IF p_input ? ''requestDetails'' THEN PERFORM public.sampling_validate_request_details(p_input->''requestDetails''); END IF; INSERT INTO public.sampling_requests(sample_code,client_id,product,created_by,request_details) VALUES(''SMP-''||nextval(''public.sampling_code_seq''),cid,p_input->>''product'',actor,p_input->''requestDetails'') RETURNING id INTO rid;',
 'ELSE rid:=public.sampling_uuid(p_input->''requestId''); IF p_action<>''details'' THEN aid:=public.sampling_uuid(p_input->''attemptId''); END IF;',
 'IF req.revision<>expected THEN RAISE EXCEPTION ''STALE_REVISION''; END IF;',
 'IF p_action=''details'' THEN IF req.stage<>''REQUEST'' OR req.active_attempt_id IS NOT NULL THEN RAISE EXCEPTION ''INVALID_STATE: request details''; END IF; PERFORM public.sampling_validate_request_details(p_input->''requestDetails''); UPDATE public.sampling_requests SET request_details=p_input->''requestDetails'' WHERE id=rid; ELSE IF p_action=''start'' THEN IF ((req.stage=',
 'END IF; END IF; END IF; END IF; UPDATE public.sampling_requests SET revision=revision+1 WHERE id=rid; END IF;'
];
FOR i IN 1..array_length(anchors,1) LOOP
 old:=anchors[i]; replacement:=replacements[i];
 IF (length(src)-length(replace(src,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'sampling_mutate drift at anchor %',i; END IF;
 src:=replace(src,old,replacement);
END LOOP;
IF position('sampling_deletion_receipts' IN src)=0 OR position('pg_advisory_xact_lock' IN src)=0 OR position('SAMPLE_DELETED' IN src)=0 THEN RAISE EXCEPTION 'retry/tombstone drift'; END IF;
EXECUTE src;
src:=pg_get_functiondef('public.sampling_project(uuid)'::regprocedure);
old:='''product'',r.product,''revision'',r.revision';
IF (length(src)-length(replace(src,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'sampling_project drift'; END IF;
EXECUTE replace(src,old,'''product'',r.product,''requestDetails'',r.request_details,''revision'',r.revision');
END $patch$;

CREATE FUNCTION public.sampling_request_details_save(p_input jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $fn$ SELECT public.sampling_mutate('details',p_input) $fn$;
REVOKE ALL ON FUNCTION public.sampling_request_details_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_request_details_save(jsonb) TO authenticated;
-- No action_type CHECK exists in MCP live sampling_action_receipts; text is unconstrained.
-- No receipt backfill: old immutable receipts retain their historical projection.
-- New reads project SQL NULL request_details as JSON null. No master-change trigger.
COMMIT;
