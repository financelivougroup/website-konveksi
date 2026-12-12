-- Based on MCP-verified order_entry_save_with_sample definition.
-- Request may persist unknown plans; Prepare still validates complete plans.
BEGIN;
DO $$
DECLARE definition text; old_guard text; new_guard text;
BEGIN
 SELECT pg_get_functiondef('public.order_entry_save_with_sample(jsonb)'::regprocedure) INTO definition;
 old_guard:='IF public.sampling_int(x->''plannedQuantity'')<1 THEN RAISE EXCEPTION ''INVALID_INPUT: positive planned quantity''; END IF;';
 new_guard:='IF x ? ''plannedQuantity'' AND x->''plannedQuantity'' <> ''null''::jsonb THEN IF public.sampling_int(x->''plannedQuantity'')<1 THEN RAISE EXCEPTION ''INVALID_INPUT: positive planned quantity''; END IF; END IF;';
 IF position(old_guard IN definition)=0 THEN RAISE EXCEPTION 'REQUEST_PLAN_GUARD_DRIFT'; END IF;
 definition:=replace(definition,old_guard,new_guard);
 EXECUTE definition;
END $$;
COMMIT;
