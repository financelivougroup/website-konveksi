ALTER TABLE public.production_order_prices ADD COLUMN submitted_at timestamptz, ADD COLUMN submitted_by uuid;
DO $flow$
DECLARE src text;
BEGIN
  src:=pg_get_functiondef('public.control_approvals()'::regprocedure);
  IF strpos(src,$old$pr.updated_at,coalesce(p.display_name$old$)=0 THEN RAISE EXCEPTION 'Unexpected control_approvals definition'; END IF;
  src:=replace(src,$old$pr.updated_at,coalesce(p.display_name$old$,$new$coalesce(pr.submitted_at,pr.updated_at),coalesce(p.display_name$new$);
  IF strpos(src,$old$p.id::text=o.created_by::text$old$)=0 THEN RAISE EXCEPTION 'Unexpected control_approvals definition'; END IF;
  src:=replace(src,$old$p.id::text=o.created_by::text$old$,$new$p.id::text=coalesce(pr.submitted_by::text,o.created_by::text)$new$);
  IF strpos(src,$old$AND pr.total_per_piece>0$old$)=0 THEN RAISE EXCEPTION 'Unexpected control_approvals definition'; END IF;
  src:=replace(src,$old$AND pr.total_per_piece>0$old$,$new$AND (pr.submitted_at IS NOT NULL OR pr.total_per_piece>0)$new$);
  EXECUTE src;
  src:=pg_get_functiondef('public.production_order_price_save(jsonb)'::regprocedure);
  IF strpos(src,$old$PERFORM 1 FROM public.production_orders WHERE id = v_order_id FOR UPDATE;$old$)=0 THEN RAISE EXCEPTION 'Unexpected production_order_price_save definition'; END IF;
  src:=replace(src,$old$PERFORM 1 FROM public.production_orders WHERE id = v_order_id FOR UPDATE;$old$,$new$SELECT * INTO v_order FROM public.production_orders WHERE id = v_order_id FOR UPDATE;
  IF FOUND AND v_order.lifecycle_stage IS DISTINCT FROM 'COSTING' AND NOT public.production_edit_all_stages() THEN
    RAISE EXCEPTION 'STALE_STAGE';
  END IF;$new$);
  IF strpos(src,$old$SET total_per_piece = v_total::integer,$old$)=0 THEN RAISE EXCEPTION 'Unexpected production_order_price_save definition'; END IF;
  src:=replace(src,$old$SET total_per_piece = v_total::integer,$old$,$new$SET total_per_piece = v_total::integer, submitted_at = clock_timestamp(), submitted_by = v_actor,$new$);
  EXECUTE src;
  src:=pg_get_functiondef('public.production_lifecycle_advance(jsonb)'::regprocedure);
  IF strpos(src,$old$IF seen.order_id <> v_order OR seen.to_stage <> target THEN$old$)=0 THEN RAISE EXCEPTION 'Unexpected production_lifecycle_advance definition'; END IF;
  src:=replace(src,$old$IF seen.order_id <> v_order OR seen.to_stage <> target THEN$old$,$new$IF seen.order_id <> v_order OR (seen.to_stage <> target AND NOT (target='RECEIVE' AND seen.from_stage='COSTING' AND seen.to_stage='PREPARE')) OR (seen.from_stage='COSTING' AND seen.to_stage='PREPARE' AND target<>'RECEIVE') THEN$new$);
  IF strpos(src,$old$  ELSIF target = 'PREPARE' THEN$old$)=0 THEN RAISE EXCEPTION 'Unexpected production_lifecycle_advance definition'; END IF;
  src:=replace(src,$old$  ELSIF target = 'PREPARE' THEN$old$,$new$    -- No client goods to receive: the approval goes directly to preparation.
    IF jsonb_array_length(order_row.material_sourcing)>0 AND NOT EXISTS (
      SELECT FROM jsonb_array_elements(order_row.material_sourcing) m
      WHERE m->>'providedBy' IS DISTINCT FROM 'KONVEKSI'
    ) THEN target := 'PREPARE'; END IF;
  ELSIF target = 'PREPARE' THEN$new$);
  EXECUTE src;
  src:=pg_get_functiondef('public.production_material_sourcing_save(jsonb)'::regprocedure);
  IF strpos(src,$old$    IF v_row ? 'shippedQty' OR v_row ? 'shippedUnit' THEN$old$)=0 THEN RAISE EXCEPTION 'Unexpected production_material_sourcing_save definition'; END IF;
  src:=replace(src,$old$    IF v_row ? 'shippedQty' OR v_row ? 'shippedUnit' THEN$old$,$new$    IF v_row->>'providedBy'='KONVEKSI' AND (v_row ? 'shippedQty' OR v_row ? 'shippedUnit') THEN
      RAISE EXCEPTION 'INVALID_INPUT: shipment';
    END IF;
    IF v_row ? 'shippedQty' OR v_row ? 'shippedUnit' THEN$new$);
  EXECUTE src;
END $flow$;
