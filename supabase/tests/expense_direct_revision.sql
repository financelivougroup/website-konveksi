-- DEV only: wrap migration + this test in one BEGIN / ROLLBACK via Supabase MCP.
DO $test$
DECLARE
 requester uuid; reviewer uuid; verifier uuid; receiver uuid; outsider uuid; kind text; req uuid:=gen_random_uuid();
 f jsonb:=jsonb_build_object('name','proof.png','dataUrl','data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
 payload jsonb:='{"entry_date":"2026-12-01","type_name":"QA","main_category_name":"Test","sub_category_name":"QA","item_name":"Test","vendor_name":"Demo","quantity":2,"unit_price":300,"shipping_admin":50,"discount_cashback":25,"total_payment":1}';
BEGIN
 IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'local only'; END IF;
 EXECUTE 'ALTER SEQUENCE public.expense_entries_id_seq1 RESTART WITH 1000000000';
 SELECT id INTO STRICT requester FROM public.profiles WHERE role='owner' AND username<>'admin';
 SELECT id INTO STRICT reviewer FROM public.profiles WHERE role='owner' AND id<>requester LIMIT 1;
 SELECT id INTO STRICT verifier FROM public.profiles WHERE role='finance' LIMIT 1;
 SELECT id INTO STRICT receiver FROM public.profiles WHERE role='inventory' LIMIT 1;
 SELECT id INTO STRICT outsider FROM public.profiles WHERE role='supervisor' LIMIT 1;
 IF has_function_privilege('anon','public.expense_approval_revise(uuid,integer,text,jsonb,text,text,jsonb,jsonb,boolean)','execute') THEN RAISE EXCEPTION 'grant leak'; END IF;
 INSERT INTO public.bulan_status(bulan,status) VALUES ('2099-01-01','final') ON CONFLICT (bulan) DO UPDATE SET status='final';
 FOREACH kind IN ARRAY ARRAY['Expense','Procurement'] LOOP
 req:=gen_random_uuid();
 SET LOCAL ROLE authenticated;
 PERFORM set_config('request.jwt.claim.sub',requester::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',requester,'role','authenticated')::text,true);
 PERFORM public.expense_approval_submit(req,payload,kind,'Transfer',f);
 PERFORM set_config('request.jwt.claim.sub',verifier::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',verifier,'role','authenticated')::text,true);
 IF NOT (public.control_approvals() @> jsonb_build_array(jsonb_build_object('id',req,'stage','REVIEW'))) THEN RAISE EXCEPTION 'missing queue'; END IF;
 BEGIN
  PERFORM public.expense_approval_revise(req,0,'REVIEW',payload,kind,'Transfer',NULL,NULL,true); RAISE EXCEPTION 'expected denial: FORBIDDEN';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.expense_approval_revise(req,0,'REVIEW',payload,kind,'Transfer',NULL,f,false); RAISE EXCEPTION 'expected denial: FORBIDDEN';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.expense_approval_revise(req,0,'REVIEW',payload||'{"entry_date":"2099-01-05"}'::jsonb,kind,'Transfer',NULL,NULL,false); RAISE EXCEPTION 'expected denial: Periode transaksi sudah ditutup.';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'Periode transaksi sudah ditutup.' THEN RAISE; END IF; END;
 PERFORM public.expense_approval_revise(req,0,'REVIEW',payload||'{"quantity":3}'::jsonb,kind,'Transfer',NULL,NULL,false);
 BEGIN
  PERFORM public.expense_approval_revise(req,0,'REVIEW',payload,kind,'Transfer',NULL,NULL,false); RAISE EXCEPTION 'expected denial: STALE_STAGE';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'STALE_STAGE' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.expense_approval_step_v2(1,req,'REVIEW',NULL,NULL); RAISE EXCEPTION 'expected denial: FORBIDDEN';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',receiver::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',receiver,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_revise(req,1,'REVIEW',payload,kind,'Transfer',NULL,NULL,false); RAISE EXCEPTION 'expected denial: FORBIDDEN';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',outsider,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_revise(req,1,'REVIEW',payload,kind,'Transfer',NULL,NULL,false); RAISE EXCEPTION 'expected denial: FORBIDDEN';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',reviewer::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',reviewer,'role','authenticated')::text,true);
 PERFORM public.expense_approval_step_v2(1,req,'REVIEW',NULL,NULL);
 PERFORM public.expense_approval_revise(req,2,'PAYMENT',payload,kind,'Transfer',NULL,NULL,false);
 BEGIN
  PERFORM public.expense_approval_step_v2(2,req,'PAYMENT',NULL,f); RAISE EXCEPTION 'expected denial: STALE_STAGE';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'STALE_STAGE' THEN RAISE; END IF; END;
 RESET ROLE;
 IF NOT EXISTS(SELECT FROM public.control_events WHERE entity='expense_approvals' AND ref=req::text
   AND actor_id=verifier AND prev->>'total_payment'='625' AND post->>'total_payment'='925')
 THEN RAISE EXCEPTION 'missing control audit'; END IF;
 IF NOT EXISTS(SELECT FROM public.expense_approvals a WHERE id=req AND creator=requester AND stage='REVIEW'
   AND a.history->0->>'actor'=verifier::text AND a.history->0->'before'->>'quantity'='2'
   AND a.history->0->'after'->>'total_payment'='925' AND a.history->2->>'actor'=reviewer::text
   AND a.payload->>'total_payment'='625' AND payment IS NULL AND invoice=f AND expense_id IS NULL)
 THEN RAISE EXCEPTION 'wrong revision/audit'; END IF;
 SET LOCAL ROLE authenticated;
 PERFORM public.expense_approval_return(req,3,'check');
 PERFORM set_config('request.jwt.claim.sub',verifier::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',verifier,'role','authenticated')::text,true);
 PERFORM public.expense_approval_revise(req,4,'REVISION',payload,kind,'Transfer',NULL,NULL,false);
 PERFORM set_config('request.jwt.claim.sub',reviewer::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',reviewer,'role','authenticated')::text,true);
 IF kind='Expense' THEN
  PERFORM public.expense_approval_step_v2(5,req,'REVIEW','reject',NULL);
 BEGIN
  PERFORM public.expense_approval_revise(req,6,'REJECTED',payload,kind,'Transfer',NULL,NULL,false); RAISE EXCEPTION 'expected denial: FORBIDDEN';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 ELSE
  PERFORM public.expense_approval_step_v2(5,req,'REVIEW',NULL,NULL);
 BEGIN
  PERFORM public.expense_approval_step_v2(6,req,'PAYMENT',NULL,NULL); RAISE EXCEPTION 'expected denial: PAYMENT_REQUIRED';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'PAYMENT_REQUIRED' THEN RAISE; END IF; END;
  PERFORM public.expense_approval_step_v2(6,req,'PAYMENT',NULL,f);
 BEGIN
  PERFORM public.expense_approval_revise(req,7,'RECEIVE',payload,kind,'Transfer',NULL,NULL,false); RAISE EXCEPTION 'expected denial: FORBIDDEN';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
  PERFORM public.expense_approval_step_v2(7,req,'RECEIVE',NULL,f,current_date);
 BEGIN
  PERFORM public.expense_approval_revise(req,8,'POSTED',payload,kind,'Transfer',NULL,NULL,false); RAISE EXCEPTION 'expected denial: FORBIDDEN';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
  RESET ROLE;
  IF (SELECT count(*) FROM public.expense_entries WHERE approval_id=req AND total_payment=625)<>1 THEN RAISE EXCEPTION 'posting'; END IF;
 END IF;
 RESET ROLE;
 END LOOP;
END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT 'PASS' AS result;
