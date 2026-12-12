BEGIN;
CREATE TABLE public.material_catalog (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), material_id text NOT NULL UNIQUE,
 name text NOT NULL, category text NOT NULL, unit text NOT NULL, active boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 0,
 CHECK (material_id=btrim(material_id) AND material_id<>''),
 CHECK (btrim(name)<>'' AND btrim(category)<>'' AND btrim(unit)<>''), CHECK (revision>=0)
);
ALTER TABLE public.material_catalog ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.material_catalog FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.material_catalog_project(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT jsonb_build_object('id',id::text,'materialId',material_id,'name',name,'category',category,'unit',unit,'active',active,'revision',revision) FROM public.material_catalog WHERE id=p_id;
$$;
REVOKE ALL ON FUNCTION public.material_catalog_project(uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.material_catalog_list(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
 PERFORM public.sampling_require_role(false);
 PERFORM public.sampling_check_keys(p_input,ARRAY['includeInactive']);
 IF jsonb_typeof(p_input->'includeInactive') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 RETURN (SELECT COALESCE(jsonb_agg(public.material_catalog_project(id) ORDER BY material_id),'[]'::jsonb) FROM public.material_catalog WHERE active OR (p_input->>'includeInactive')::boolean);
END $$;
CREATE FUNCTION public.material_catalog_save(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE actor uuid; mid uuid; existing public.material_catalog%ROWTYPE; k text;
BEGIN
 actor:=public.sampling_require_role(false);
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN ('owner','inventory','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['id','expectedRevision','materialId','name','category','unit','active']);
 FOREACH k IN ARRAY ARRAY['materialId','name','category','unit'] LOOP
  IF jsonb_typeof(p_input->k) IS DISTINCT FROM 'string' OR btrim(p_input->>k)='' OR length(p_input->>k)>500 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 END LOOP;
 IF p_input->>'materialId' IS DISTINCT FROM btrim(p_input->>'materialId') OR jsonb_typeof(p_input->'active') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF p_input->'id'='null'::jsonb THEN
  IF p_input->'expectedRevision' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  INSERT INTO public.material_catalog(material_id,name,category,unit,active) VALUES(p_input->>'materialId',btrim(p_input->>'name'),btrim(p_input->>'category'),btrim(p_input->>'unit'),(p_input->>'active')::boolean) RETURNING id INTO mid;
 ELSE
  mid:=public.sampling_uuid(p_input->'id');
  SELECT * INTO existing FROM public.material_catalog WHERE id=mid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF existing.revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
  IF existing.material_id IS DISTINCT FROM p_input->>'materialId' THEN RAISE EXCEPTION 'MATERIAL_ID_IMMUTABLE'; END IF;
  UPDATE public.material_catalog SET name=btrim(p_input->>'name'),category=btrim(p_input->>'category'),unit=btrim(p_input->>'unit'),active=(p_input->>'active')::boolean,revision=revision+1 WHERE id=mid;
 END IF;
 RETURN public.material_catalog_project(mid);
END $$;
REVOKE ALL ON FUNCTION public.material_catalog_list(jsonb),public.material_catalog_save(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.material_catalog_list(jsonb),public.material_catalog_save(jsonb) TO authenticated;
COMMIT;
