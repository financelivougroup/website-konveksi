BEGIN;
CREATE SCHEMA excel_testing;
REVOKE ALL ON SCHEMA excel_testing FROM PUBLIC,anon,authenticated;
CREATE TABLE excel_testing.batches (
 source_sha256 text PRIMARY KEY CHECK(source_sha256 ~ '^[0-9a-f]{64}$'),
 state text NOT NULL DEFAULT 'STAGING' CHECK(state IN ('STAGING','RESET')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE excel_testing.source_rows (
 source_sha256 text NOT NULL REFERENCES excel_testing.batches(source_sha256),
 exact_sheet_name text NOT NULL CHECK(btrim(exact_sheet_name)<>''),
 source_row integer NOT NULL CHECK(source_row>1),
 payload jsonb NOT NULL,
 PRIMARY KEY(source_sha256,exact_sheet_name,source_row)
);
ALTER TABLE excel_testing.batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE excel_testing.source_rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA excel_testing FROM PUBLIC,anon,authenticated;
CREATE FUNCTION excel_testing.stage_rows(p_hash text,p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE item jsonb; existing jsonb; added integer:=0; replayed integer:=0; batch_state text;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_STAGING_INPUT'; END IF;
 IF jsonb_array_length(p_rows)<1 OR jsonb_array_length(p_rows)>100 THEN RAISE EXCEPTION 'INVALID_STAGING_SIZE'; END IF;
 INSERT INTO excel_testing.batches(source_sha256) VALUES(p_hash) ON CONFLICT DO NOTHING;
 SELECT state INTO batch_state FROM excel_testing.batches WHERE source_sha256=p_hash FOR UPDATE;
 IF batch_state<>'STAGING' THEN RAISE EXCEPTION 'BATCH_RESET'; END IF;
 FOR item IN SELECT e.value FROM jsonb_array_elements(p_rows) AS e(value) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR item->>'source_sha256' IS DISTINCT FROM p_hash OR jsonb_typeof(item->'exact_sheet_name') IS DISTINCT FROM 'string' OR COALESCE(btrim(item->>'exact_sheet_name'),'')='' OR jsonb_typeof(item->'source_row') IS DISTINCT FROM 'number' OR (item->>'source_row') !~ '^[0-9]+$' OR (item->>'source_row')::integer<=1 OR item->>'record_kind' IS DISTINCT FROM 'body' OR item->'runnable_transaction' IS DISTINCT FROM 'false'::jsonb OR item->'live_import_ready' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(item->'cells') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_SOURCE_ROW'; END IF;
  SELECT payload INTO existing FROM excel_testing.source_rows WHERE source_sha256=p_hash AND exact_sheet_name=item->>'exact_sheet_name' AND source_row=(item->>'source_row')::integer;
  IF FOUND THEN
   IF existing IS DISTINCT FROM item THEN RAISE EXCEPTION 'SOURCE_ROW_CHANGED'; END IF;
   replayed:=replayed+1;
  ELSE
   INSERT INTO excel_testing.source_rows VALUES(p_hash,item->>'exact_sheet_name',(item->>'source_row')::integer,item);
   added:=added+1;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('added',added,'replayed',replayed,'total',(SELECT count(*) FROM excel_testing.source_rows WHERE source_sha256=p_hash));
END $$;
REVOKE ALL ON FUNCTION excel_testing.stage_rows(text,jsonb) FROM PUBLIC,anon,authenticated;
COMMIT;
