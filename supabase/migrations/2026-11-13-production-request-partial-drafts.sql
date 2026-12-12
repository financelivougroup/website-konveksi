-- Scoped Request draft extension; live objects inspected through Supabase MCP.
ALTER TABLE public.production_order_variations ALTER COLUMN color DROP NOT NULL, ALTER COLUMN size DROP NOT NULL, ALTER COLUMN variation_id DROP NOT NULL, ALTER COLUMN work_code DROP NOT NULL;
DO $migration$
DECLARE d text; a integer; z integer;
BEGIN
 d:=pg_get_functiondef('public.order_entry_save(text,text,text,text,text,text,jsonb,jsonb,text)'::regprocedure);
 d:=replace(d,'OR NULLIF(btrim(COALESCE(p_client_production_code, '''')), '''') IS NULL','');
 d:=replace(d,'btrim(p_client_production_code)','p_client_production_code');
 d:=replace(d,'jsonb_typeof(p_variations) <> ''array'' OR jsonb_array_length(p_variations) = 0','jsonb_typeof(p_variations) IS DISTINCT FROM ''array''');
 a:=strpos(d,'  -- Quantity TIDAK lagi diperiksa:'); z:=strpos(d,'  IF jsonb_typeof(p_components)');
 IF a=0 OR z<a THEN RAISE EXCEPTION 'REQUEST_SAVE_DRIFT'; END IF;
 d:=substr(d,1,a-1)||$code$
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_variations) x(color text,size text) WHERE nullif(btrim(color),'') IS NOT NULL AND nullif(btrim(size),'') IS NOT NULL GROUP BY lower(btrim(color)),lower(btrim(size)) HAVING count(*)>1) THEN RAISE EXCEPTION 'DUPLICATE_VARIATION'; END IF;
$code$||substr(d,z);
 d:=replace(d,'IF v_component_count <> 8','IF jsonb_array_length(p_components)>0 AND (v_component_count <> 8');
 d:=replace(d,'OR v_component_total <= 0 THEN','OR v_component_total <= 0) THEN');
 a:=strpos(d,'    DELETE FROM public.production_order_variations pov'); z:=strpos(d,'  ELSE'||chr(10)||'    UPDATE public.production_order_variations pov');
 IF a=0 OR z<a THEN RAISE EXCEPTION 'REQUEST_VARIATIONS_DRIFT'; END IF;
 d:=substr(d,1,a-1)||$code$
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_variations) x WHERE x->>'id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.production_order_variations v WHERE v.id=(x->>'id')::uuid AND v.production_order_id=v_order_id)) THEN RAISE EXCEPTION 'UNKNOWN_VARIATION'; END IF;
    IF (SELECT count(*) FROM jsonb_array_elements(p_variations) x WHERE x->>'id' IS NOT NULL)<>(SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(p_variations) x WHERE x->>'id' IS NOT NULL) THEN RAISE EXCEPTION 'DUPLICATE_VARIATION_ID'; END IF;
    DELETE FROM public.production_order_variations v WHERE v.production_order_id=v_order_id AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_variations) x WHERE v.id::text=x->>'id' OR (x->>'id' IS NULL AND lower(btrim(v.color)) IS NOT DISTINCT FROM lower(nullif(btrim(x->>'color'),'')) AND lower(btrim(v.size)) IS NOT DISTINCT FROM lower(nullif(btrim(x->>'size'),''))));
    FOR v_input_structure IN SELECT value FROM jsonb_array_elements(p_variations) LOOP
      UPDATE public.production_order_variations v SET color=nullif(btrim(v_input_structure->>'color'),''),size=nullif(btrim(v_input_structure->>'size'),''),variation_id=CASE WHEN nullif(btrim(v_input_structure->>'color'),'') IS NOT NULL AND nullif(btrim(v_input_structure->>'size'),'') IS NOT NULL THEN btrim(p_product_id)||'-'||public.production_color_abbreviation(v_input_structure->>'color')||'-'||btrim(v_input_structure->>'size') END,work_code=CASE WHEN nullif(btrim(v_input_structure->>'color'),'') IS NOT NULL AND nullif(btrim(v_input_structure->>'size'),'') IS NOT NULL THEN v_production_code||' | '||btrim(p_product)||' | '||btrim(v_input_structure->>'color')||' | '||btrim(v_input_structure->>'size') END,updated_at=v_now
      WHERE v.production_order_id=v_order_id AND (v.id::text=v_input_structure->>'id' OR (v_input_structure->>'id' IS NULL AND lower(v.color) IS NOT DISTINCT FROM lower(nullif(btrim(v_input_structure->>'color'),'')) AND lower(v.size) IS NOT DISTINCT FROM lower(nullif(btrim(v_input_structure->>'size'),''))));
      IF NOT FOUND THEN
        INSERT INTO public.production_order_variations(production_order_id,color,size,quantity,variation_id,work_code,sort_order)
        VALUES(v_order_id,nullif(btrim(v_input_structure->>'color'),''),nullif(btrim(v_input_structure->>'size'),''),0,CASE WHEN nullif(btrim(v_input_structure->>'color'),'') IS NOT NULL AND nullif(btrim(v_input_structure->>'size'),'') IS NOT NULL THEN btrim(p_product_id)||'-'||public.production_color_abbreviation(v_input_structure->>'color')||'-'||btrim(v_input_structure->>'size') END,CASE WHEN nullif(btrim(v_input_structure->>'color'),'') IS NOT NULL AND nullif(btrim(v_input_structure->>'size'),'') IS NOT NULL THEN v_production_code||' | '||btrim(p_product)||' | '||btrim(v_input_structure->>'color')||' | '||btrim(v_input_structure->>'size') END,(SELECT count(*) FROM public.production_order_variations WHERE production_order_id=v_order_id));
      END IF;
    END LOOP;
$code$||substr(d,z);
 d:=replace(d,'  INSERT INTO public.production_order_prices (production_order_id','  IF jsonb_array_length(p_components)>0 THEN'||chr(10)||'  INSERT INTO public.production_order_prices (production_order_id');
 d:=replace(d,'  RETURN public.order_entry_get(v_order_id);','  END IF;'||chr(10)||'  RETURN public.order_entry_get(v_order_id);');
 EXECUTE d;
 d:=pg_get_functiondef('public.order_entry_save_with_sample(jsonb)'::regprocedure);
 d:=replace(d,'lower(btrim(v.color))=lower(btrim(x.value->>''color'')) AND lower(btrim(v.size))=lower(btrim(x.value->>''size''))','(v.id::text=x.value->>''id'' OR (x.value->>''id'' IS NULL AND lower(btrim(v.color)) IS NOT DISTINCT FROM lower(nullif(btrim(x.value->>''color''),'''')) AND lower(btrim(v.size)) IS NOT DISTINCT FROM lower(nullif(btrim(x.value->>''size''),''''))))');
 EXECUTE d;
 -- Preserve final/started immutability; only unpulled draft membership can change.
 d:=pg_get_functiondef('public.sample_variation_integrity_guard()'::regprocedure);
 d:=replace(d,'IF sample IS NOT NULL THEN','IF sample IS NOT NULL AND EXISTS(SELECT 1 FROM public.production_orders WHERE id=oid AND (status<>''DRAFT'' OR EXISTS(SELECT 1 FROM public.work_orders WHERE source_order_id=oid))) THEN');
 EXECUTE d;
 -- Absent price stays unknown, not authoritative zero.
 d:=pg_get_functiondef('public.order_entry_get(text)'::regprocedure);
 d:=replace(d,'COALESCE(pop.total_per_piece, 0)','pop.total_per_piece');
 d:=replace(d,'''quantity'', pov.quantity,','''quantity'', pov.quantity, ''plannedQuantity'', pov.planned_quantity,');
 EXECUTE d;
 d:=pg_get_functiondef('public.order_entry_list()'::regprocedure); d:=replace(d,'COALESCE(pop.total_per_piece, 0)','pop.total_per_piece'); EXECUTE d;
END $migration$;
-- Revalidate draft completeness on every execution route, including legacy Pull.
CREATE OR REPLACE FUNCTION public.production_request_plan_complete(p_order_id text) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.production_order_variations WHERE production_order_id=p_order_id) AND NOT EXISTS(SELECT 1 FROM public.production_order_variations WHERE production_order_id=p_order_id AND (nullif(btrim(color),'') IS NULL OR nullif(btrim(size),'') IS NULL OR variation_id IS NULL OR work_code IS NULL OR planned_quantity IS NULL OR planned_quantity<=0))
$$;
REVOKE ALL ON FUNCTION public.production_request_plan_complete(text) FROM PUBLIC;
DO $migration$
DECLARE d text;
BEGIN
 d:=pg_get_functiondef('public.sample_execution_link_guard()'::regprocedure);
 d:=replace(d,'IF TG_OP<>''DELETE'' AND protected AND NOT EXISTS','IF TG_OP=''INSERT'' AND protected AND NOT public.production_preparation_ready(NEW.source_order_id) THEN RAISE EXCEPTION ''PREPARATION_NOT_READY''; END IF; IF TG_OP<>''DELETE'' AND protected AND NOT EXISTS'); EXECUTE d;
 d:=pg_get_functiondef('public.production_preparation_ready(text)'::regprocedure);
 d:=replace(d,'IF r IS NULL OR m IS NULL THEN','IF NOT public.production_request_plan_complete(p_order_id) OR r IS NULL OR m IS NULL THEN'); EXECUTE d;
 d:=pg_get_functiondef('public.production_preparation_save(jsonb)'::regprocedure);
 d:=replace(d,'r:=p_input->''readiness'';','IF NOT public.production_request_plan_complete(p.id) THEN RAISE EXCEPTION ''REQUEST_PLAN_INCOMPLETE''; END IF; r:=p_input->''readiness'';'); EXECUTE d;
 d:=pg_get_functiondef('public.pull_production_order_to_konveksi(text,text)'::regprocedure);
 d:=replace(d,'  IF NOT public.production_order_price_is_complete(v_po.id) THEN','  IF v_po.sampling_bom_snapshot IS NOT NULL AND (NOT public.production_request_plan_complete(v_po.id) OR NOT public.production_preparation_ready(v_po.id)) THEN RAISE EXCEPTION ''PREPARATION_NOT_READY''; END IF;'||chr(10)||'  IF NOT public.production_order_price_is_complete(v_po.id) THEN'); EXECUTE d;
END $migration$;
