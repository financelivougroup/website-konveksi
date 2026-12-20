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
 PERFORM public.expense_approval_submit(req,payload,'Procurement','TRANSFER',f);
 PERFORM public.expense_approval_submit(req,payload,'Procurement','TRANSFER',f);
 IF NOT (public.expense_approval_list() @> jsonb_build_array(jsonb_build_object('id',req,'stage','REVIEW'))) THEN RAISE EXCEPTION 'submission missing'; END IF;
 PERFORM public.expense_approval_submit(reject_id,payload,'Expense','TRANSFER',NULL);
 PERFORM set_config('request.jwt.claim.sub',verifier::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',verifier,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_step(req,'REVIEW',NULL,NULL);
  RAISE EXCEPTION 'verifier unexpectedly accepted at REVIEW';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',reviewer::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',reviewer,'role','authenticated')::text,true);
 PERFORM public.expense_approval_step(reject_id,'REVIEW','Rejected test',NULL);
 PERFORM set_config('request.jwt.claim.sub',requester::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',requester,'role','authenticated')::text,true);
 PERFORM public.expense_approval_step(req,'REVIEW',NULL,NULL);
 PERFORM set_config('request.jwt.claim.sub',verifier::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',verifier,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_step(req,'PAYMENT',NULL,f);
  RAISE EXCEPTION 'verifier unexpectedly accepted at PAYMENT';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',reviewer::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',reviewer,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_step(req,'PAYMENT',NULL,NULL);
  RAISE EXCEPTION 'missing payment accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'PAYMENT_REQUIRED' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',requester::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',requester,'role','authenticated')::text,true);
 PERFORM public.expense_approval_step(req,'PAYMENT',NULL,f);
 PERFORM set_config('request.jwt.claim.sub',requester::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',requester,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_step(req,'RECEIVE',NULL,NULL);
  RAISE EXCEPTION 'requester unexpectedly accepted at RECEIVE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',reviewer::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',reviewer,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_step(req,'RECEIVE',NULL,NULL);
  RAISE EXCEPTION 'reviewer unexpectedly accepted at RECEIVE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',verifier::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',verifier,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_step(req,'RECEIVE',NULL,NULL);
  RAISE EXCEPTION 'verifier unexpectedly accepted at RECEIVE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',outsider,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_step(req,'RECEIVE',NULL,NULL);
  RAISE EXCEPTION 'outsider unexpectedly accepted at RECEIVE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',receiver::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',receiver,'role','authenticated')::text,true);
 IF public.expense_approval_file(reject_id,'invoice') IS NOT NULL THEN RAISE EXCEPTION 'wrong request'; END IF;
 SELECT x INTO STRICT observed FROM jsonb_array_elements(public.expense_approval_list()) x WHERE x->>'id'=req::text;
 IF observed->>'stage' IS DISTINCT FROM 'RECEIVE' OR observed->>'receiptOnly' IS DISTINCT FROM 'true'
  OR observed->>'invoiceName' IS DISTINCT FROM 'proof.png' OR observed->>'paymentName' IS DISTINCT FROM 'proof.png'
  OR observed#>>'{payload,quantity}' IS DISTINCT FROM '2' OR observed#>>'{payload,unit_price}' IS DISTINCT FROM '300'
  OR (observed#>>'{payload,total_payment}')::numeric IS DISTINCT FROM 625
  OR public.expense_approval_file(req,'payment') IS DISTINCT FROM f->>'dataUrl'
  OR public.expense_approval_file(req,'invoice') IS DISTINCT FROM f->>'dataUrl' THEN RAISE EXCEPTION 'receipt visibility'; END IF;
 PERFORM public.expense_approval_step(req,'RECEIVE',NULL,NULL);
 IF public.expense_approval_file(req,'payment') IS NOT NULL OR public.expense_approval_file(req,'invoice') IS NOT NULL THEN RAISE EXCEPTION 'stale evidence'; END IF;
 IF public.expense_approval_list() @> jsonb_build_array(jsonb_build_object('id',req)) THEN RAISE EXCEPTION 'receipt stale'; END IF;
 PERFORM set_config('request.jwt.claim.sub',reviewer::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',reviewer,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_step(req,'FINANCE',NULL,NULL);
  RAISE EXCEPTION 'reviewer unexpectedly accepted at FINANCE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',receiver::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',receiver,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_step(req,'FINANCE',NULL,NULL);
  RAISE EXCEPTION 'receiver unexpectedly accepted at FINANCE';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',verifier::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',verifier,'role','authenticated')::text,true);
 IF EXISTS(SELECT FROM public.expense_entries WHERE approval_id IN (req,reject_id)) THEN RAISE EXCEPTION 'premature posting'; END IF;
 PERFORM public.expense_approval_step(req,'FINANCE',NULL,NULL);
 IF public.expense_approval_file(req,'payment') IS DISTINCT FROM f->>'dataUrl' THEN RAISE EXCEPTION 'attachment readback'; END IF;
 BEGIN
  PERFORM public.expense_approval_step(req,'FINANCE',NULL,NULL);
  RAISE EXCEPTION 'duplicate posting';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'STALE_STAGE' THEN RAISE; END IF; END;
 RESET ROLE;
 IF NOT EXISTS(SELECT FROM public.expense_entries e JOIN public.expense_approvals a ON e.id=a.expense_id WHERE a.id=req AND e.approval_id=req AND e.total_payment=625 AND a.stage='POSTED' AND jsonb_array_length(a.history)=4) OR EXISTS(SELECT FROM public.expense_entries WHERE approval_id=reject_id) THEN RAISE EXCEPTION 'ledger mismatch'; END IF;
END $test$;
SELECT 'PASS' AS result;
ROLLBACK;