-- Run through local Supabase MCP only. Sequence restart is transactional.
BEGIN;
DO $test$
DECLARE
 requester uuid; reviewer uuid; verifier uuid; receiver uuid; outsider uuid; observed jsonb; req uuid:=gen_random_uuid(); reject_id uuid:=gen_random_uuid();
 f jsonb:=jsonb_build_object('name','proof.png','dataUrl','data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
 payload jsonb:='{"entry_date":"2026-12-01","type_name":"QA","main_category_name":"Test","sub_category_name":"QA","item_name":"Test","vendor_name":"Demo","quantity":2,"unit_price":300,"shipping_admin":50,"discount_cashback":25,"total_payment":1}';
BEGIN
 IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'local only'; END IF;
 EXECUTE 'ALTER SEQUENCE public.expense_entries_id_seq1 RESTART WITH 1000000000';
 SELECT id INTO STRICT requester FROM public.profiles WHERE role='owner' ORDER BY id LIMIT 1;
 SELECT id INTO STRICT reviewer FROM public.profiles WHERE role='owner' AND id<>requester LIMIT 1;
 SELECT id INTO STRICT verifier FROM public.profiles WHERE role='finance' LIMIT 1;
 SELECT id INTO STRICT receiver FROM public.profiles WHERE role='inventory' LIMIT 1;
 SELECT id INTO STRICT outsider FROM public.profiles WHERE role='supervisor' LIMIT 1;
 IF has_function_privilege('anon','public.expense_approval_list()','execute') OR has_table_privilege('authenticated','public.expense_entries','insert') THEN RAISE EXCEPTION 'grant leak'; END IF;
 PERFORM set_config('request.jwt.claim.sub',requester::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',requester,'role','authenticated')::text,true);
 SET LOCAL ROLE authenticated;
 PERFORM public.expense_approval_submit(req,payload,'Expense','Transfer',f);
 PERFORM set_config('request.jwt.claim.sub',verifier::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',verifier,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_return(req,0,'cek'); RAISE EXCEPTION 'finance sent back';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',reviewer::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',reviewer,'role','authenticated')::text,true);
 PERFORM public.expense_approval_return(req,0,'Perbaiki qty');
 PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',outsider,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_revise(req,1,'REVISION',payload,'Expense','Cash',NULL,NULL,false); RAISE EXCEPTION 'other submitter';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',requester::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',requester,'role','authenticated')::text,true);
 IF NOT (public.expense_approval_list() @> jsonb_build_array(jsonb_build_object('id',req,'stage','REVISION','reason','Perbaiki qty','revision',1))) THEN RAISE EXCEPTION 'missing return'; END IF;
 PERFORM public.expense_approval_revise(req,1,'REVISION',payload||'{"quantity":3}'::jsonb,'Procurement','Transfer',NULL,NULL,false);
 BEGIN
  PERFORM public.expense_approval_step_v2(0,req,'REVIEW',NULL,NULL); RAISE EXCEPTION 'stale review';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'STALE_STAGE' THEN RAISE; END IF; END;
 PERFORM public.expense_approval_step_v2(2,req,'REVIEW',NULL,NULL);
 PERFORM public.expense_approval_step_v2(3,req,'PAYMENT',NULL,f);
 PERFORM set_config('request.jwt.claim.sub',receiver::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',receiver,'role','authenticated')::text,true);
 -- RECEIVE now posts immediately. Model an existing FINANCE record separately.
 RESET ROLE;
 UPDATE public.expense_approvals SET stage='FINANCE',receive_proof=f,receive_date=current_date,
   history=history||jsonb_build_array(jsonb_build_object('from','RECEIVE','to','FINANCE','actor',receiver,'at',now())) WHERE id=req;
 SET LOCAL ROLE authenticated;
 PERFORM set_config('request.jwt.claim.sub',requester::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',requester,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_revise(req,5,'FINANCE',payload,'Expense','Cash',NULL,NULL,true); RAISE EXCEPTION 'owner edit finance';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',verifier::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',verifier,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_revise(req,5,'FINANCE',payload,'Procurement','Transfer',NULL,NULL,true);
  RAISE EXCEPTION 'paid amount changed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Nominal dan metode pembayaran yang sudah diproses tidak dapat diubah.' THEN RAISE; END IF; END;
 payload:=payload||'{"quantity":3}'::jsonb;
 PERFORM public.expense_approval_revise(req,5,'FINANCE',payload,'Procurement','Transfer',NULL,NULL,false);
 IF EXISTS(SELECT FROM public.expense_entries WHERE approval_id=req) THEN RAISE EXCEPTION 'early posting'; END IF;
 PERFORM public.expense_approval_revise(req,6,'FINANCE',payload||'{"pic":"QA Finance","invoice_number":"INV-TEST"}'::jsonb,'Procurement','Transfer',f||'{"name":"invoice2.png"}'::jsonb,NULL,true);
 IF NOT (public.expense_approval_list() @> jsonb_build_array(jsonb_build_object('id',req,'stage','POSTED','revision',8,'invoiceName','invoice2.png','paymentName','proof.png'))) THEN RAISE EXCEPTION 'missing posted'; END IF;
 BEGIN
  PERFORM public.expense_approval_revise(req,6,'FINANCE',payload,'Expense','Cash',NULL,NULL,true); RAISE EXCEPTION 'duplicate post';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'STALE_STAGE' THEN RAISE; END IF; END;
 RESET ROLE;
 IF NOT EXISTS(SELECT FROM public.expense_entries e JOIN public.expense_approvals a ON a.id=e.approval_id WHERE a.id=req AND e.total_payment=925 AND e.invoice_number='INV-TEST' AND e.pic='QA Finance' AND a.creator=requester AND a.history->6->'changed' ? 'pic' AND a.history->6->'before'->>'quantity'='3' AND a.history->6->'after'->>'quantity'='3') THEN RAISE EXCEPTION 'wrong ledger or audit'; END IF;
END $test$;
SELECT 'PASS' AS result;
ROLLBACK;
