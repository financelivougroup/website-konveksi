-- Local only. Derive from persisted numeric AT history, never allocation state or notes.
DO $migration$
DECLARE
  body text := pg_get_functiondef('public.sampling_progress_write(jsonb,boolean)'::regprocedure);
  anchor constant text := $anchor$ SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;$anchor$;
  guard constant text := $guard$
 -- Exact historical receipt retries already returned above. No new waiver, even on drafts.
 IF p_input->'allowMissingEvidenceForTesting'='true'::jsonb THEN RAISE EXCEPTION 'INVALID_INPUT: testing waiver disabled' USING ERRCODE='22023'; END IF;
 IF p_submit AND EXISTS (
   SELECT FROM jsonb_array_elements(p_input->'mediaRefs') ref
   WHERE NOT EXISTS (
     SELECT FROM public.sampling_media_objects obj
     WHERE obj.path=ref->>'path' AND obj.request_id=rid AND obj.attempt_id=aid
       AND obj.content_type=ref->>'contentType' AND obj.size_bytes=(ref->>'sizeBytes')::bigint
       AND obj.verified_at IS NOT NULL AND nullif(btrim(obj.etag),'') IS NOT NULL
   )
 ) THEN RAISE EXCEPTION 'UNVERIFIED_MEDIA' USING ERRCODE='22023'; END IF;$guard$;
BEGIN
  IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  LOCK TABLE public.sampling_attempts IN ACCESS EXCLUSIVE MODE;

  CREATE OR REPLACE FUNCTION public.sampling_previous_design_version(rid uuid, code text)
  RETURNS integer LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $lookup$
    SELECT coalesce((
      SELECT a.design_version FROM public.sampling_attempts a
      JOIN public.sampling_requests prior ON prior.id=a.request_id
      JOIN public.sampling_requests target ON target.id=rid AND target.client_id=prior.client_id
      WHERE a.design_version IS NOT NULL
        AND split_part(a.sample_code,'_AT-',1)=split_part(code,'_AT-',1)
        AND split_part(a.sample_code,'_AT-',2)::numeric < split_part(code,'_AT-',2)::numeric
      ORDER BY split_part(a.sample_code,'_AT-',2)::numeric DESC LIMIT 1
    ),1)
  $lookup$;
  CREATE OR REPLACE FUNCTION public.sampling_default_design_version()
  RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $trigger$
  BEGIN
    NEW.design_version:=public.sampling_previous_design_version(NEW.request_id,NEW.sample_code);
    RETURN NEW;
  END $trigger$;
  REVOKE ALL ON FUNCTION public.sampling_previous_design_version(uuid,text),
    public.sampling_default_design_version() FROM PUBLIC,anon,authenticated,service_role;
  CREATE OR REPLACE TRIGGER sampling_default_design_version BEFORE INSERT ON public.sampling_attempts
    FOR EACH ROW WHEN (NEW.design_version IS NULL) EXECUTE FUNCTION public.sampling_default_design_version();
  UPDATE public.sampling_attempts SET design_version=public.sampling_previous_design_version(request_id,sample_code)
    WHERE design_version IS NULL;

  -- Restored local tables have broad direct grants. Keep reads and definer RPCs, not forged
  -- verification stamps, progress/stage changes or fabricated idempotency receipts.
  REVOKE INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER ON public.sampling_attempts,public.sampling_requests,
    public.sampling_action_receipts,public.sampling_media_objects FROM PUBLIC,anon,authenticated;
  IF position(guard in body)=0 THEN
    IF cardinality(string_to_array(body,anchor))<>2 OR position('waiver:=waiver AND' in body)=0 THEN
      RAISE EXCEPTION 'Unexpected sampling_progress_write definition';
    END IF;
    EXECUTE replace(body,anchor,anchor||guard);
  END IF;
END $migration$;
