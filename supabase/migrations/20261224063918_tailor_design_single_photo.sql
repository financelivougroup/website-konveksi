-- Register Design: one sewing-test photo suffices for review.
DO $migration$
DECLARE
  body text := pg_get_functiondef('public.tailor_design_submit(jsonb)'::regprocedure);
  previous text := $old$coalesce(jsonb_array_length(p_input->'photos'),0) not between 2 and 6$old$;
  revised text := $new$coalesce(jsonb_array_length(p_input->'photos'),0) not between 1 and 6$new$;
BEGIN
  IF strpos(body, previous) > 0 THEN
    EXECUTE replace(body, previous, revised);
  ELSIF strpos(body, revised) = 0 THEN
    RAISE EXCEPTION 'Unexpected tailor_design_submit validation';
  END IF;
  ALTER TABLE public.tailor_design_tests
    DROP CONSTRAINT tailor_design_tests_photos_check,
    ADD CONSTRAINT tailor_design_tests_photos_check CHECK (cardinality(photos) BETWEEN 1 AND 6);
END $migration$;
