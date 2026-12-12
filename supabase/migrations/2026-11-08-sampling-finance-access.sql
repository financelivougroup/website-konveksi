-- Extend Sampling only; preparation/order writer policy remains unchanged.
BEGIN;
DO $$
DECLARE f text;
BEGIN
 SELECT pg_get_functiondef(p.oid) INTO f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='sampling_mutate';
 IF position('actor:=public.sampling_require_role(true);' in f)=0 THEN RAISE EXCEPTION 'Expected authorization anchor absent'; END IF;
 f:=replace(f,'actor:=public.sampling_require_role(true);','actor:=public.sampling_require_role(false); IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN (''owner'',''inventory'',''finance'')) THEN RAISE EXCEPTION ''FORBIDDEN'' USING ERRCODE=''42501''; END IF;');
 EXECUTE f;
END $$;
COMMIT;
