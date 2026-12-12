BEGIN;
CREATE OR REPLACE FUNCTION public.sampling_list(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE lim integer; cid bigint; after_id uuid; st text; ids uuid[]; items jsonb; term text;
BEGIN
 PERFORM public.sampling_require_role(false);
 IF p_input ? 'search' THEN
  PERFORM public.sampling_check_keys(p_input,ARRAY['clientId','stage','afterRequestId','limit','search']);
  IF jsonb_typeof(p_input->'search') IS DISTINCT FROM 'string' OR length(p_input->>'search')>200 THEN RAISE EXCEPTION 'INVALID_INPUT: search'; END IF;
  term:=lower(btrim(p_input->>'search'));
 ELSE
  PERFORM public.sampling_check_keys(p_input,ARRAY['clientId','stage','afterRequestId','limit']);
 END IF;
 lim:=public.sampling_int(p_input->'limit'); IF lim<1 OR lim>100 THEN RAISE EXCEPTION 'INVALID_INPUT: limit'; END IF;
 IF p_input->'clientId'<>'null'::jsonb THEN
  IF jsonb_typeof(p_input->'clientId')<>'string' OR (p_input->>'clientId') !~ '^(0|[1-9][0-9]*|-[1-9][0-9]*)$' THEN RAISE EXCEPTION 'INVALID_INPUT: client'; END IF;
  cid:=(p_input->>'clientId')::bigint;
 END IF;
 IF p_input->'afterRequestId'<>'null'::jsonb THEN after_id:=public.sampling_uuid(p_input->'afterRequestId'); END IF;
 IF p_input->'stage'<>'null'::jsonb THEN st:=p_input->>'stage'; IF st NOT IN ('REQUEST','PROGRESS','WAITING_CONFIRMATION','COMPLETED') THEN RAISE EXCEPTION 'INVALID_INPUT: stage'; END IF; END IF;
 SELECT array_agg(id ORDER BY id) INTO ids FROM (
  SELECT r.id FROM public.sampling_requests r JOIN public.register_client c ON c.id=r.client_id
  WHERE (cid IS NULL OR r.client_id=cid) AND (st IS NULL OR r.stage=st) AND (after_id IS NULL OR r.id>after_id)
  AND (COALESCE(term,'')='' OR strpos(lower(r.sample_code),term)>0 OR strpos(lower(r.product),term)>0 OR strpos(lower(COALESCE(c.nama_client,'')),term)>0 OR strpos(lower(COALESCE(c.kode_client,'')),term)>0)
  ORDER BY r.id LIMIT lim+1
 ) q;
 SELECT COALESCE(jsonb_agg(public.sampling_project(x.id) ORDER BY x.id),'[]'::jsonb) INTO items FROM unnest(ids[1:lim]) x(id);
 RETURN jsonb_build_object('items',items,'nextRequestId',CASE WHEN cardinality(ids)>lim THEN ids[lim]::text ELSE NULL END);
END $$;
REVOKE ALL ON FUNCTION public.sampling_list(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sampling_list(jsonb) TO authenticated;
COMMIT;
