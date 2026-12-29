-- Dispatch may predate a retrospectively entered slip. Keep the real audit timestamp.
DO $migration$
DECLARE
  fn regprocedure := 'public.delivery_dispatch(uuid,text,date,text,text,jsonb)'::regprocedure;
  src text;
  guard constant text := ' OR p_date<n.ship_date';
BEGIN
  SELECT prosrc INTO STRICT src FROM pg_proc WHERE oid=fn;
  IF position('p_date>(now() AT TIME ZONE ''Asia/Jakarta'')::date' in src)=0
     OR position('dispatched_at=clock_timestamp()' in src)=0 THEN
    RAISE EXCEPTION 'Unexpected delivery_dispatch guards';
  END IF;
  IF position(guard in src)>0 THEN
    IF array_length(string_to_array(src,guard),1)<>2 THEN RAISE EXCEPTION 'Unexpected date checks'; END IF;
    EXECUTE replace(pg_get_functiondef(fn),guard,'');
  ELSIF position('p_date IS NULL OR p_date>(now()' in src)=0 THEN
    RAISE EXCEPTION 'Unexpected dispatch date condition';
  END IF;
END $migration$;
NOTIFY pgrst, 'reload schema';
