-- Production entry must not be gated by Sampling's write allow-list.
--
-- Root cause: order_entry_save_sample_once, order_entry_save_with_sample and
-- production_preparation_save reused public.sampling_require_role(true), whose
-- write allow-list is owner+inventory only. Owners of the production form could
-- therefore get a bare FORBIDDEN even though the same roles are allowed to write
-- Sampling (sampling_mutate allows owner/inventory/finance) and the production
-- UI has no role gate on creating an order.
--
-- Fix: a production-scoped helper with an explicit allow-list, then repoint the
-- three production entry points at it. Business validation is untouched.

CREATE OR REPLACE FUNCTION public.production_require_write()
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_role text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT role INTO v_role FROM public.profiles WHERE id = v_actor;
  IF v_role IS NULL OR v_role NOT IN ('owner', 'inventory', 'finance') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN v_actor;
END
$function$;

REVOKE ALL ON FUNCTION public.production_require_write() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.production_require_write() TO authenticated;

DO $patch$
DECLARE
  f text;
  target text := 'order_entry_save_sample_once(jsonb)';
BEGIN
  EXECUTE format('SELECT pg_get_functiondef(%L::regprocedure)', target) INTO f;
  IF position('public.sampling_require_role(true)' IN f) = 0 THEN
    RAISE EXCEPTION 'order_entry_save_sample_once: expected sampling_require_role(true)';
  END IF;
  f := replace(f, 'public.sampling_require_role(true)', 'public.production_require_write()');
  EXECUTE f;
END
$patch$;

DO $patch$
DECLARE
  f text;
  target text := 'order_entry_save_with_sample(jsonb)';
BEGIN
  EXECUTE format('SELECT pg_get_functiondef(%L::regprocedure)', target) INTO f;
  IF position('public.sampling_require_role(true)' IN f) = 0 THEN
    RAISE EXCEPTION 'order_entry_save_with_sample: expected sampling_require_role(true)';
  END IF;
  f := replace(f, 'public.sampling_require_role(true)', 'public.production_require_write()');
  EXECUTE f;
END
$patch$;

DO $patch$
DECLARE
  f text;
  target text := 'production_preparation_save(jsonb)';
BEGIN
  EXECUTE format('SELECT pg_get_functiondef(%L::regprocedure)', target) INTO f;
  IF position('public.sampling_require_role(true)' IN f) = 0 THEN
    RAISE EXCEPTION 'production_preparation_save: expected sampling_require_role(true)';
  END IF;
  f := replace(f, 'public.sampling_require_role(true)', 'public.production_require_write()');
  EXECUTE f;
END
$patch$;

NOTIFY pgrst, 'reload schema';
