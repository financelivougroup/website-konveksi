-- Preserve the existing frontend mediaRefs PHOTO/VIDEO contract.
DO $$ DECLARE f text; old text:='THEN ''image'' ELSE ''video'' END'; BEGIN
 SELECT pg_get_functiondef('public.sampling_progress_write(jsonb,boolean)'::regprocedure) INTO f;
 IF position(old IN f)=0 THEN RAISE EXCEPTION 'media type anchor changed'; END IF;
 EXECUTE replace(f,old,'THEN ''PHOTO'' ELSE ''VIDEO'' END');
END $$;
