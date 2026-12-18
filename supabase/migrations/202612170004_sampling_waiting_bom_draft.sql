-- Only an undecided active Waiting attempt may draft before approval.
-- Patch just the BOM gate; preserve workcodes, decision audit, ACLs and receipts.
DO $migration$
DECLARE
  body text := pg_get_functiondef('public.sampling_mutate(text,jsonb)'::regprocedure);
  old_gate constant text := $old$IF att.stage<>'WAITING_CONFIRMATION' OR att.decision->>'value' IS DISTINCT FROM 'APPROVED' THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;$old$;
  new_gate constant text := $new$IF req.stage IS DISTINCT FROM 'WAITING_CONFIRMATION'
    OR att.stage IS DISTINCT FROM 'WAITING_CONFIRMATION'
    OR (att.decision->>'value' IS DISTINCT FROM 'APPROVED'
        AND NOT (p_action='draft' AND att.decision IS NULL)) THEN
   RAISE EXCEPTION 'INVALID_STATE';
 END IF;$new$;
BEGIN
  IF strpos(body, new_gate) > 0 AND strpos(body, old_gate) = 0 THEN RETURN; END IF;
  IF array_length(string_to_array(body, old_gate), 1) IS DISTINCT FROM 2
     OR strpos(body, new_gate) > 0 THEN
    RAISE EXCEPTION 'Unexpected sampling_mutate BOM gate';
  END IF;
  EXECUTE replace(body, old_gate, new_gate);
END $migration$;
