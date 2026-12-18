-- Replace only the obsolete manual marker gate. Keep the current Receive rules,
-- action-key replay, permissions, row locking and event write intact.
DO $migration$
DECLARE
  body text := pg_get_functiondef('public.production_lifecycle_advance(jsonb)'::regprocedure);
  old_gate constant text := $old$IF order_row.finalized_marker IS NULL
       OR COALESCE((order_row.preparation_readiness->'marker'->>'ready')::boolean,false) IS NOT TRUE THEN
      RAISE EXCEPTION 'PREPARATION_NOT_READY';
    END IF;$old$;
  new_gate constant text := $new$IF NOT EXISTS (SELECT FROM public.production_order_variations v WHERE v.production_order_id = v_order)
       OR EXISTS (SELECT FROM public.production_order_variations v WHERE v.production_order_id = v_order
         AND (COALESCE(v.planned_quantity, 0) <= 0 OR NULLIF(btrim(v.color), '') IS NULL OR NULLIF(btrim(v.size), '') IS NULL)) THEN
      RAISE EXCEPTION 'INCOMPLETE_PLANS';
    END IF;
    IF NULLIF(btrim(order_row.marker_gelar->>'picId'), '') IS NULL
       OR NOT COALESCE(pg_input_is_valid(order_row.marker_gelar->>'date', 'date'), false)
       OR EXISTS (
         SELECT FROM public.production_order_variations v WHERE v.production_order_id = v_order
           AND NOT EXISTS (
             SELECT FROM jsonb_array_elements(order_row.marker_gelar->'rows') g
             WHERE lower(btrim(g->>'color')) = lower(btrim(v.color))
               AND (g->>'panjangPerGelar')::numeric > 0 AND (g->>'jumlahGelar')::numeric > 0
           )
       ) THEN
      RAISE EXCEPTION 'MARKER_NOT_READY';
    END IF;$new$;
BEGIN
  IF strpos(body, old_gate) = 0 THEN RAISE EXCEPTION 'Unexpected Prepare gate; review lifecycle before applying'; END IF;
  EXECUTE replace(body, old_gate, new_gate);
END
$migration$;
