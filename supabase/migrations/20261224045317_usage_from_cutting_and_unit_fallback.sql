-- Flow #18 usage fixes: material usage starts at CUTTING, and BOM requirements
-- fall back to the matching material entry when lot unit differs from bomUnit.
-- Prepared for parent review. No transaction control; the runner owns it.

CREATE OR REPLACE FUNCTION public.material_inventory_read(p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_requirements jsonb := '[]'::jsonb;
  r record;
  v_progress jsonb;
  v_bom jsonb;
BEGIN
 PERFORM public.production_require_write(); PERFORM public.dashboard_access_require('register-material',false); PERFORM public.dashboard_access_require('material-inventory',false);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 OR p_offset IS NULL OR p_offset<0 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 FOR r IN
   SELECT l.source_order, l.material, l.unit, o.lifecycle_stage AS stage,
          sum(l.consumed) AS actual, sum(l.waste) AS waste
   FROM public.material_lots l
   LEFT JOIN public.production_orders o ON o.id = l.source_order
   GROUP BY l.source_order, l.material, l.unit, o.lifecycle_stage
   ORDER BY l.source_order, l.material, l.unit
 LOOP
   v_bom := NULL;
   BEGIN
     v_progress := public.receive_progress(r.source_order);
     SELECT e.m INTO v_bom
     FROM jsonb_array_elements(
       CASE WHEN jsonb_typeof(v_progress->'materials') = 'array'
            THEN v_progress->'materials' ELSE '[]'::jsonb END
     ) WITH ORDINALITY AS e(m, ord)
     WHERE jsonb_typeof(e.m) = 'object'
       AND e.m->>'material' = r.material
     ORDER BY CASE WHEN e.m->>'bomUnit' = r.unit THEN 0 ELSE 1 END, e.ord
     LIMIT 1;
   EXCEPTION WHEN others THEN
     v_bom := NULL;
   END;
   v_requirements := v_requirements || jsonb_build_array(jsonb_build_object(
     'orderId', r.source_order,
     'material', r.material,
     'unit', r.unit,
     'required', CASE WHEN v_bom IS NULL THEN NULL ELSE (v_bom->>'required')::numeric END,
     'bomUnit', v_bom->>'bomUnit',
     'stage', r.stage,
     'actual', r.actual,
     'waste', r.waste
   ));
 END LOOP;
 RETURN jsonb_build_object('balances',(SELECT coalesce(jsonb_agg(jsonb_build_object('orderId',source_order,'lotId',id,'owner',owner_name,'material',material,'lot',lot,'unit',unit,'onHand',on_hand,'reserved',reserved,'available',on_hand-reserved,'wip',wip,'waste',waste,'consumed',consumed) ORDER BY owner_name,material,lot,id),'[]') FROM public.material_lots),
 'movements',(SELECT coalesce(jsonb_agg(jsonb_build_object('actionKey',action_key,'lotId',lot_id,'kind',kind,'quantity',qty,'orderId',order_id,'note',note,'at',at) ORDER BY at DESC,action_key DESC),'[]') FROM (SELECT * FROM public.material_movements ORDER BY at DESC,action_key DESC LIMIT p_limit OFFSET p_offset) m),
 'counts',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'lotId',lot_id,'expected',expected,'actual',actual,'reason',reason,'status',status,'mine',creator=auth.uid()) ORDER BY created_at DESC,id),'[]') FROM public.material_counts),
 'requirements',v_requirements,
 'total',(SELECT count(*) FROM public.material_movements));
END $function$;

DO $patch$
DECLARE
  d text;
  old_stages text := $old$WHERE o.lifecycle_stage IN ('PREPARE', 'CUTTING', 'PROGRESS', 'COMPLETED')$old$;
  new_stages text := $new$WHERE o.lifecycle_stage IN ('CUTTING', 'PROGRESS', 'COMPLETED')$new$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname = 'material_register_list'
    AND pg_get_function_identity_arguments(p.oid) = ''
  LIMIT 1;
  IF d IS NULL THEN RAISE EXCEPTION 'material_register_list() not found'; END IF;
  IF position(new_stages in d) > 0 AND position(old_stages in d) = 0 THEN RETURN; END IF;
  IF position(old_stages in d) = 0 THEN
    RAISE EXCEPTION 'usage stage list not found in material_register_list';
  END IF;
  d := replace(d, old_stages, new_stages);
  EXECUTE d;
END $patch$;
