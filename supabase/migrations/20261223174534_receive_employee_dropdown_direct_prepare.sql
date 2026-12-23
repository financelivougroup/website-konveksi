-- Flow 18 / Inbound Receive #13-17
-- Shared helpers stay private; production_lifecycle_advance is deliberately not replaced.

CREATE OR REPLACE FUNCTION public.receive_active_employees()
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', r.id, 'name', btrim(r.pic_penjahit))
    ORDER BY lower(btrim(r.pic_penjahit)), r.id
  ), '[]'::jsonb)
  FROM public.register_penjahit r
  WHERE lower(btrim(COALESCE(NULLIF(r.status, ''), 'Aktif'))) = 'aktif'
    AND NULLIF(btrim(r.pic_penjahit), '') IS NOT NULL;
$function$;
REVOKE ALL ON FUNCTION public.receive_active_employees() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.receive_employee_valid(p_employee text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  SELECT btrim(COALESCE(p_employee, '')) ~ '^[0-9]{1,9}$'
    AND EXISTS (
      SELECT 1 FROM public.register_penjahit r
      WHERE r.id::text = btrim(p_employee)
        AND lower(btrim(COALESCE(NULLIF(r.status, ''), 'Aktif'))) = 'aktif'
    );
$function$;
REVOKE ALL ON FUNCTION public.receive_employee_valid(text) FROM PUBLIC, anon, authenticated;

-- Separate, private completion helper. Only a fully received client manifest may
-- move RECEIVE -> PREPARE; it records the same event shape as the lifecycle RPC.
CREATE OR REPLACE FUNCTION public.receive_complete_prepare(
  p_order_id text,
  p_action_key uuid,
  p_actor uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  o public.production_orders%ROWTYPE;
  p jsonb;
  seen public.production_lifecycle_events%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.production_orders
    WHERE id = btrim(COALESCE(p_order_id, '')) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF p_action_key IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT: actionKey'; END IF;
  IF o.lifecycle_stage IS DISTINCT FROM 'RECEIVE' THEN
    RETURN jsonb_build_object('stage', o.lifecycle_stage, 'advanced', false);
  END IF;
  p := public.receive_progress(o.id);
  IF p->'materials' = '[]'::jsonb OR NOT COALESCE((p->>'complete')::boolean, false) THEN
    RAISE EXCEPTION 'MATERIAL_NOT_RECEIVED';
  END IF;
  IF p_actor IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT: actor'; END IF;
  SELECT * INTO seen FROM public.production_lifecycle_events
    WHERE actor = p_actor AND action_key = p_action_key;
  IF FOUND THEN
    IF seen.order_id <> o.id OR seen.to_stage <> 'PREPARE' THEN
      RAISE EXCEPTION 'ACTION_KEY_REUSED';
    END IF;
    RETURN jsonb_build_object('stage', seen.to_stage, 'advanced', false);
  END IF;
  PERFORM set_config('app.receive_completion', 'on', true);
  BEGIN
    UPDATE public.production_orders SET lifecycle_stage = 'PREPARE' WHERE id = o.id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.receive_completion', 'off', true);
    RAISE;
  END;
  PERFORM set_config('app.receive_completion', 'off', true);
  INSERT INTO public.production_lifecycle_events
    (order_id, action_key, from_stage, to_stage, actor)
  VALUES (o.id, p_action_key, 'RECEIVE', 'PREPARE', p_actor);
  RETURN jsonb_build_object('stage', 'PREPARE', 'advanced', true);
END;
$function$;
REVOKE ALL ON FUNCTION public.receive_complete_prepare(text, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Allow the trusted completion helper only. Direct updates still require an
-- owner, and partial deliveries can never leave Receive.
CREATE OR REPLACE FUNCTION public.receive_require_complete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE p jsonb;
BEGIN
  IF old.lifecycle_stage = 'RECEIVE' AND new.lifecycle_stage IS DISTINCT FROM 'RECEIVE' THEN
    p := public.receive_progress(old.id);
    IF p->'materials' <> '[]'::jsonb THEN
      IF current_setting('app.receive_completion', true) = 'on' THEN
        IF NOT COALESCE((p->>'complete')::boolean, false) THEN
          RAISE EXCEPTION 'MATERIAL_NOT_RECEIVED';
        END IF;
      ELSE
        IF NOT EXISTS (SELECT FROM public.profiles WHERE id = auth.uid() AND role = 'owner') THEN
          RAISE EXCEPTION 'FORBIDDEN';
        END IF;
        IF NOT ((p->>'complete')::boolean AND (p->>'final')::boolean) THEN
          RAISE EXCEPTION 'MATERIAL_NOT_RECEIVED';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN new;
END;
$function$;
REVOKE ALL ON FUNCTION public.receive_require_complete() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.receive_form_public_get(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE o public.production_orders%ROWTYPE;
BEGIN
  -- Resolve the token before revealing anything, including the employee list.
  SELECT po.* INTO o
    FROM public.receive_form_links l
    JOIN public.production_orders po ON po.id = l.order_id
   WHERE l.token_hash = encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex')
     AND l.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  RETURN jsonb_build_object(
    'order', jsonb_build_object(
      'id', o.id, 'product', o.product, 'brand', o.brand,
      'productionCode', o.product_note, 'stage', o.lifecycle_stage
    ),
    'employees', public.receive_active_employees()
  ) || public.receive_progress(o.id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.receive_stage_get(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE o public.production_orders%ROWTYPE;
BEGIN
  PERFORM public.dashboard_access_require('receive-barang', false);
  PERFORM public.sampling_require_role(false);
  SELECT * INTO o FROM public.production_orders WHERE id = btrim(COALESCE(p_order_id, ''));
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  RETURN jsonb_build_object(
    'order', jsonb_build_object(
      'id', o.id, 'product', o.product, 'brand', o.brand,
      'productionCode', o.product_note, 'stage', o.lifecycle_stage,
      'productId', o.product_id,
      'totalQuantity', (SELECT sum(planned_quantity) FROM public.production_order_variations WHERE production_order_id = o.id)
    ),
    'employees', public.receive_active_employees(),
    'picId', o.material_receipt_pic_id,
    'date', o.material_receipt_date::text
  ) || public.receive_progress(o.id);
END;
$function$;
REVOKE ALL ON FUNCTION public.receive_stage_get(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_stage_get(text) TO authenticated;

-- Embedded Receive step inside the order card keeps its production-monitoring
-- access; it must not require warehouse module access.
CREATE OR REPLACE FUNCTION public.receive_progress_get(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE o public.production_orders%ROWTYPE;
BEGIN
  PERFORM public.dashboard_access_require('production-monitoring', false);
  PERFORM public.sampling_require_role(false);
  SELECT * INTO o FROM public.production_orders WHERE id = btrim(COALESCE(p_order_id, ''));
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  RETURN jsonb_build_object(
    'order', jsonb_build_object(
      'id', o.id, 'product', o.product, 'brand', o.brand,
      'productionCode', o.product_note, 'stage', o.lifecycle_stage
    ),
    'picId', o.material_receipt_pic_id,
    'date', o.material_receipt_date::text
  ) || public.receive_progress(o.id);
END;
$function$;
REVOKE ALL ON FUNCTION public.receive_progress_get(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_progress_get(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.receive_form_public_save(p_token text, p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  oid text; actor_id uuid; link_actor uuid; h text;
  o public.production_orders%ROWTYPE;
  k uuid; old_event public.receive_deliveries%ROWTYPE;
  progress jsonb; x jsonb; proof text; seen text[] := '{}';
  found_photo boolean; final boolean; dt date; v_pic text;
  v_complete boolean; v_stage text; v_actor uuid; outcome jsonb;
BEGIN
  IF p_token IS NULL THEN
    actor_id := public.production_require_write();
    oid := p_input->>'orderId';
  ELSE
    h := encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex');
    SELECT l.order_id, l.created_by INTO oid, link_actor
      FROM public.receive_form_links l
     WHERE l.token_hash = h AND l.revoked_at IS NULL;
  END IF;
  IF oid IS NULL OR oid IS DISTINCT FROM p_input->>'orderId' THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(oid, 0));
  SELECT * INTO o FROM public.production_orders WHERE id = oid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF p_token IS NOT NULL THEN
    PERFORM 1 FROM public.receive_form_links
      WHERE token_hash = h AND order_id = oid AND revoked_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  END IF;
  IF jsonb_typeof(p_input) <> 'object'
     OR EXISTS (SELECT FROM jsonb_object_keys(p_input) j WHERE j NOT IN
       ('orderId','actionKey','revision','lines','picId','date','final'))
     OR jsonb_typeof(p_input->'lines') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_input->'final') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_input->'actionKey') IS DISTINCT FROM 'string'
     OR coalesce(p_input->>'actionKey','') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     OR jsonb_typeof(p_input->'picId') IS DISTINCT FROM 'string'
     OR length(btrim(p_input->>'picId')) NOT BETWEEN 1 AND 20
     OR coalesce(p_input->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR NOT pg_input_is_valid(p_input->>'date', 'date') THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  v_pic := btrim(p_input->>'picId');
  IF NOT public.receive_employee_valid(v_pic) THEN RAISE EXCEPTION 'INVALID_INPUT: picId'; END IF;
  dt := (p_input->>'date')::date;
  k := (p_input->>'actionKey')::uuid;
  final := (p_input->>'final')::boolean;

  SELECT * INTO old_event FROM public.receive_deliveries WHERE action_key = k;
  IF FOUND THEN
    IF old_event.actor IS DISTINCT FROM actor_id THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
    IF old_event.payload <> p_input
       AND old_event.payload <> jsonb_set(p_input, '{final}', 'true'::jsonb) THEN
      RAISE EXCEPTION 'ACTION_KEY_REUSED';
    END IF;
    progress := public.receive_progress(oid);
    v_complete := COALESCE((progress->>'complete')::boolean, false);
    RETURN jsonb_build_object(
      'orderId', oid, 'revision', old_event.revision::text,
      'final', COALESCE((old_event.payload->>'final')::boolean, v_complete),
      'complete', v_complete, 'stage', o.lifecycle_stage
    );
  END IF;

  IF o.lifecycle_stage IS DISTINCT FROM 'RECEIVE' THEN RAISE EXCEPTION 'STAGE_CHANGED'; END IF;
  progress := public.receive_progress(oid);
  IF progress->'revision' IS DISTINCT FROM p_input->'revision'
     OR (progress->>'final')::boolean THEN RAISE EXCEPTION 'STALE_RECEIPT'; END IF;
  IF progress->'materials' = '[]'::jsonb OR jsonb_array_length(p_input->'lines') > 200
     OR (NOT final AND p_input->'lines' = '[]'::jsonb) THEN
    RAISE EXCEPTION 'INVALID_INPUT: lines';
  END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(p_input->'lines') LOOP
    IF jsonb_typeof(x) <> 'object'
       OR EXISTS (SELECT FROM jsonb_object_keys(x) j WHERE j NOT IN ('material','qty','unit','photoPath'))
       OR jsonb_typeof(x->'qty') IS DISTINCT FROM 'number'
       OR (x->>'qty')::numeric <= 0 OR (x->>'qty')::numeric > 1000000000
       OR x->>'material' = ANY(seen)
       OR NOT EXISTS (
         SELECT FROM jsonb_array_elements(progress->'materials') m
         WHERE m->'material' = x->'material' AND m->'unit' = x->'unit'
           AND m->>'material' <> '' AND m->>'unit' <> ''
       ) THEN
      RAISE EXCEPTION 'INVALID_INPUT: material';
    END IF;
    seen := array_append(seen, x->>'material');
    proof := x->>'photoPath';
    IF proof IS NULL OR split_part(proof, '/', 1) <> oid
       OR proof !~ '^[a-zA-Z0-9_-]+/(local-)?[a-f0-9-]{36}[.](jpg|png|webp)$' THEN
      RAISE EXCEPTION 'INVALID_PHOTO';
    END IF;
    IF split_part(proof, '/', 2) LIKE 'local-%' THEN
      SELECT exists(SELECT FROM public.production_local_media WHERE order_id = oid AND path = proof) INTO found_photo;
    ELSIF EXISTS (SELECT FROM public.receive_proofs r
                   WHERE r.path = proof AND r.order_id = oid AND r.body IS NOT NULL
                     AND r.actor_key = COALESCE(h, actor_id::text)) THEN
      found_photo := true;
    ELSIF to_regclass('storage.objects') IS NOT NULL THEN
      EXECUTE $q$SELECT exists(SELECT FROM storage.objects WHERE bucket_id='receive-proofs' AND name=$1)$q$
        INTO found_photo USING proof;
    ELSE found_photo := false;
    END IF;
    IF NOT found_photo THEN RAISE EXCEPTION 'INVALID_PHOTO'; END IF;
  END LOOP;

  INSERT INTO public.receive_deliveries(action_key, order_id, revision, payload, actor)
  VALUES (k, oid, (progress->>'revision')::int + 1, p_input, actor_id);
  progress := public.receive_progress(oid);
  v_complete := COALESCE((progress->>'complete')::boolean, false);
  IF final AND NOT v_complete THEN RAISE EXCEPTION 'MATERIAL_NOT_RECEIVED'; END IF;
  -- A full client manifest is a complete receipt even when the client omitted
  -- the final flag; normalize the immutable event before advancing.
  IF v_complete AND NOT final THEN
    UPDATE public.receive_deliveries SET payload = jsonb_set(payload, '{final}', 'true'::jsonb)
      WHERE action_key = k;
    final := true;
  END IF;
  IF p_input->'lines' <> '[]'::jsonb THEN
    UPDATE public.production_orders
       SET material_receipt = (
             SELECT jsonb_agg(jsonb_build_object(
               'material', m->>'material', 'unit', m->>'unit',
               'qty', m->'received', 'photoPath', m->>'photoPath'))
             FROM jsonb_array_elements(progress->'materials') m
             WHERE (m->>'received')::numeric > 0
           ),
           material_receipt_pic_id = v_pic,
           material_receipt_date = dt,
           material_receipt_updated_at = clock_timestamp(),
           material_receipt_updated_by = actor_id
     WHERE id = oid;
  END IF;
  IF v_complete THEN
    v_actor := COALESCE(actor_id, link_actor);
    IF v_actor IS NULL THEN
      SELECT id INTO v_actor FROM public.profiles
       ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id LIMIT 1;
    END IF;
    outcome := public.receive_complete_prepare(oid, k, v_actor);
    v_stage := outcome->>'stage';
  ELSE
    v_stage := o.lifecycle_stage;
  END IF;
  RETURN jsonb_build_object(
    'orderId', oid, 'revision', progress->>'revision',
    'final', final, 'complete', v_complete, 'stage', v_stage
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.receive_form_public_get(text), public.receive_form_public_save(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.receive_form_public_get(text), public.receive_form_public_save(text, jsonb) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
