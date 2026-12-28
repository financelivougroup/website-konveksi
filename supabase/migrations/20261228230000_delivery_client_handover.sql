-- Keep the installed guards and projections (including optional production stages).
ALTER TABLE public.delivery_notes ADD COLUMN IF NOT EXISTS handover_photo text;

DO $patch$
DECLARE
  change record;
  definition text;
  patched text;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('public.delivery_dispatch(uuid,text,date,text,text,jsonb)'::regprocedure,
     $a$IF n.dispatched_date IS NULL THEN$a$,
     $b$
  IF p_booking='CLIENT' AND n.handover_photo IS NULL THEN RAISE EXCEPTION 'DELIVERY_PROOF'; END IF;$b$,
     'DELIVERY_PROOF'),
    ('public.delivery_evidence(uuid,text)'::regprocedure,
     $a$WHEN p_kind='signature' THEN signature$a$,
     $b$ WHEN p_kind='handover' THEN handover_photo$b$,
     'handover_photo'),
    ('public.delivery_read()'::regprocedure,
     $a$'tracking',n.tracking,$a$,
     $b$'hasHandover',n.handover_photo IS NOT NULL,$b$,
     'hasHandover')
  ) AS changes(fn, anchor, addition, marker) LOOP
    definition := pg_get_functiondef(change.fn);
    IF length(definition) - length(replace(definition, change.anchor, '')) <> length(change.anchor) THEN
      RAISE EXCEPTION 'Expected exactly one handover anchor in %', change.fn;
    END IF;
    patched := change.anchor || change.addition;
    IF strpos(definition, change.marker) = 0 THEN
      EXECUTE replace(definition, change.anchor, patched);
    ELSIF strpos(definition, patched) = 0 THEN
      RAISE EXCEPTION 'Unexpected handover definition in %', change.fn;
    END IF;
  END LOOP;
END $patch$;

CREATE OR REPLACE FUNCTION public.delivery_handover(p_id uuid, p_date date, p_carrier text, p_photo text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  n public.delivery_notes;
BEGIN
  PERFORM public.delivery_actor(true);
  SELECT * INTO n FROM public.delivery_notes WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR n.booked_by='KONVEKSI' THEN RAISE EXCEPTION 'DELIVERY_TRANSPORT'; END IF;
  IF nullif(trim(p_photo),'') IS NULL THEN RAISE EXCEPTION 'DELIVERY_PROOF'; END IF;
  PERFORM public.register_check_file(p_photo,3145728,false);

  IF n.dispatched_date IS NULL THEN
    UPDATE public.delivery_notes SET handover_photo=p_photo WHERE id=p_id;
  ELSIF n.handover_photo IS DISTINCT FROM p_photo THEN
    RAISE EXCEPTION 'DELIVERY_CONFLICT';
  END IF;
  -- The dispatch RPC also checks the date, carrier and actor on retries.
  RETURN public.delivery_dispatch(p_id,'CLIENT',p_date,p_carrier,NULL,NULL);
END $function$;

DO $owner$
DECLARE
  dispatch_owner name;
BEGIN
  SELECT pg_get_userbyid(proowner) INTO STRICT dispatch_owner FROM pg_proc
  WHERE oid='public.delivery_dispatch(uuid,text,date,text,text,jsonb)'::regprocedure;
  EXECUTE format('ALTER FUNCTION public.delivery_handover(uuid,date,text,text) OWNER TO %I', dispatch_owner);
END $owner$;
REVOKE ALL ON FUNCTION public.delivery_handover(uuid,date,text,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.delivery_handover(uuid,date,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
