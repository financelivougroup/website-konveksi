-- Rejection reason is no longer required for a client decision.
--
-- The Waiting Confirmation form no longer collects "Referensi bukti" or
-- "Catatan Penerimaan Sampel / alasan penolakan" (user decision 2026-11-17), so
-- the server guard that rejected a REJECTED decision without a note/evidence
-- reference would block every rejection. The audit shape is unchanged
-- (clientReportedDate/note/evidenceRef), historical audits are untouched, and
-- the previous-attempt review still renders whatever was saved.

DO $patch$
DECLARE
  r record;
  f text;
  hits int := 0;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'sampling_mutate'
  LOOP
    f := pg_get_functiondef(r.oid);
    -- Replace the raise with a bare NULL statement: a trailing "--" comment would
    -- swallow the rest of that line (END IF / UPDATE ...) and break the function.
    IF position('RAISE EXCEPTION ''INVALID_INPUT: rejection reason'';' IN f) > 0 THEN
      hits := hits + 1;
      f := replace(f, 'RAISE EXCEPTION ''INVALID_INPUT: rejection reason'';', 'NULL;');
      EXECUTE f;
    END IF;
  END LOOP;
  IF hits = 0 THEN
    RAISE EXCEPTION 'sampling_mutate: rejection-reason guard not found';
  END IF;
END
$patch$;

NOTIFY pgrst, 'reload schema';
