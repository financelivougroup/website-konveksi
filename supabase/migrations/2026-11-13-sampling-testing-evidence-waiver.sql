-- Scoped, explicit per-submit testing waiver. No fabricated or verified media.
ALTER TABLE public.sampling_attempts ADD COLUMN evidence_waived_for_testing boolean NOT NULL DEFAULT false,
 ADD COLUMN evidence_waived_by uuid REFERENCES public.profiles(id), ADD COLUMN evidence_waived_at timestamptz,
 ADD CONSTRAINT sampling_testing_waiver_audit CHECK ((evidence_waived_for_testing AND evidence_waived_by IS NOT NULL AND evidence_waived_at IS NOT NULL) OR (NOT evidence_waived_for_testing AND evidence_waived_by IS NULL AND evidence_waived_at IS NULL));
DO $$ DECLARE f text; old text; BEGIN
 SELECT pg_get_functiondef('public.sampling_progress_write(jsonb,boolean)'::regprocedure) INTO f;
 old:='p_input - ''completionDate''';
 IF position(old IN f)=0 THEN RAISE EXCEPTION 'progress keys changed'; END IF;
 f:=replace(f,old,'p_input - ''completionDate'' - ''allowMissingEvidenceForTesting''');
 old:='IF jsonb_array_length(p_input->''mediaRefs'')>100 OR (p_submit AND (btrim(p_input->>''note'')='''' OR jsonb_array_length(p_input->''mediaRefs'')=0))';
 IF position(old IN f)=0 THEN RAISE EXCEPTION 'progress evidence guard changed'; END IF;
 f:=replace(f,old,$patch$IF p_input ? 'allowMissingEvidenceForTesting' AND (NOT p_submit OR jsonb_typeof(p_input->'allowMissingEvidenceForTesting') IS DISTINCT FROM 'boolean') THEN RAISE EXCEPTION 'INVALID_INPUT: testing opt-in'; END IF;
 IF p_submit AND public.sampling_completion_date(p_input->'completionDate') IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT: completion date required'; END IF;
 IF jsonb_array_length(p_input->'mediaRefs')>100 OR (p_submit AND (btrim(p_input->>'note')='' OR (jsonb_array_length(p_input->'mediaRefs')=0 AND COALESCE(p_input->>'allowMissingEvidenceForTesting','false')<>'true')))$patch$);
 old:='UPDATE public.sampling_attempts SET completion_date=';
 IF position(old IN f)=0 THEN RAISE EXCEPTION 'progress update changed'; END IF;
 f:=replace(f,old,$patch$UPDATE public.sampling_attempts SET evidence_waived_for_testing=(p_submit AND jsonb_array_length(p_input->'mediaRefs')=0 AND COALESCE(p_input->>'allowMissingEvidenceForTesting','false')='true'), evidence_waived_by=CASE WHEN p_submit AND jsonb_array_length(p_input->'mediaRefs')=0 AND p_input->>'allowMissingEvidenceForTesting'='true' THEN actor END, evidence_waived_at=CASE WHEN p_submit AND jsonb_array_length(p_input->'mediaRefs')=0 AND p_input->>'allowMissingEvidenceForTesting'='true' THEN clock_timestamp() END, completion_date=$patch$);
 EXECUTE f;
 SELECT pg_get_functiondef('public.sampling_project(uuid)'::regprocedure) INTO f;
 old:='''workNote'',a.work_note';
 IF position(old IN f)=0 THEN RAISE EXCEPTION 'projection changed'; END IF;
 EXECUTE replace(f,old,'''evidenceWaivedForTesting'',a.evidence_waived_for_testing,''evidenceWaivedBy'',a.evidence_waived_by::text,''evidenceWaivedAt'',a.evidence_waived_at,''workNote'',a.work_note');
END $$;
REVOKE ALL ON FUNCTION public.sampling_progress_write(jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
