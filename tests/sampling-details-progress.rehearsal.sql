-- Sampling requestDetails + Waiting/Progress RPC rehearsal (local konveksi_local only).
-- Runs the whole flow as the authenticated claim used by the app, then removes every
-- test row as the DB owner and asserts the sampling tables are back to their baseline.
-- Usage: sudo docker exec -i konveksi-postgres-test psql -X -U konveksi_local_admin \
--          -d konveksi_local -v ON_ERROR_STOP=1 < tests/sampling-details-progress.rehearsal.sql
\set ON_ERROR_STOP on
\echo '=== 1. authenticated flow: create -> details -> start -> progress -> submit -> waiting ==='
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"04640263-ba8d-4463-81b8-b1e0ae28a4a0","role":"authenticated"}';
DO $rehearsal$
DECLARE
 v_actor uuid:='04640263-ba8d-4463-81b8-b1e0ae28a4a0';
 v_create uuid:='11111111-1111-4111-8111-111111111111';
 v_details_key uuid:='22222222-2222-4222-8222-222222222222';
 v_start uuid:='33333333-3333-4333-8333-333333333333';
 v_draft uuid:='44444444-4444-4444-8444-444444444444';
 v_submit uuid:='55555555-5555-4555-8555-555555555555';
 v_wait uuid:='66666666-6666-4666-8666-666666666666';
 v_nega uuid:='77777777-7777-4777-8777-777777777777';
 v_negb uuid:='88888888-8888-4888-8888-888888888888';
 v_negc uuid:='99999999-9999-4999-8999-999999999999';
 v_negd uuid:='a1a1a1a1-1111-4111-8111-111111111111';
 v_nege uuid:='b1b1b1b1-1111-4111-8111-111111111111';
 v_negf uuid:='c1c1c1c1-1111-4111-8111-111111111111';
 v_negg uuid:='d1d1d1d1-1111-4111-8111-111111111111';
 v_negh uuid:='e1e1e1e1-1111-4111-8111-111111111111';
 v_negi uuid:='f1f1f1f1-1111-4111-8111-111111111111';
 v_aid uuid:='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 v_rid uuid; v_rev integer; v_receipt jsonb; v_replay jsonb; v_req jsonb; v_attempt jsonb;
 v_details jsonb; v_details2 jsonb; v_ref jsonb; v_bad_ref jsonb; v_progress jsonb; v_submit_input jsonb; v_wait_input jsonb;
 v_ok boolean;
BEGIN
 v_details:=jsonb_build_object('size','M','requestDate','2026-12-01','materialSource','CLIENT',
  'materials',jsonb_build_array(jsonb_build_object('materialId','FAB-001','name','Cotton Combed 30s','category','Fabric','quantity',1.5,'unit','m')),
  'additionalItems','','picClient','Budi');
 v_details2:=jsonb_build_object('size','L','requestDate','2026-12-05','materialSource','CLIENT',
  'materials',jsonb_build_array(jsonb_build_object('materialId','FAB-001','name','Cotton Combed 30s','category','Fabric','quantity',2,'unit','m'),
   jsonb_build_object('materialId','ACC-002','name','Rib Collar','category','Accessory','quantity',1,'unit','piece')),
  'additionalItems','Label woven','picClient','Budi');

 -- create with full requestDetails
 v_receipt:=public.sampling_create_request(jsonb_build_object('actionKey',v_create,'clientId','1','product','Kaos Rehearsal 2026-12-13','requestDetails',v_details));
 v_rid:=(v_receipt->>'requestId')::uuid;
 IF (v_receipt->>'appliedRevision')::integer<>0 THEN RAISE EXCEPTION 'create appliedRevision=%',v_receipt->>'appliedRevision'; END IF;
 IF v_receipt->'request'->>'stage'<>'REQUEST' OR jsonb_array_length(v_receipt->'request'->'attempts')<>0 THEN RAISE EXCEPTION 'create state'; END IF;
 IF v_receipt->'request'->'requestDetails' IS DISTINCT FROM v_details THEN RAISE EXCEPTION 'create details mismatch: %',v_receipt->'request'->'requestDetails'; END IF;
 IF (v_receipt->'request'->>'id')::uuid<>v_rid OR v_receipt->>'actionKey'<>v_create::text THEN RAISE EXCEPTION 'create identity'; END IF;
 v_req:=public.sampling_get(jsonb_build_object('requestId',v_rid));
 IF v_req IS DISTINCT FROM v_receipt->'request' THEN RAISE EXCEPTION 'create receipt/readback mismatch'; END IF;
 RAISE NOTICE 'create OK sample=% revision=0 details stored',v_req->>'sampleCode';

 -- identical replay returns the identical receipt (no second request)
 v_replay:=public.sampling_create_request(jsonb_build_object('actionKey',v_create,'clientId','1','product','Kaos Rehearsal 2026-12-13','requestDetails',v_details));
 IF v_replay IS DISTINCT FROM v_receipt THEN RAISE EXCEPTION 'create replay not idempotent'; END IF;
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_create_request(jsonb_build_object('actionKey',v_create,'clientId','1','product','Kaos Rehearsal lain','requestDetails',v_details));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'ACTION_KEY_REUSED%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected ACTION_KEY_REUSED on create'; END IF;
 RAISE NOTICE 'create idempotency OK (same receipt, ACTION_KEY_REUSED on changed input)';

 -- details save: size/date/materials change, revision 0 -> 1
 v_receipt:=public.sampling_request_details_save(jsonb_build_object('actionKey',v_details_key,'requestId',v_rid,'expectedRevision',0,'requestDetails',v_details2));
 IF (v_receipt->>'appliedRevision')::integer<>1 THEN RAISE EXCEPTION 'details appliedRevision=%',v_receipt->>'appliedRevision'; END IF;
 IF v_receipt->'request'->'requestDetails' IS DISTINCT FROM v_details2 THEN RAISE EXCEPTION 'details receipt mismatch'; END IF;
 IF v_receipt->'request'->>'stage'<>'REQUEST' THEN RAISE EXCEPTION 'details stage'; END IF;
 v_req:=public.sampling_get(jsonb_build_object('requestId',v_rid));
 IF v_req->'requestDetails' IS DISTINCT FROM v_details2 OR (v_req->>'revision')::integer<>1 THEN RAISE EXCEPTION 'details not persisted'; END IF;
 RAISE NOTICE 'details save OK size=L revision=1';

 -- stale expectedRevision on details
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_request_details_save(jsonb_build_object('actionKey',v_negd,'requestId',v_rid,'expectedRevision',0,'requestDetails',v_details));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'STALE_REVISION%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected STALE_REVISION on details'; END IF;
 RAISE NOTICE 'stale details revision rejected OK';

 -- start attempt: revision 1 -> 2
 v_receipt:=public.sampling_start_attempt(jsonb_build_object('actionKey',v_start,'requestId',v_rid,'expectedRevision',1,'attemptId',v_aid));
 IF (v_receipt->>'appliedRevision')::integer<>2 OR v_receipt->'request'->>'stage'<>'PROGRESS' OR (v_receipt->'request'->>'activeAttemptId')::uuid<>v_aid THEN
  RAISE EXCEPTION 'start receipt %',v_receipt; END IF;
 RAISE NOTICE 'start attempt OK revision=2 attempt=%',v_aid;

 -- one media ref that satisfies the requestId/attemptId/<uuid>.<ext> contract
 v_ref:=jsonb_build_object('path',v_rid::text||'/'||v_aid::text||'/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg',
  'contentType','image/jpeg','mediaType','PHOTO','sizeBytes',2048);

 -- progress draft: revision 2 -> 3, attempt stays PROGRESS
 v_progress:=jsonb_build_object('actionKey',v_draft,'requestId',v_rid,'expectedRevision',2,'attemptId',v_aid,
  'completionDate','2026-12-10','note','draft progress','mediaRefs',jsonb_build_array(v_ref));
 v_receipt:=public.sampling_progress_save(v_progress);
 IF (v_receipt->>'appliedRevision')::integer<>3 THEN RAISE EXCEPTION 'draft appliedRevision=%',v_receipt->>'appliedRevision'; END IF;
 v_attempt:=v_receipt->'request'->'attempts'->0;
 IF v_receipt->'request'->>'stage'<>'PROGRESS' OR v_attempt->>'stage'<>'PROGRESS' THEN RAISE EXCEPTION 'draft stage'; END IF;
 IF v_attempt->>'workNote'<>'draft progress' OR v_attempt->>'completionDate'<>'2026-12-10'
  OR v_attempt->'mediaRefs' IS DISTINCT FROM jsonb_build_array(v_ref) OR v_attempt->>'progressRecordedBy'<>v_actor::text
  OR v_attempt->>'progressRecordedAt' IS NULL THEN RAISE EXCEPTION 'draft facts %',v_attempt; END IF;
 RAISE NOTICE 'progress draft OK revision=3 note/date/media recorded';

 -- media path outside requestId/attemptId is rejected
 v_bad_ref:=jsonb_build_object('path','00000000-0000-4000-8000-000000000000/'||v_aid::text||'/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg',
  'contentType','image/jpeg','mediaType','PHOTO','sizeBytes',2048);
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_progress_save(jsonb_build_object('actionKey',v_nege,'requestId',v_rid,'expectedRevision',3,'attemptId',v_aid,
   'completionDate','2026-12-10','note','bad path','mediaRefs',jsonb_build_array(v_bad_ref)));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'INVALID_INPUT: media path%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected INVALID_INPUT media path'; END IF;

 -- progress submit without evidence and without the testing waiver is rejected
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_progress_submit(jsonb_build_object('actionKey',v_negf,'requestId',v_rid,'expectedRevision',3,'attemptId',v_aid,
   'completionDate','2026-12-11','note','submit tanpa bukti','mediaRefs','[]'::jsonb));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'INVALID_INPUT: note and evidence required%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected INVALID_INPUT note and evidence required'; END IF;
 RAISE NOTICE 'media path + empty-evidence rejection OK';

 -- progress submit: revision 3 -> 4, request and attempt become WAITING_CONFIRMATION
 v_submit_input:=jsonb_build_object('actionKey',v_submit,'requestId',v_rid,'expectedRevision',3,'attemptId',v_aid,
  'completionDate','2026-12-11','note','kirim ke waiting','mediaRefs',jsonb_build_array(v_ref));
 v_receipt:=public.sampling_progress_submit(v_submit_input);
 IF (v_receipt->>'appliedRevision')::integer<>4 OR v_receipt->'request'->>'stage'<>'WAITING_CONFIRMATION' THEN
  RAISE EXCEPTION 'submit receipt %',v_receipt; END IF;
 v_attempt:=v_receipt->'request'->'attempts'->0;
 IF v_attempt->>'stage'<>'WAITING_CONFIRMATION' OR v_attempt->'decision'<>'null'::jsonb THEN
  RAISE EXCEPTION 'submit attempt %',v_attempt; END IF;
 IF v_attempt->>'completionDate'<>'2026-12-11' OR v_attempt->>'workNote'<>'kirim ke waiting' THEN RAISE EXCEPTION 'submit facts %',v_attempt; END IF;
 RAISE NOTICE 'progress submit OK revision=4 stage=WAITING_CONFIRMATION';

 -- waiting details: revision 4 -> 5
 v_wait_input:=jsonb_build_object('actionKey',v_wait,'requestId',v_rid,'expectedRevision',4,'attemptId',v_aid,
  'proofPola','Pola A','polaMaster','Master A');
 v_receipt:=public.sampling_waiting_details_save(v_wait_input);
 IF (v_receipt->>'appliedRevision')::integer<>5 THEN RAISE EXCEPTION 'waiting appliedRevision=%',v_receipt->>'appliedRevision'; END IF;
 v_attempt:=v_receipt->'request'->'attempts'->0;
 IF v_attempt->>'proofPola'<>'Pola A' OR v_attempt->>'polaMaster'<>'Master A'
  OR v_attempt->>'stage'<>'WAITING_CONFIRMATION' OR v_attempt->'decision'<>'null'::jsonb THEN
  RAISE EXCEPTION 'waiting facts %',v_attempt; END IF;
 RAISE NOTICE 'waiting details OK revision=5 proofPola/polaMaster stored';

 -- waiting details are idempotent per actionKey, stale revision rejected
 v_replay:=public.sampling_waiting_details_save(v_wait_input);
 IF v_replay IS DISTINCT FROM v_receipt THEN RAISE EXCEPTION 'waiting replay not idempotent'; END IF;
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_waiting_details_save(jsonb_build_object('actionKey',v_negc,'requestId',v_rid,'expectedRevision',4,'attemptId',v_aid,
   'proofPola','Pola B','polaMaster','Master B'));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'STALE_REVISION%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected STALE_REVISION on waiting'; END IF;
 RAISE NOTICE 'waiting idempotency + stale rejection OK';

 -- details edit after the request left REQUEST is refused
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_request_details_save(jsonb_build_object('actionKey',v_negg,'requestId',v_rid,'expectedRevision',5,'requestDetails',v_details));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'INVALID_STATE: request details%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected INVALID_STATE request details'; END IF;

 -- unknown extra key still fails the strict field check
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_progress_submit(jsonb_build_object('actionKey',v_negh,'requestId',v_rid,'expectedRevision',5,'attemptId',v_aid,
   'completionDate','2026-12-11','note','x','mediaRefs','[]'::jsonb,'extra',true));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'INVALID_INPUT: fields%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected INVALID_INPUT fields'; END IF;
 RAISE NOTICE 'state guard + strict fields OK';

 -- requestDetails validation on create: quantity 0, blank unit, impossible date, extra key
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_create_request(jsonb_build_object('actionKey',v_nega,'clientId','1','product','Rehearsal qty 0',
   'requestDetails',jsonb_build_object('size','M','requestDate','2026-12-01','materialSource','CLIENT',
    'materials',jsonb_build_array(jsonb_build_object('materialId','FAB-001','name','Cotton','category','Fabric','quantity',0,'unit','m')),'additionalItems','')));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'INVALID_INPUT: quantity%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected INVALID_INPUT quantity'; END IF;
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_create_request(jsonb_build_object('actionKey',v_negb,'clientId','1','product','Rehearsal unit kosong',
   'requestDetails',jsonb_build_object('size','M','requestDate','2026-12-01','materialSource','CLIENT',
    'materials',jsonb_build_array(jsonb_build_object('materialId','FAB-001','name','Cotton','category','Fabric','quantity',1,'unit','')),'additionalItems','')));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'INVALID_INPUT: material string%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected INVALID_INPUT material string'; END IF;
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_create_request(jsonb_build_object('actionKey',v_negc,'clientId','1','product','Rehearsal tanggal',
   'requestDetails',jsonb_build_object('size','M','requestDate','2026-02-31','materialSource','CLIENT',
    'materials',jsonb_build_array(jsonb_build_object('materialId','FAB-001','name','Cotton','category','Fabric','quantity',1,'unit','m')),'additionalItems','')));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'INVALID_INPUT: date%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected INVALID_INPUT date'; END IF;
 v_ok:=false;
 BEGIN
  PERFORM public.sampling_create_request(jsonb_build_object('actionKey',v_negi,'clientId','1','product','Rehearsal extra',
   'requestDetails',jsonb_build_object('size','M','requestDate','2026-12-01','materialSource','CLIENT',
    'materials',jsonb_build_array(jsonb_build_object('materialId','FAB-001','name','Cotton','category','Fabric','quantity',1,'unit','m')),'additionalItems','','unknown',1)));
 EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE 'INVALID_INPUT: fields%' THEN RAISE; END IF; v_ok:=true;
 END;
 IF NOT v_ok THEN RAISE EXCEPTION 'expected INVALID_INPUT fields on requestDetails'; END IF;
 RAISE NOTICE 'requestDetails validation OK (quantity>0, nonblank unit, ISO date, strict keys)';

 RAISE NOTICE 'ALL FLOW ASSERTIONS PASSED request=% sample=%',v_rid,public.sampling_get(jsonb_build_object('requestId',v_rid))->>'sampleCode';
END $rehearsal$;
COMMIT;

\echo '=== 2. committed state (DB owner): one request, six receipts and no failed-attempt leftovers ==='
SELECT r.sample_code, r.stage, r.revision, r.request_details->>'size' AS size
FROM public.sampling_requests r WHERE r.product='Kaos Rehearsal 2026-12-13';
SELECT count(*) AS receipts FROM public.sampling_action_receipts WHERE request_id=(SELECT id FROM public.sampling_requests WHERE product='Kaos Rehearsal 2026-12-13');
SELECT count(*) AS attempts FROM public.sampling_attempts WHERE request_id=(SELECT id FROM public.sampling_requests WHERE product='Kaos Rehearsal 2026-12-13');
SELECT count(*) AS rejected_keys FROM public.sampling_action_receipts
WHERE action_key IN ('77777777-7777-4777-8777-777777777777','88888888-8888-4888-8888-888888888888','99999999-9999-4999-8999-999999999999',
 'a1a1a1a1-1111-4111-8111-111111111111','b1b1b1b1-1111-4111-8111-111111111111','c1c1c1c1-1111-4111-8111-111111111111',
 'd1d1d1d1-1111-4111-8111-111111111111','e1e1e1e1-1111-4111-8111-111111111111','f1f1f1f1-1111-4111-8111-111111111111');

\echo '=== 3. cleanup: remove test rows, then assert sampling tables are empty again ==='
BEGIN;
DELETE FROM public.sampling_bom_revisions WHERE request_id IN (SELECT id FROM public.sampling_requests WHERE product='Kaos Rehearsal 2026-12-13');
DELETE FROM public.sampling_attempts WHERE request_id IN (SELECT id FROM public.sampling_requests WHERE product='Kaos Rehearsal 2026-12-13');
DELETE FROM public.sampling_action_receipts WHERE request_id IN (SELECT id FROM public.sampling_requests WHERE product='Kaos Rehearsal 2026-12-13');
DELETE FROM public.sampling_requests WHERE product='Kaos Rehearsal 2026-12-13';
COMMIT;
SELECT
 (SELECT count(*) FROM public.sampling_requests) AS requests,
 (SELECT count(*) FROM public.sampling_attempts) AS attempts,
 (SELECT count(*) FROM public.sampling_bom_revisions) AS bom_revisions,
 (SELECT count(*) FROM public.sampling_action_receipts) AS action_receipts,
 (SELECT count(*) FROM public.sampling_deletion_receipts) AS deletion_receipts;
