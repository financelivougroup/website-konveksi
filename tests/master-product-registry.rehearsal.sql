-- Transactional rehearsal for 2026-12-10-client-product-registry-final.sql.
-- Run against the applied schema inside a transaction; every row is rolled back.
-- Preconditions: empty master_products / client_product_counters / sampling rows.
BEGIN;

CREATE TEMP TABLE master_product_registry_evidence (checks jsonb);

DO $test$
DECLARE
  owner_id uuid;
  staff_id uuid;
  client_a bigint;
  client_b bigint;
  req_a uuid; req_b uuid;
  a1 uuid; a2 uuid; a3 uuid; bd1 uuid; bd2 uuid;
  b1 uuid; b2 uuid; b3 uuid; b4 uuid;
  row_a1 jsonb; row_b1 jsonb; row_bd1 jsonb; row_bd2 jsonb;
  upd jsonb; repl jsonb; synced jsonb; denied boolean;
  code_bd1 text; code_a1 text; code_a2 text; code_a3 text;
  counter_a integer; counter_b integer;
  before_count integer;
BEGIN
  IF EXISTS (SELECT 1 FROM public.master_products) THEN
    RAISE EXCEPTION 'REHEARSAL_REQUIRES_EMPTY_TABLE';
  END IF;
  IF to_regprocedure('public.master_product_create(jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'MANUAL_CREATE_STILL_EXISTS';
  END IF;

  SELECT id INTO owner_id FROM public.profiles WHERE role = 'owner' ORDER BY id LIMIT 1;
  SELECT id INTO staff_id FROM public.profiles WHERE role = 'staff' ORDER BY id LIMIT 1;
  IF owner_id IS NULL OR staff_id IS NULL THEN RAISE EXCEPTION 'MISSING_PROFILE_FIXTURE'; END IF;
  SELECT id INTO client_a FROM public.register_client ORDER BY id LIMIT 1;
  SELECT id INTO client_b FROM public.register_client ORDER BY id OFFSET 1 LIMIT 1;
  IF client_a IS NULL OR client_b IS NULL OR client_a = client_b THEN
    RAISE EXCEPTION 'MISSING_CLIENT_FIXTURE';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);

  ---------------------------------------------------------------------------
  -- (a) Three approvals entered in approval-date order -> P001..P003.
  ---------------------------------------------------------------------------
  req_a := gen_random_uuid();
  INSERT INTO public.sampling_requests (id, sample_code, client_id, product, created_by)
  VALUES (req_a, 'REG-A-' || req_a, client_a, 'Kemeja A', owner_id);

  a1 := gen_random_uuid();
  INSERT INTO public.sampling_attempts (id, request_id, sequence, stage, created_by, decision)
  VALUES (a1, req_a, 1, 'WAITING_CONFIRMATION', owner_id, jsonb_build_object(
    'value', 'APPROVED',
    'audit', jsonb_build_object('clientReportedDate', '2026-01-10', 'note', 'a1',
      'evidenceRef', NULL, 'recordedBy', owner_id::text,
      'recordedAt', '2026-01-10T10:00:00+07:00')));

  a2 := gen_random_uuid();
  INSERT INTO public.sampling_attempts (id, request_id, sequence, stage, created_by, decision)
  VALUES (a2, req_a, 2, 'WAITING_CONFIRMATION', owner_id, jsonb_build_object(
    'value', 'APPROVED',
    'audit', jsonb_build_object('clientReportedDate', '2026-01-20', 'note', 'a2',
      'evidenceRef', NULL, 'recordedBy', owner_id::text,
      'recordedAt', '2026-01-20T10:00:00+07:00')));

  a3 := gen_random_uuid();
  INSERT INTO public.sampling_attempts (id, request_id, sequence, stage, created_by, decision)
  VALUES (a3, req_a, 3, 'WAITING_CONFIRMATION', owner_id, jsonb_build_object(
    'value', 'APPROVED',
    'audit', jsonb_build_object('clientReportedDate', '2026-01-30', 'note', 'a3',
      'evidenceRef', NULL, 'recordedBy', owner_id::text,
      'recordedAt', '2026-01-30T10:00:00+07:00')));

  IF (SELECT string_agg(kode_produk, ',' ORDER BY kode_produk)
        FROM public.master_products WHERE client_id = client_a) <> 'P001,P002,P003' THEN
    RAISE EXCEPTION 'AUTO_SEQUENCE_WRONG';
  END IF;
  IF (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a1) <> 'P001'
     OR (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a2) <> 'P002'
     OR (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a3) <> 'P003' THEN
    RAISE EXCEPTION 'AUTO_LINK_WRONG';
  END IF;
  row_a1 := (SELECT public.master_product_project(m) FROM public.master_products m
             WHERE sampling_attempt_id = a1);
  IF row_a1->>'product' IS DISTINCT FROM 'Kemeja A'
     OR row_a1->>'brand' IS DISTINCT FROM (SELECT nama_client FROM public.register_client WHERE id = client_a)
     OR row_a1->>'tanggal_approve' IS DISTINCT FROM '2026-01-10' THEN
    RAISE EXCEPTION 'AUTO_FIELDS_WRONG: %', row_a1;
  END IF;

  ---------------------------------------------------------------------------
  -- (b) A second client starts its own sequence at P001.
  ---------------------------------------------------------------------------
  req_b := gen_random_uuid();
  INSERT INTO public.sampling_requests (id, sample_code, client_id, product, created_by)
  VALUES (req_b, 'REG-B-' || req_b, client_b, 'Kemeja B', owner_id);

  b1 := gen_random_uuid();
  INSERT INTO public.sampling_attempts (id, request_id, sequence, stage, created_by, decision)
  VALUES (b1, req_b, 1, 'WAITING_CONFIRMATION', owner_id, jsonb_build_object(
    'value', 'APPROVED',
    'audit', jsonb_build_object('clientReportedDate', '2026-02-05', 'note', 'b1',
      'evidenceRef', NULL, 'recordedBy', owner_id::text,
      'recordedAt', '2026-02-05T10:00:00+07:00')));

  b2 := gen_random_uuid();
  INSERT INTO public.sampling_attempts (id, request_id, sequence, stage, created_by, decision)
  VALUES (b2, req_b, 2, 'WAITING_CONFIRMATION', owner_id, jsonb_build_object(
    'value', 'APPROVED',
    'audit', jsonb_build_object('clientReportedDate', '2026-02-06', 'note', 'b2',
      'evidenceRef', NULL, 'recordedBy', owner_id::text,
      'recordedAt', '2026-02-06T10:00:00+07:00')));

  IF (SELECT string_agg(kode_produk, ',' ORDER BY kode_produk)
        FROM public.master_products WHERE client_id = client_b) <> 'P001,P002' THEN
    RAISE EXCEPTION 'CLIENT_B_SEQUENCE_WRONG';
  END IF;
  IF (SELECT count(*) FROM public.master_products
      WHERE client_id = client_b AND kode_produk = 'P001') <> 1 THEN
    RAISE EXCEPTION 'CLIENT_B_P001_MISSING';
  END IF;

  ---------------------------------------------------------------------------
  -- (c) Backdated approval, no label issued -> renumber in approval order.
  --     New attempt is the oldest, so it becomes P001 and the rest shift.
  ---------------------------------------------------------------------------
  bd1 := gen_random_uuid();
  INSERT INTO public.sampling_attempts (id, request_id, sequence, stage, created_by, decision)
  VALUES (bd1, req_a, 4, 'WAITING_CONFIRMATION', owner_id, jsonb_build_object(
    'value', 'APPROVED',
    'audit', jsonb_build_object('clientReportedDate', '2026-01-05', 'note', 'backdated-1',
      'evidenceRef', NULL, 'recordedBy', owner_id::text,
      'recordedAt', '2026-03-01T10:00:00+07:00')));

  row_bd1 := (SELECT public.master_product_project(m) FROM public.master_products m
              WHERE sampling_attempt_id = bd1);
  code_bd1 := row_bd1->>'kode_produk';
  IF code_bd1 IS DISTINCT FROM 'P001' THEN
    RAISE EXCEPTION 'BACKDATE_NOT_RENUMBERED_FIRST: %', code_bd1;
  END IF;
  IF (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a1) <> 'P002'
     OR (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a2) <> 'P003'
     OR (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a3) <> 'P004' THEN
    RAISE EXCEPTION 'BACKDATE_SHIFT_WRONG';
  END IF;
  IF row_bd1->>'kode_tertunda' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'BACKDATE_WITHOUT_LABEL_FLAGGED';
  END IF;
  SELECT last_seq INTO counter_a FROM public.client_product_counters WHERE client_id = client_a;
  IF counter_a <> 4 THEN RAISE EXCEPTION 'COUNTER_A_AFTER_RENUMBER: %', counter_a; END IF;
  -- Client B is untouched by client A's renumber.
  IF (SELECT string_agg(kode_produk, ',' ORDER BY kode_produk)
        FROM public.master_products WHERE client_id = client_b) <> 'P001,P002' THEN
    RAISE EXCEPTION 'CLIENT_B_TOUCHED_BY_CLIENT_A';
  END IF;

  code_a1 := (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a1);
  code_a2 := (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a2);
  code_a3 := (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a3);

  ---------------------------------------------------------------------------
  -- (d) A label was printed for one product. The next backdated approval must
  --     NOT renumber anything; it takes the next number and is flagged.
  ---------------------------------------------------------------------------
  PERFORM public.master_product_mark_label_issued(
    (SELECT id FROM public.master_products WHERE sampling_attempt_id = a2));

  bd2 := gen_random_uuid();
  INSERT INTO public.sampling_attempts (id, request_id, sequence, stage, created_by, decision)
  VALUES (bd2, req_a, 5, 'WAITING_CONFIRMATION', owner_id, jsonb_build_object(
    'value', 'APPROVED',
    'audit', jsonb_build_object('clientReportedDate', '2026-01-01', 'note', 'backdated-2',
      'evidenceRef', NULL, 'recordedBy', owner_id::text,
      'recordedAt', '2026-03-02T10:00:00+07:00')));

  row_bd2 := (SELECT public.master_product_project(m) FROM public.master_products m
              WHERE sampling_attempt_id = bd2);
  IF row_bd2->>'kode_produk' IS DISTINCT FROM 'P005' THEN
    RAISE EXCEPTION 'LABEL_BACKDATE_CODE_WRONG: %', row_bd2->>'kode_produk';
  END IF;
  IF (row_bd2->>'kode_tertunda')::boolean IS NOT TRUE
     OR row_bd2->>'kode_tertunda_alasan' NOT LIKE 'LABEL_QR_TERBIT%' THEN
    RAISE EXCEPTION 'LABEL_BACKDATE_FLAG_MISSING: %', row_bd2;
  END IF;
  IF (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = bd1) <> code_bd1
     OR (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a1) <> code_a1
     OR (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a2) <> code_a2
     OR (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = a3) <> code_a3 THEN
    RAISE EXCEPTION 'LABEL_RENUMBERED_EXISTING';
  END IF;
  SELECT last_seq INTO counter_a FROM public.client_product_counters WHERE client_id = client_a;
  IF counter_a <> 5 THEN RAISE EXCEPTION 'COUNTER_A_AFTER_LABEL: %', counter_a; END IF;

  -- Replaying an approval is idempotent and does not burn a code.
  repl := public.master_product_create_from_sampling(a1);
  IF repl->>'kode_produk' IS DISTINCT FROM code_a1 THEN
    RAISE EXCEPTION 'REPLAY_NOT_IDEMPOTENT: %', repl->>'kode_produk';
  END IF;
  SELECT last_seq INTO counter_a FROM public.client_product_counters WHERE client_id = client_a;
  IF counter_a <> 5 THEN RAISE EXCEPTION 'REPLAY_BURNED_CODE'; END IF;

  ---------------------------------------------------------------------------
  -- (e) Identity edits are refused; only the allowlisted fields are mutable.
  ---------------------------------------------------------------------------
  denied := false;
  BEGIN
    PERFORM public.master_product_update(jsonb_build_object(
      'id', (row_bd1->>'id')::integer, 'client_id', client_b));
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'CLIENT_IMMUTABLE' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'CLIENT_UPDATE_ACCEPTED'; END IF;

  denied := false;
  BEGIN
    PERFORM public.master_product_update(jsonb_build_object(
      'id', (row_bd1->>'id')::integer, 'kode_produk', 'P900'));
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'KODE_PRODUK_IMMUTABLE' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'KODE_UPDATE_ACCEPTED'; END IF;

  denied := false;
  BEGIN
    PERFORM public.master_product_update(jsonb_build_object(
      'id', (row_bd1->>'id')::integer, 'sampling_attempt_id', b1));
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'SAMPLING_ATTEMPT_IMMUTABLE' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'ATTEMPT_UPDATE_ACCEPTED'; END IF;

  denied := false;
  BEGIN
    PERFORM public.master_product_update(jsonb_build_object(
      'id', (row_bd1->>'id')::integer, 'tanggal_approve', '2025-12-31'));
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'APPROVAL_DATE_IMMUTABLE' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'APPROVAL_DATE_UPDATE_ACCEPTED'; END IF;

  denied := false;
  BEGIN
    PERFORM public.master_product_update(jsonb_build_object(
      'id', (row_bd1->>'id')::integer, 'product_id', 'SKU-X'));
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'PRODUCT_ID_IMMUTABLE' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'PRODUCT_ID_UPDATE_ACCEPTED'; END IF;

  denied := false;
  BEGIN
    PERFORM public.master_product_update(jsonb_build_object(
      'id', (row_bd1->>'id')::integer, 'injected', true));
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'INVALID_INPUT%' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'UNKNOWN_FIELD_ACCEPTED'; END IF;

  upd := public.master_product_update(jsonb_build_object(
    'id', (row_bd1->>'id')::integer,
    'product', 'Kemeja A Revisi', 'brand', 'Brand A Revisi', 'category', 'Atasan',
    'pic', 'PIC A', 'photo_path', 'registry/a-v2.jpg',
    'status_product', 'Aktif', 'warning_stock', '3'));
  IF upd->>'product' IS DISTINCT FROM 'Kemeja A Revisi'
     OR upd->>'brand' IS DISTINCT FROM 'Brand A Revisi'
     OR upd->>'category' IS DISTINCT FROM 'Atasan'
     OR upd->>'pic' IS DISTINCT FROM 'PIC A'
     OR upd->>'photo_path' IS DISTINCT FROM 'registry/a-v2.jpg'
     OR upd->>'warning_stock' IS DISTINCT FROM '3'
     OR upd->>'kode_produk' IS DISTINCT FROM 'P001'
     OR (upd->>'client_id')::bigint <> client_a
     OR upd->>'sampling_attempt_id' IS DISTINCT FROM bd1::text THEN
    RAISE EXCEPTION 'MUTABLE_UPDATE_WRONG: %', upd;
  END IF;

  ---------------------------------------------------------------------------
  -- (f) Rejected attempts never create a product.
  ---------------------------------------------------------------------------
  before_count := (SELECT count(*) FROM public.master_products);
  INSERT INTO public.sampling_attempts (id, request_id, sequence, stage, created_by, decision)
  VALUES (gen_random_uuid(), req_b, 3, 'PROGRESS', owner_id, jsonb_build_object(
    'value', 'REJECTED',
    'audit', jsonb_build_object('clientReportedDate', '2026-02-07', 'note', 'rejected',
      'evidenceRef', 'reject.jpg', 'recordedBy', owner_id::text,
      'recordedAt', '2026-02-07T10:00:00+07:00')));
  IF (SELECT count(*) FROM public.master_products) <> before_count THEN
    RAISE EXCEPTION 'REJECTED_ATTEMPT_REGISTERED';
  END IF;

  ---------------------------------------------------------------------------
  -- (f2) Catch-up sync: two approvals staged with triggers off, inserted
  --      later-date first, same date but earlier recordedAt second. Sync must
  --      register them by (date, recordedAt) -> b4 P003, b3 P004.
  ---------------------------------------------------------------------------
  ALTER TABLE public.sampling_attempts DISABLE TRIGGER master_product_sampling_approval_insert;
  ALTER TABLE public.sampling_attempts DISABLE TRIGGER master_product_sampling_approval_update;

  b3 := gen_random_uuid();
  INSERT INTO public.sampling_attempts (id, request_id, sequence, stage, created_by, decision)
  VALUES (b3, req_b, 4, 'WAITING_CONFIRMATION', owner_id, jsonb_build_object(
    'value', 'APPROVED',
    'audit', jsonb_build_object('clientReportedDate', '2026-02-08', 'note', 'sync-late',
      'evidenceRef', NULL, 'recordedBy', owner_id::text,
      'recordedAt', '2026-02-08T09:00:00+07:00')));

  b4 := gen_random_uuid();
  INSERT INTO public.sampling_attempts (id, request_id, sequence, stage, created_by, decision)
  VALUES (b4, req_b, 5, 'WAITING_CONFIRMATION', owner_id, jsonb_build_object(
    'value', 'APPROVED',
    'audit', jsonb_build_object('clientReportedDate', '2026-02-08', 'note', 'sync-early',
      'evidenceRef', NULL, 'recordedBy', owner_id::text,
      'recordedAt', '2026-02-08T08:00:00+07:00')));

  ALTER TABLE public.sampling_attempts ENABLE TRIGGER master_product_sampling_approval_insert;
  ALTER TABLE public.sampling_attempts ENABLE TRIGGER master_product_sampling_approval_update;

  synced := public.master_product_sync_sampling(client_b);
  IF jsonb_array_length(synced) <> 2 THEN
    RAISE EXCEPTION 'SYNC_COUNT_WRONG: %', synced;
  END IF;
  IF (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = b4) <> 'P003'
     OR (SELECT kode_produk FROM public.master_products WHERE sampling_attempt_id = b3) <> 'P004' THEN
    RAISE EXCEPTION 'SYNC_TIEBREAK_WRONG';
  END IF;
  IF (SELECT string_agg(kode_produk, ',' ORDER BY kode_produk)
        FROM public.master_products WHERE client_id = client_b) <> 'P001,P002,P003,P004' THEN
    RAISE EXCEPTION 'SYNC_SEQUENCE_WRONG';
  END IF;
  SELECT last_seq INTO counter_b FROM public.client_product_counters WHERE client_id = client_b;
  IF counter_b <> 4 THEN RAISE EXCEPTION 'COUNTER_B_AFTER_SYNC: %', counter_b; END IF;

  ---------------------------------------------------------------------------
  -- (g) Authorization: staff read-only, unknown role and anon denied.
  ---------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', staff_id, 'role', 'authenticated')::text, true);
  IF jsonb_array_length(public.master_product_list(client_a)) <> 5 THEN
    RAISE EXCEPTION 'STAFF_READ_DENIED';
  END IF;
  denied := false;
  BEGIN
    PERFORM public.master_product_update(jsonb_build_object(
      'id', (row_bd1->>'id')::integer, 'product', 'Staff'));
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM = 'FORBIDDEN' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'STAFF_UPDATE_ACCEPTED'; END IF;
  denied := false;
  BEGIN
    PERFORM public.master_product_create_from_sampling(a1);
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM = 'FORBIDDEN' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'STAFF_CREATE_ACCEPTED'; END IF;
  denied := false;
  BEGIN
    PERFORM public.master_product_sync_sampling(client_b);
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM = 'FORBIDDEN' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'STAFF_SYNC_ACCEPTED'; END IF;
  denied := false;
  BEGIN
    PERFORM public.master_product_mark_label_issued((row_bd1->>'id')::integer);
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM = 'FORBIDDEN' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'STAFF_LABEL_ACCEPTED'; END IF;

  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  denied := false;
  BEGIN
    PERFORM public.master_product_list();
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM = 'FORBIDDEN' THEN denied := true; ELSE RAISE; END IF;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'UNKNOWN_ROLE_ACCEPTED'; END IF;

  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);

  -- anon has no EXECUTE at all (ACL), not just a role-gate refusal.
  IF has_function_privilege('anon', 'public.master_product_create_from_sampling(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.master_product_list(bigint)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.master_product_update(jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.master_product_sync_sampling(bigint)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.master_product_mark_label_issued(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ANON_RPC_GRANT';
  END IF;

  SET LOCAL ROLE anon;
  denied := false;
  BEGIN
    PERFORM public.master_product_list();
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  RESET ROLE;
  IF NOT denied THEN RAISE EXCEPTION 'ANON_EXECUTED'; END IF;

  IF has_table_privilege('anon', 'public.master_products', 'SELECT')
     OR has_table_privilege('anon', 'public.master_products', 'INSERT')
     OR has_table_privilege('authenticated', 'public.master_products', 'SELECT')
     OR has_table_privilege('authenticated', 'public.master_products', 'INSERT')
     OR has_table_privilege('anon', 'public.client_product_counters', 'SELECT') THEN
    RAISE EXCEPTION 'DISPATCHED_TABLE_GRANT';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  SELECT last_seq INTO counter_b FROM public.client_product_counters WHERE client_id = client_b;
  IF counter_b <> 4 THEN RAISE EXCEPTION 'COUNTER_B_WRONG: %', counter_b; END IF;

  INSERT INTO master_product_registry_evidence VALUES (jsonb_build_object(
    'manual_create_function_removed', true,
    'auto_sequence_by_approval_date', true,
    'client_sequence_independent', true,
    'backdate_without_label_renumbers', true,
    'label_issued_blocks_renumber', true,
    'label_backdate_gets_next_code_and_flag', true,
    'replay_idempotent', true,
    'rejected_no_product', true,
    'sync_approval_order', true,
    'client_immutable', true,
    'kode_produk_immutable', true,
    'sampling_attempt_immutable', true,
    'approval_date_immutable', true,
    'product_id_immutable', true,
    'unknown_field_denied', true,
    'mutable_fields', true,
    'staff_read_only', true,
    'unknown_role_denied', true,
    'anonymous_denied', true,
    'no_direct_table_grants', true
  ));
END $test$;

SELECT checks FROM master_product_registry_evidence;

ROLLBACK;
