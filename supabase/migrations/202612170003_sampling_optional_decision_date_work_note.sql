-- Local Sampling: only a decision can carry an explicit JSON null date.
-- Leave the shared audit validator (including BOM confirmation) unchanged.
DO $migration$
DECLARE
  mutate text := pg_get_functiondef('public.sampling_mutate(text,jsonb)'::regprocedure);
  progress text := pg_get_functiondef('public.sampling_progress_write(jsonb,boolean)'::regprocedure);
  old_decision constant text := $old$aud:=public.sampling_audit(p_input->'audit',actor);
 IF p_input->>'decision'='REJECTED'$old$;
  new_decision constant text := $new$IF p_input#>'{audit,clientReportedDate}' = 'null'::jsonb THEN
  aud:=p_input->'audit';
  PERFORM public.sampling_check_keys(aud,ARRAY['clientReportedDate','note','evidenceRef']);
  IF jsonb_typeof(aud->'note') IS DISTINCT FROM 'string'
   OR jsonb_typeof(aud->'evidenceRef') NOT IN ('null','string') THEN
   RAISE EXCEPTION 'INVALID_INPUT: audit' USING ERRCODE='22023';
  END IF;
  aud:=aud||jsonb_build_object('recordedBy',actor::text,'recordedAt',clock_timestamp());
 ELSE
  aud:=public.sampling_audit(p_input->'audit',actor);
 END IF;
 IF p_input->>'decision'='REJECTED'$new$;
  old_submit constant text := $old$IF (btrim(p_input->>'note')='' OR (jsonb_array_length(p_input->'mediaRefs')=0 AND NOT waiver)) THEN
   RAISE EXCEPTION 'INVALID_INPUT: note and evidence required'$old$;
  new_submit constant text := $new$IF jsonb_array_length(p_input->'mediaRefs')=0 AND NOT waiver THEN
   RAISE EXCEPTION 'INVALID_INPUT: evidence required'$new$;
BEGIN
  IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  IF position(new_decision in mutate)=0 THEN
    IF cardinality(string_to_array(mutate,old_decision))<>2 THEN RAISE EXCEPTION 'Unexpected decision guard'; END IF;
    EXECUTE replace(mutate,old_decision,new_decision);
  END IF;
  -- Draft already accepts ''. Keep the string/length, evidence and completion checks.
  IF position(new_submit in progress)=0 THEN
    IF cardinality(string_to_array(progress,old_submit))<>2 THEN RAISE EXCEPTION 'Unexpected submit guard'; END IF;
    EXECUTE replace(progress,old_submit,new_submit);
  END IF;
END $migration$;
