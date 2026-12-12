-- Explicit production lifecycle stage (REQUEST -> PREPARE -> CUTTING).
--
-- Why: a saved Request could never reach Prepare. The board stage was derived
-- from data, and the only way to create Work Orders is
-- pull_production_order_to_konveksi, which refuses with PREPARATION_NOT_READY
-- until readiness is complete - and readiness is entered on the Prepare stage
-- that could not be opened yet.
--
-- Existing orders keep lifecycle_stage = NULL so their stage stays derived
-- exactly as before; no historical row is rewritten.
--
-- Jalankan seluruh file ini di Supabase SQL Editor, lalu reload aplikasi.

ALTER TABLE public.production_orders
  ADD COLUMN IF NOT EXISTS lifecycle_stage text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'production_orders_lifecycle_stage_check'
  ) THEN
    ALTER TABLE public.production_orders
      ADD CONSTRAINT production_orders_lifecycle_stage_check
      CHECK (lifecycle_stage IS NULL OR lifecycle_stage IN ('REQUEST', 'PREPARE', 'CUTTING', 'PROGRESS', 'COMPLETED'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.production_lifecycle_events (
  id bigserial PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  action_key uuid NOT NULL,
  from_stage text,
  to_stage text NOT NULL,
  actor uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT production_lifecycle_events_actor_key UNIQUE (actor, action_key)
);

ALTER TABLE public.production_lifecycle_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.production_lifecycle_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.production_lifecycle_advance(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor uuid;
  key uuid;
  oid text;
  target text;
  expected text;
  current_stage text;
  order_row public.production_orders%ROWTYPE;
  seen public.production_lifecycle_events%ROWTYPE;
  incomplete integer;
  total integer;
BEGIN
  v_actor := public.production_require_write();

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_input) AS k
    WHERE k NOT IN ('actionKey', 'orderId', 'target', 'expectedStage')
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT: keys';
  END IF;

  IF COALESCE(p_input ->> 'actionKey', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'INVALID_INPUT: actionKey';
  END IF;
  key := (p_input ->> 'actionKey')::uuid;
  oid := btrim(COALESCE(p_input ->> 'orderId', ''));
  target := p_input ->> 'target';
  expected := nullif(btrim(COALESCE(p_input ->> 'expectedStage', '')), '');

  IF oid = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;
  IF target IS NULL OR target NOT IN ('PREPARE', 'CUTTING') THEN
    RAISE EXCEPTION 'INVALID_TARGET';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(oid, 0));

  SELECT * INTO seen FROM public.production_lifecycle_events
  WHERE actor = v_actor AND action_key = key;
  IF FOUND THEN
    IF seen.order_id <> oid OR seen.to_stage <> target THEN
      RAISE EXCEPTION 'ACTION_KEY_REUSED';
    END IF;
    RETURN jsonb_build_object(
      'actionKey', key::text, 'orderId', oid,
      'fromStage', seen.from_stage, 'stage', seen.to_stage);
  END IF;

  SELECT * INTO order_row FROM public.production_orders WHERE id = oid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  -- Legacy rows have no explicit stage yet: keep the derived meaning so an
  -- already-executed order can never be pushed back into PREPARE.
  current_stage := order_row.lifecycle_stage;
  IF current_stage IS NULL THEN
    IF order_row.status IN ('FINISHED', 'INVOICED') THEN
      current_stage := 'COMPLETED';
    ELSIF EXISTS (SELECT 1 FROM public.work_orders w WHERE w.source_order_id = oid) THEN
      current_stage := 'PREPARE';
    ELSE
      current_stage := 'REQUEST';
    END IF;
  END IF;

  IF expected IS NOT NULL AND expected <> current_stage THEN
    RAISE EXCEPTION 'STALE_STAGE';
  END IF;

  IF target = 'PREPARE' THEN
    IF current_stage <> 'REQUEST' THEN
      RAISE EXCEPTION 'INVALID_STATE';
    END IF;
    SELECT count(*), count(*) FILTER (WHERE v.planned_quantity IS NULL OR v.planned_quantity <= 0)
      INTO total, incomplete
      FROM public.production_order_variations v
      WHERE v.production_order_id = oid;
    IF total = 0 OR incomplete > 0 THEN
      RAISE EXCEPTION 'INCOMPLETE_PLANS';
    END IF;
    UPDATE public.production_orders SET lifecycle_stage = 'PREPARE' WHERE id = oid;
  ELSE
    IF current_stage <> 'PREPARE' THEN
      RAISE EXCEPTION 'INVALID_STATE';
    END IF;
    IF order_row.preparation_readiness IS NULL
      OR COALESCE((order_row.preparation_readiness -> 'fabric' ->> 'ready')::boolean, false) IS NOT TRUE
      OR COALESCE((order_row.preparation_readiness -> 'material' ->> 'ready')::boolean, false) IS NOT TRUE
      OR COALESCE((order_row.preparation_readiness -> 'marker' ->> 'ready')::boolean, false) IS NOT TRUE
      OR order_row.finalized_marker IS NULL THEN
      RAISE EXCEPTION 'PREPARATION_NOT_READY';
    END IF;
    UPDATE public.production_orders SET lifecycle_stage = 'CUTTING' WHERE id = oid;
  END IF;

  INSERT INTO public.production_lifecycle_events (order_id, action_key, from_stage, to_stage, actor)
  VALUES (oid, key, current_stage, target, v_actor);

  RETURN jsonb_build_object(
    'actionKey', key::text, 'orderId', oid,
    'fromStage', current_stage, 'stage', target);
END
$function$;

REVOKE ALL ON FUNCTION public.production_lifecycle_advance(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_lifecycle_advance(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
