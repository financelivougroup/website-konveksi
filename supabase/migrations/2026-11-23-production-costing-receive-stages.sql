-- Production lifecycle: add COSTING and RECEIVE between REQUEST and PREPARE.
-- Applied live through Supabase MCP on 2026-11-23, statement by statement.
--
-- Order of approvals:
--   REQUEST  worker fills product info, per-material "provided by" + unit price
--   COSTING  owner approves the whole price breakdown
--   RECEIVE  worker records client-provided material, owner approves receipt
--   PREPARE  BOM + marker
--   CUTTING, PROGRESS, COMPLETED unchanged

ALTER TABLE public.production_orders DROP CONSTRAINT IF EXISTS production_orders_lifecycle_stage_check;
ALTER TABLE public.production_orders ADD CONSTRAINT production_orders_lifecycle_stage_check
  CHECK (lifecycle_stage IS NULL OR lifecycle_stage = ANY (ARRAY['REQUEST','COSTING','RECEIVE','PREPARE','CUTTING','PROGRESS','COMPLETED']));

-- Only the next stage in the chain is reachable; COSTING→RECEIVE and
-- RECEIVE→PREPARE are owner approvals, the other two are worker actions.
CREATE OR REPLACE FUNCTION public.production_lifecycle_advance(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_actor uuid; v_role text; key uuid; v_order text; target text; expected text; current_stage text;
  order_row public.production_orders%ROWTYPE; seen public.production_lifecycle_events%ROWTYPE;
  total integer; incomplete integer; next_stage text; has_client_material boolean; receipt_count integer;
BEGIN
  v_actor := public.production_require_write();
  SELECT role INTO v_role FROM public.profiles WHERE id = v_actor;
  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_input) AS k WHERE k NOT IN ('actionKey','orderId','target','expectedStage')) THEN
    RAISE EXCEPTION 'INVALID_INPUT: keys';
  END IF;
  IF COALESCE(p_input->>'actionKey','') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'INVALID_INPUT: actionKey';
  END IF;
  key := (p_input->>'actionKey')::uuid;
  v_order := btrim(COALESCE(p_input->>'orderId',''));
  target := p_input->>'target';
  expected := nullif(btrim(COALESCE(p_input->>'expectedStage','')), '');
  IF v_order = '' THEN RAISE EXCEPTION 'INVALID_INPUT: orderId'; END IF;
  IF target IS NULL OR target NOT IN ('COSTING','RECEIVE','PREPARE','CUTTING') THEN RAISE EXCEPTION 'INVALID_TARGET'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_order,0));
  SELECT * INTO seen FROM public.production_lifecycle_events WHERE actor = v_actor AND action_key = key;
  IF FOUND THEN
    IF seen.order_id <> v_order OR seen.to_stage <> target THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
    RETURN jsonb_build_object('actionKey', key::text, 'orderId', v_order, 'fromStage', seen.from_stage, 'stage', seen.to_stage);
  END IF;
  SELECT * INTO order_row FROM public.production_orders WHERE id = v_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  current_stage := order_row.lifecycle_stage;
  IF current_stage IS NULL THEN
    IF order_row.status IN ('FINISHED','INVOICED') THEN current_stage := 'COMPLETED';
    ELSIF EXISTS (SELECT 1 FROM public.work_orders w WHERE w.source_order_id = v_order) THEN current_stage := 'PREPARE';
    ELSE current_stage := 'REQUEST';
    END IF;
  END IF;
  IF expected IS NOT NULL AND expected <> current_stage THEN RAISE EXCEPTION 'STALE_STAGE'; END IF;
  next_stage := CASE current_stage
    WHEN 'REQUEST' THEN 'COSTING' WHEN 'COSTING' THEN 'RECEIVE'
    WHEN 'RECEIVE' THEN 'PREPARE' WHEN 'PREPARE' THEN 'CUTTING' ELSE NULL END;
  IF next_stage IS NULL OR next_stage <> target THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
  IF target = 'COSTING' THEN
    SELECT count(*), count(*) FILTER (WHERE v.planned_quantity IS NULL OR v.planned_quantity <= 0)
      INTO total, incomplete
      FROM public.production_order_variations v WHERE v.production_order_id = v_order;
    IF total = 0 OR incomplete > 0 THEN RAISE EXCEPTION 'INCOMPLETE_PLANS'; END IF;
  ELSIF target = 'RECEIVE' THEN
    IF v_role <> 'owner' THEN RAISE EXCEPTION 'FORBIDDEN: costing approval requires owner' USING ERRCODE='42501'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.production_order_prices p WHERE p.production_order_id = v_order AND p.total_per_piece > 0) THEN
      RAISE EXCEPTION 'PRICE_NOT_APPROVABLE';
    END IF;
  ELSIF target = 'PREPARE' THEN
    IF v_role <> 'owner' THEN RAISE EXCEPTION 'FORBIDDEN: receiving approval requires owner' USING ERRCODE='42501'; END IF;
    IF order_row.material_sourcing IS NOT NULL THEN
      has_client_material := EXISTS (SELECT 1 FROM jsonb_array_elements(order_row.material_sourcing) s WHERE s->>'providedBy' = 'CLIENT');
    ELSE
      has_client_material := EXISTS (
        SELECT 1 FROM jsonb_array_elements(COALESCE(order_row.sampling_bom_snapshot->'lines','[]'::jsonb)) l
         WHERE COALESCE(l->>'category','') ILIKE '%fabric%');
    END IF;
    receipt_count := COALESCE(jsonb_array_length(order_row.material_receipt), 0);
    IF has_client_material AND receipt_count = 0 THEN RAISE EXCEPTION 'MATERIAL_NOT_RECEIVED'; END IF;
  ELSE
    IF order_row.finalized_marker IS NULL
       OR COALESCE((order_row.preparation_readiness->'marker'->>'ready')::boolean,false) IS NOT TRUE THEN
      RAISE EXCEPTION 'PREPARATION_NOT_READY';
    END IF;
  END IF;
  UPDATE public.production_orders SET lifecycle_stage = target WHERE id = v_order;
  INSERT INTO public.production_lifecycle_events (order_id, action_key, from_stage, to_stage, actor)
  VALUES (v_order, key, current_stage, target, v_actor);
  RETURN jsonb_build_object('actionKey', key::text, 'orderId', v_order, 'fromStage', current_stage, 'stage', target);
END $function$;
