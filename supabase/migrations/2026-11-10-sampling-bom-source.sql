BEGIN;
ALTER TABLE public.sampling_bom_revisions ADD COLUMN material_source text CHECK(material_source IN ('CLIENT','KONVEKSI'));
CREATE FUNCTION public.sampling_validate_sourced_lines(p_lines jsonb,p_source text) RETURNS void LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE l jsonb; q double precision;
BEGIN
 IF (p_source IN ('CLIENT','KONVEKSI')) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_INPUT: materialSource'; END IF;
 IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines)<1 OR jsonb_array_length(p_lines)>500 THEN RAISE EXCEPTION 'INVALID_INPUT: BOM lines'; END IF;
 FOR l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
  PERFORM public.sampling_check_keys(l,ARRAY['id','materialId','quantity','unit','category']);
  IF jsonb_typeof(l->'id') IS DISTINCT FROM 'string' OR btrim(l->>'id')='' OR jsonb_typeof(l->'materialId') IS DISTINCT FROM 'string' OR btrim(l->>'materialId')='' OR jsonb_typeof(l->'unit') IS DISTINCT FROM 'string' OR btrim(l->>'unit')='' OR jsonb_typeof(l->'category') IS DISTINCT FROM 'string' OR btrim(l->>'category')='' OR jsonb_typeof(l->'quantity') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'INVALID_INPUT: BOM line'; END IF;
  q:=(l->>'quantity')::double precision;
  IF q<=0 OR q='Infinity'::double precision OR q='NaN'::double precision THEN RAISE EXCEPTION 'INVALID_INPUT: quantity'; END IF;
 END LOOP;
 IF (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(p_lines))<>jsonb_array_length(p_lines) THEN RAISE EXCEPTION 'INVALID_INPUT: duplicate BOM line'; END IF;
 IF p_source='KONVEKSI' THEN
  PERFORM m.id FROM public.material_catalog m WHERE m.material_id IN (SELECT value->>'materialId' FROM jsonb_array_elements(p_lines)) ORDER BY m.id FOR SHARE;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_lines) AS entry(value) WHERE NOT EXISTS(SELECT 1 FROM public.material_catalog m WHERE m.material_id=entry.value->>'materialId' AND m.active AND m.category=entry.value->>'category' AND m.unit=entry.value->>'unit')) THEN RAISE EXCEPTION 'INVALID_INPUT: catalog material/category/unit'; END IF;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.sampling_validate_sourced_lines(jsonb,text) FROM PUBLIC,anon,authenticated;
DO $$ DECLARE f text; BEGIN
 SELECT pg_get_functiondef('public.sampling_mutate(text,jsonb)'::regprocedure) INTO f;
 IF position('public.sampling_validate_lines(p_input->''lines'')' IN f)=0 THEN RAISE EXCEPTION 'Missing BOM validation anchor'; END IF;
 f:=replace(f,'ARRAY[''actionKey'',''requestId'',''expectedRevision'',''attemptId'',''expectedBomRevision'',''lines'']','ARRAY[''actionKey'',''requestId'',''expectedRevision'',''attemptId'',''expectedBomRevision'',''lines'',''materialSource'']');
 f:=replace(f,'PERFORM public.sampling_validate_lines(p_input->''lines'');','PERFORM public.sampling_validate_sourced_lines(p_input->''lines'',p_input->>''materialSource'');');
 f:=replace(f,'sampling_bom_revisions(request_id,attempt_id,revision,lines) VALUES(rid,aid,br+1,p_input->''lines'')','sampling_bom_revisions(request_id,attempt_id,revision,lines,material_source) VALUES(rid,aid,br+1,p_input->''lines'',p_input->>''materialSource'')');
 IF position('lines,material_source) VALUES' IN f)=0 THEN RAISE EXCEPTION 'Missing BOM insert anchor'; END IF;
 EXECUTE f;
 SELECT pg_get_functiondef('public.sampling_project(uuid)'::regprocedure) INTO f;
 IF position('''revision'',b.revision,''lines'',b.lines' IN f)=0 THEN RAISE EXCEPTION 'Missing BOM projection anchor'; END IF;
 f:=replace(f,'''revision'',b.revision,''lines'',b.lines','''revision'',b.revision,''materialSource'',b.material_source,''lines'',b.lines'); EXECUTE f;
 SELECT pg_get_functiondef('public.order_entry_save_with_sample(jsonb)'::regprocedure) INTO f;
 IF position('''lines'',b.lines,''confirmation'',b.confirmation' IN f)=0 THEN RAISE EXCEPTION 'Missing snapshot anchor'; END IF;
 f:=replace(f,'''lines'',b.lines,''confirmation'',b.confirmation','''lines'',b.lines,''materialSource'',b.material_source,''confirmation'',b.confirmation'); EXECUTE f;
END $$;
COMMIT;
