-- Keep the existing role guards, historical snapshots and downstream receipt projections.
DO $request$
DECLARE d text; a text;
BEGIN
  d := pg_get_functiondef('public.sampling_validate_sourced_lines(jsonb,text)'::regprocedure);
  IF strpos(d, $tag$Sampling names only$tag$) = 0 THEN
    a := $old$IF jsonb_typeof(l->'quantity') IS DISTINCT FROM 'number' THEN$old$;
    IF strpos(d,a)=0 OR strpos(substr(d,strpos(d,a)+length(a)),a)>0 THEN RAISE EXCEPTION 'Unexpected definition: sampling_validate_sourced_lines(jsonb,text)'; END IF;
    EXECUTE replace(d,a,$new$-- Sampling names only; no production rate yet.
  IF l->>'quantity' IS NULL THEN CONTINUE; END IF;
  IF jsonb_typeof(l->'quantity') IS DISTINCT FROM 'number' THEN$new$);
  END IF;
  d := pg_get_functiondef('public.production_material_sourcing_get(text)'::regprocedure);
  IF strpos(d, $tag$Unassigned Request materials$tag$) = 0 THEN
    a := $old$SELECT COALESCE(jsonb_agg(jsonb_build_object('materialId'$old$;
    IF strpos(d,a)=0 OR strpos(substr(d,strpos(d,a)+length(a)),a)>0 THEN RAISE EXCEPTION 'Unexpected definition: production_material_sourcing_get(text)'; END IF;
    EXECUTE replace(d,a,$new$IF COALESCE(v_order.lifecycle_stage,'REQUEST') = 'REQUEST' THEN
    -- Unassigned Request materials: never guess a supplier or rate.
    SELECT coalesce(jsonb_agg(jsonb_build_object('materialId',coalesce(line->>'materialId',line->>'id'),
      'category',coalesce(line->>'category',''),'unit',coalesce(line->>'unit',''),
      'qtyPerPiece',null,'providedBy',null,'unitPrice',null) ORDER BY ord),'[]'::jsonb)
    INTO v_rows FROM jsonb_array_elements(v_order.sampling_bom_snapshot->'lines') WITH ORDINALITY t(line,ord);
    RETURN jsonb_build_object('orderId',v_order.id,'rows',v_rows,'saved',false);
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('materialId'$new$);
  END IF;
  d := pg_get_functiondef('public.production_material_sourcing_save(jsonb)'::regprocedure);
  IF strpos(d, $tag$REQUEST_MATERIALS_REQUIRED$tag$) = 0 THEN
    a := $old$FOR v_row IN SELECT value FROM jsonb_array_elements(v_rows) LOOP$old$;
    IF strpos(d,a)=0 OR strpos(substr(d,strpos(d,a)+length(a)),a)>0 THEN RAISE EXCEPTION 'Unexpected definition: production_material_sourcing_save(jsonb)'; END IF;
    EXECUTE replace(d,a,$new$IF jsonb_array_length(v_rows)=0 THEN RAISE EXCEPTION 'REQUEST_MATERIALS_REQUIRED'; END IF;
  FOR v_row IN SELECT value FROM jsonb_array_elements(v_rows) LOOP$new$);
  END IF;
  d := pg_get_functiondef('public.production_lifecycle_advance(jsonb)'::regprocedure);
  IF strpos(d, $tag$REQUEST_MATERIALS_REQUIRED$tag$) = 0 THEN
    a := $old$IF total = 0 OR incomplete > 0 THEN RAISE EXCEPTION 'INCOMPLETE_PLANS'; END IF;
  ELSIF target = 'RECEIVE' THEN$old$;
    IF strpos(d,a)=0 OR strpos(substr(d,strpos(d,a)+length(a)),a)>0 THEN RAISE EXCEPTION 'Unexpected definition: production_lifecycle_advance(jsonb)'; END IF;
    EXECUTE replace(d,a,$new$IF total = 0 OR incomplete > 0 THEN RAISE EXCEPTION 'INCOMPLETE_PLANS'; END IF;
    IF coalesce(jsonb_array_length(order_row.material_sourcing),0)=0 OR EXISTS (
      SELECT FROM jsonb_array_elements(order_row.material_sourcing) m
      WHERE coalesce(m->>'providedBy','') NOT IN ('CLIENT','KONVEKSI')
         OR nullif(btrim(m->>'materialId'),'') IS NULL OR nullif(btrim(m->>'unit'),'') IS NULL
         OR jsonb_typeof(m->'qtyPerPiece') IS DISTINCT FROM 'number' OR (m->>'qtyPerPiece')::numeric <= 0
         OR (m ? 'sizeRates' AND EXISTS (
           SELECT FROM public.production_order_variations v WHERE v.production_order_id=v_order AND NOT EXISTS (
             SELECT FROM jsonb_array_elements(m->'sizeRates') rate
             WHERE upper(btrim(rate->>'size'))=upper(btrim(v.size)) AND (rate->>'qtyPerPiece')::numeric>0)))
    ) THEN RAISE EXCEPTION 'REQUEST_MATERIALS_REQUIRED'; END IF;
  ELSIF target = 'RECEIVE' THEN$new$);
  END IF;
END $request$;