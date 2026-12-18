-- Local only, after 202612170001_sampling_workcodes. Version is not attempt sequence.
-- FSD _ Sampling (new)-2.xlsx, Request Sampling: R=Inhouse, F=Version, M=workcode.
-- Same canonicalization as workcodes (AD_ -> SMPL_, LVU_21 -> LVU-21).
DO $migration$
DECLARE
  body text := pg_get_functiondef('public.sampling_project(uuid)'::regprocedure);
  anchor constant text := $key$'sampleCode',a.sample_code$key$;
  addition constant text := $key$,'designVersion',a.design_version$key$;
  fingerprint text;
BEGIN
  IF current_database() <> 'konveksi_local' THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  LOCK TABLE public.sampling_attempts IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public'
             AND table_name='sampling_attempts' AND column_name='design_version') THEN
    IF position(addition in body)=0 THEN RAISE EXCEPTION 'INCOMPLETE_DESIGN_VERSION'; END IF;
    RETURN;
  END IF;
  ALTER TABLE public.sampling_attempts ADD COLUMN design_version integer
    CONSTRAINT sampling_attempts_design_version_positive CHECK (design_version > 0);

  -- Verify the whole import by stable identity, even if a note was edited.
  -- SHA-256 of UUIDv5(URL, 'konveksi:fsd:inhouse:attempt:' + original M):canonical M:version,
  -- ordered by UUID and joined with '|'. Any missing/reassigned workcode rolls back.
  WITH workbook(version, codes) AS (VALUES
      (1, ARRAY[
        'SMPL_CSC-01_AT-11', 'SMPL_CSC-01_AT-12', 'SMPL_CSC-01_AT-14', 'SMPL_CSC-01_AT-15', 'SMPL_CSC-01_AT-16',
        'SMPL_CSC-01_AT-17', 'SMPL_CSC-01_AT-19', 'SMPL_CSC-01_AT-2', 'SMPL_CSC-01_AT-20', 'SMPL_CSC-01_AT-21',
        'SMPL_CSC-01_AT-3', 'SMPL_CSC-01_AT-6', 'SMPL_CSC-01_AT-7', 'SMPL_CSC-01_AT-8', 'SMPL_CSC-01_AT-9',
        'SMPL_CSC-02_AT-2', 'SMPL_CSC-02_AT-3', 'SMPL_CSC-02_AT-4', 'SMPL_CSC-04_AT-1', 'SMPL_CSC-04_AT-10',
        'SMPL_CSC-04_AT-11', 'SMPL_CSC-04_AT-14', 'SMPL_CSC-04_AT-24', 'SMPL_CSC-04_AT-3', 'SMPL_CSC-04_AT-5',
        'SMPL_CSC-09_AT-1', 'SMPL_CSC-09_AT-2', 'SMPL_CSC-09_AT-3', 'SMPL_CSC-10_AT-1', 'SMPL_CSC-10_AT-2',
        'SMPL_CSC-12_AT-1', 'SMPL_CSC-12_AT-2', 'SMPL_CSC-12_AT-3', 'SMPL_CSC-13_AT-1', 'SMPL_CSC-13_AT-2',
        'SMPL_CSC-13_AT-3', 'SMPL_CSC-14_AT-1', 'SMPL_CSC-14_AT-2', 'SMPL_CSC-15_AT-1', 'SMPL_CSC-15_AT-2',
        'SMPL_CSC-15_AT-3', 'SMPL_CSC-15_AT-4', 'SMPL_CSC-16_AT-1', 'SMPL_CSC-16_AT-2', 'SMPL_CSC-16_AT-3',
        'SMPL_CSC-16_AT-4', 'SMPL_CSC-16_AT-5', 'SMPL_CSC-16_AT-6', 'SMPL_CSC-17_AT-1', 'SMPL_CSC-17_AT-2',
        'SMPL_CSC-18_AT-1', 'SMPL_CSC-18_AT-2', 'SMPL_CSC-18_AT-3', 'SMPL_CSC-18_AT-4', 'SMPL_CSC-18_AT-5',
        'SMPL_CSC-19_AT-1', 'SMPL_CSC-19_AT-2', 'SMPL_CSC-19_AT-3', 'SMPL_CSC-19_AT-4', 'SMPL_CSC-19_AT-5',
        'SMPL_CSC-20_AT-1', 'SMPL_CSC-20_AT-2', 'SMPL_CSC-20_AT-3', 'SMPL_CSC-20_AT-4', 'SMPL_CSC-21_AT-1',
        'SMPL_CSC-21_AT-2', 'SMPL_CSC-21_AT-3', 'SMPL_CSC-21_AT-4', 'SMPL_CSC-21_AT-5', 'SMPL_CSC-22_AT-1',
        'SMPL_CSC-22_AT-2', 'SMPL_CSC-22_AT-3', 'SMPL_CSC-22_AT-4', 'SMPL_CSC-22_AT-5', 'SMPL_CSC-22_AT-6',
        'SMPL_CSC-23_AT-1', 'SMPL_CSC-23_AT-2', 'SMPL_CSC-23_AT-3', 'SMPL_CSC-24_AT-1', 'SMPL_CSC-25_AT-1',
        'SMPL_CSC-25_AT-2', 'SMPL_CSC-25_AT-3', 'SMPL_CSC-25_AT-4', 'SMPL_CSC-25_AT-5', 'SMPL_CSC-26_AT-1',
        'SMPL_CSC-26_AT-2', 'SMPL_CSC-27_AT-1', 'SMPL_CSC-27_AT-2', 'SMPL_LVU-01_AT-11', 'SMPL_LVU-01_AT-12',
        'SMPL_LVU-01_AT-13', 'SMPL_LVU-01_AT-14', 'SMPL_LVU-01_AT-18', 'SMPL_LVU-01_AT-4', 'SMPL_LVU-01_AT-7',
        'SMPL_LVU-06_AT-10', 'SMPL_LVU-06_AT-11', 'SMPL_LVU-06_AT-2', 'SMPL_LVU-06_AT-3', 'SMPL_LVU-06_AT-4',
        'SMPL_LVU-06_AT-5', 'SMPL_LVU-06_AT-8', 'SMPL_LVU-06_AT-9', 'SMPL_LVU-12_AT-1', 'SMPL_LVU-12_AT-2',
        'SMPL_LVU-12_AT-3', 'SMPL_LVU-12_AT-4', 'SMPL_LVU-13_AT-1', 'SMPL_LVU-13_AT-2', 'SMPL_LVU-14_AT-1',
        'SMPL_LVU-14_AT-2', 'SMPL_LVU-15_AT-1', 'SMPL_LVU-15_AT-2', 'SMPL_LVU-15_AT-3', 'SMPL_LVU-16_AT-1',
        'SMPL_LVU-17_AT-1', 'SMPL_LVU-17_AT-2', 'SMPL_LVU-17_AT-3', 'SMPL_LVU-17_AT-4', 'SMPL_LVU-17_AT-5',
        'SMPL_LVU-18_AT-1', 'SMPL_LVU-18_AT-2', 'SMPL_LVU-18_AT-3', 'SMPL_LVU-19_AT-1', 'SMPL_LVU-20_AT-1',
        'SMPL_LVU-20_AT-2', 'SMPL_LVU-20_AT-3', 'SMPL_LVU-20_AT-4', 'SMPL_LVU-20_AT-5', 'SMPL_LVU-21_AT-1',
        'SMPL_LVU-22_AT-1', 'SMPL_LVU-22_AT-2', 'SMPL_LVU-23_AT-1', 'SMPL_LVU-24_AT-1'
      ]),
      (2, ARRAY[
        'SMPL_CSC-02_AT-6', 'SMPL_CSC-04_AT-12', 'SMPL_CSC-04_AT-17', 'SMPL_CSC-04_AT-18', 'SMPL_CSC-04_AT-23',
        'SMPL_CSC-10_AT-4', 'SMPL_LVU-01_AT-21', 'SMPL_LVU-06_AT-12', 'SMPL_LVU-06_AT-13', 'SMPL_LVU-06_AT-6',
        'SMPL_LVU-13_AT-3', 'SMPL_LVU-13_AT-4', 'SMPL_LVU-14_AT-3'
      ]),
      (3, ARRAY[
        'SMPL_LVU-06_AT-14'
      ])
  ), imported AS (
    UPDATE public.sampling_attempts a SET design_version=w.version
    FROM workbook w WHERE a.sample_code=ANY(w.codes)
    RETURNING a.id, a.sample_code, a.design_version
  )
  SELECT encode(sha256(convert_to(string_agg(id::text||':'||sample_code||':'||design_version,
    '|' ORDER BY id), 'UTF8')), 'hex') INTO fingerprint FROM imported;
  IF fingerprint IS DISTINCT FROM '0a0b7a3ddf8e1c9a3edbe1495aa09560607e19cf6d85c5adfe20a3507a6e5dfe' THEN
    RAISE EXCEPTION 'DESIGN_VERSION_IMPORT_MISMATCH';
  END IF;

  -- Preserve invoker rights, ACL, and every existing field of the current projector.
  IF array_length(string_to_array(body,anchor),1) <> 2 OR position('designVersion' in body)>0 THEN
    RAISE EXCEPTION 'UNEXPECTED_SAMPLING_PROJECT';
  END IF;
  EXECUTE replace(body,anchor,anchor||addition);
  NOTIFY pgrst, 'reload schema';
END $migration$;
