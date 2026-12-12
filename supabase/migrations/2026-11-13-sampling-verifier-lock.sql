-- Reread attestation after the shared parent lock, serializing concurrent ETags.
DO $$ DECLARE f text; anchor text:='IF req.stage<>''PROGRESS'''; BEGIN
 SELECT pg_get_functiondef('public.sampling_media_verify(uuid,text,text,bigint,text)'::regprocedure) INTO f;
 IF position(anchor IN f)=0 THEN RAISE EXCEPTION 'verifier lock anchor changed'; END IF;
 EXECUTE replace(f,anchor,'SELECT * INTO obj FROM public.sampling_media_objects WHERE path=p_path;
 IF NOT FOUND THEN RAISE EXCEPTION ''UNVERIFIED_MEDIA''; END IF;
 IF req.stage<>''PROGRESS''');
END $$;
