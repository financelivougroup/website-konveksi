-- ROLLBACK ONLY: run as a single MCP call. Expected exception ROLLBACK_TEST_OK.
DO $rollout$ BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '172.22.0.3'::inet OR to_regclass('public.dashboard_access_roles') IS NULL OR to_regclass('public.production_orders') IS NULL THEN RAISE EXCEPTION 'target mismatch'; END IF;
 PERFORM set_config('lock_timeout','2s',true);


ALTER TABLE public.expense_approvals DROP CONSTRAINT expense_approvals_stage_check,
 ADD CONSTRAINT expense_approvals_stage_check CHECK(stage IN ('REVISION','REVIEW','PAYMENT','RECEIVE','FINANCE','REJECTED','POSTED'));
CREATE OR REPLACE FUNCTION public.expense_approval_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor uuid:=public.master_product_require_role(false); who text;
BEGIN
 PERFORM public.dashboard_access_require('expense',false);
 SELECT role INTO STRICT who FROM public.profiles WHERE id=actor;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id',a.id,'stage',a.stage,'revision',jsonb_array_length(a.history),
   'history',case when limited then '[]'::jsonb else coalesce((select jsonb_agg(h.val - 'before' - 'after' order by h.ord) from jsonb_array_elements(a.history) with ordinality h(val,ord)),'[]'::jsonb) end,
   'createdAt',a.created_at,'creatorId',a.creator,
   'createdBy',coalesce(p.display_name,p.username),'expenseId',a.expense_id,
   'invoiceName',a.invoice->>'name',
   'paymentName',a.payment->>'name',
   'receiptOnly',limited,'transactionType',a.transaction_type,
   'paymentType',a.payment_type,'reason',a.reason,
   'payload',CASE WHEN NOT limited THEN a.payload ELSE jsonb_build_object(
     'entry_date',a.payload->>'entry_date','type_name',a.transaction_type,
     'main_category_name','','sub_category_name','','category_path','',
     'item_name',CASE WHEN sensitive THEN 'Konfirmasi penerimaan' ELSE a.payload->>'item_name' END,
     'nama_barang',CASE WHEN sensitive THEN '' ELSE coalesce(a.payload->>'nama_barang','') END,
     'vendor_name',CASE WHEN sensitive THEN '' ELSE a.payload->>'vendor_name' END,
     'quantity',a.payload->'quantity',
     'category_id',NULL,'item_id',NULL,'vendor_id',NULL,'staff_id',NULL,
     'note','','pic','','unit_price',a.payload->'unit_price',
     'shipping_admin',coalesce(a.payload->>'shipping_admin','0')::numeric,
     'discount_cashback',coalesce(a.payload->>'discount_cashback','0')::numeric,
     'total',a.payload->'total','total_payment',a.payload->'total_payment',
     'flow_transaction',coalesce(a.payload->>'flow_transaction',a.payment_type)) END
 ) ORDER BY a.created_at DESC,a.id),'[]'::jsonb)
 FROM public.expense_approvals a JOIN public.profiles p ON p.id=a.creator
 CROSS JOIN LATERAL (SELECT who='inventory' AND a.creator<>actor AS limited,
    a.payload->>'staff_id' IS NOT NULL OR upper(trim(coalesce(a.payload->>'sub_category_name','')))='SALARY' AS sensitive) mask
 WHERE who IN ('owner','finance') OR a.creator=actor OR (who='inventory' AND a.stage='RECEIVE'));
END $function$
;
CREATE OR REPLACE FUNCTION public.expense_approval_step_v2(p_revision integer, p_id uuid, p_stage text, p_reject_reason text, p_attachment jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=public.master_product_require_role(false); who text; a public.expense_approvals; e public.expense_entries; target text; posted bigint;
BEGIN
  perform public.dashboard_access_require('expense',true);
 select role into who from public.profiles where id=actor;
 select * into a from public.expense_approvals where id=p_id
  and (creator=actor or who in ('owner','finance') or (who='inventory' and stage='RECEIVE')) for update;
 if not found then raise exception 'FORBIDDEN';end if;
 if p_revision is distinct from jsonb_array_length(a.history) or p_stage is distinct from a.stage or a.stage in ('POSTED','REJECTED') then raise exception 'STALE_STAGE'; end if;
 -- Check the persisted stage, not a client role or a creator shortcut.
 if who is distinct from (case a.stage when 'REVIEW' then 'owner' when 'PAYMENT' then 'owner'
    when 'RECEIVE' then 'inventory' when 'FINANCE' then 'finance' end)
 then raise exception 'FORBIDDEN'; end if;
 if p_reject_reason is not null then
  if length(trim(p_reject_reason)) not between 1 and 2000 then raise exception 'INVALID_INPUT'; end if;
  target:='REJECTED';
 else
  if p_attachment is not null then perform public.expense_check_attachment(p_attachment);end if;
  case a.stage
   when 'REVIEW' then
    if a.invoice is null then a.invoice:=p_attachment; end if;
    if a.invoice is null then raise exception 'INVOICE_REQUIRED';end if;target:='PAYMENT';
   when 'PAYMENT' then
    if p_attachment is null then raise exception 'PAYMENT_REQUIRED';end if;a.payment:=p_attachment;target:='RECEIVE';
   when 'RECEIVE' then target:='FINANCE';
   when 'FINANCE' then
    if a.invoice is null or a.payment is null then raise exception 'MISSING_EVIDENCE';end if;
    select * into e from jsonb_populate_record(null::public.expense_entries,a.payload);
    insert into public.expense_entries(approval_id,entry_date,category_id,item_id,type_name,main_category_name,sub_category_name,item_name,category_path,note,input_by,created_at,updated_at,vendor_id,vendor_name,quantity,unit_price,shipping_admin,discount_cashback,flow_transaction,invoice_number,nama_barang,pic,staff_id,total,total_payment)
    values(a.id,e.entry_date,e.category_id,e.item_id,e.type_name,e.main_category_name,e.sub_category_name,e.item_name,coalesce(e.category_path,concat_ws(' > ',e.main_category_name,e.sub_category_name,e.item_name)),e.note,(select coalesce(display_name,username) from public.profiles where id=a.creator),now(),now(),e.vendor_id,e.vendor_name,e.quantity,e.unit_price,coalesce(e.shipping_admin,0),coalesce(e.discount_cashback,0),coalesce(e.flow_transaction,a.payment_type),e.invoice_number,e.nama_barang,e.pic,e.staff_id,e.total,e.total_payment) returning id into posted;
    target:='POSTED';
  end case;
 end if;
 update public.expense_approvals set stage=target,invoice=a.invoice,payment=a.payment,expense_id=posted,reason=p_reject_reason,history=history||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'actor',actor,'from',a.stage,'to',target,'reason',p_reject_reason)) where id=p_id;
 return true;
end $function$
;

-- Unversioned clients are valid only before the first send-back or finance edit.
CREATE OR REPLACE FUNCTION public.expense_approval_step(p_id uuid,p_stage text,p_reject_reason text,p_attachment jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.expense_approvals; actor uuid:=public.master_product_require_role(false);
BEGIN
 PERFORM public.dashboard_access_require('expense',true);
 SELECT * INTO a FROM public.expense_approvals WHERE id=p_id AND (creator=actor OR EXISTS(
 SELECT FROM public.profiles WHERE id=actor AND (role IN ('owner','finance') OR (role='inventory' AND stage='RECEIVE'))));
 IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(a.history) h WHERE h->>'to'='REVISION' OR h ? 'changed') THEN RAISE EXCEPTION 'STALE_STAGE'; END IF;
 RETURN public.expense_approval_step_v2(jsonb_array_length(a.history),p_id,p_stage,p_reject_reason,p_attachment);
END $$;
CREATE FUNCTION public.expense_approval_return(p_id uuid,p_revision integer,p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=public.master_product_require_role(false);
BEGIN
 PERFORM public.dashboard_access_require('expense',true);
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=actor AND role='owner') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF coalesce(length(btrim(p_reason)),0) NOT BETWEEN 1 AND 2000 OR p_reason !~ '[^[:space:]]' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 UPDATE public.expense_approvals SET stage='REVISION',reason=btrim(p_reason),history=history||jsonb_build_array(
  jsonb_build_object('from','REVIEW','to','REVISION','at',clock_timestamp(),'actor',actor,'reason',btrim(p_reason)))
 WHERE id=p_id AND stage='REVIEW' AND jsonb_array_length(history)=p_revision;
 IF NOT FOUND THEN RAISE EXCEPTION 'STALE_STAGE'; END IF;
 RETURN true;
END $$;
CREATE FUNCTION public.expense_approval_revise(p_id uuid,p_revision integer,p_stage text,p_payload jsonb,p_transaction_type text,p_payment_type text,p_invoice jsonb,p_payment jsonb,p_post boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=public.master_product_require_role(false); a public.expense_approvals; e public.expense_entries; amount numeric; attr text; target text; changed text[]; prior jsonb; revised jsonb;
BEGIN
 PERFORM public.dashboard_access_require('expense',true);
 SELECT * INTO a FROM public.expense_approvals WHERE id=p_id AND
   (creator=actor OR EXISTS(SELECT FROM public.profiles WHERE id=actor AND role='finance')) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF a.stage IS DISTINCT FROM p_stage OR jsonb_array_length(a.history) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'STALE_STAGE'; END IF;
 IF a.stage='REVISION' AND actor=a.creator AND p_payment IS NULL AND p_post IS FALSE THEN target:='REVIEW';
 ELSIF a.stage='FINANCE' AND EXISTS(SELECT FROM public.profiles WHERE id=actor AND role='finance') THEN target:='FINANCE';
 ELSE RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_post IS NULL OR p_transaction_type IS NULL OR p_transaction_type NOT IN ('Expense','Procurement') THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF p_payment IS NOT NULL THEN PERFORM public.expense_check_attachment(p_payment); END IF;
 if p_id is null or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>32768 or coalesce(length(trim(p_payment_type)),0) not between 1 and 80 then raise exception 'INVALID_INPUT'; end if;
 foreach attr in array array['entry_date','type_name','main_category_name','sub_category_name','item_name','vendor_name'] loop
 if jsonb_typeof(p_payload->attr) is distinct from 'string' or coalesce(length(trim(p_payload->>attr)),0) not between 1 and 500 then raise exception 'INVALID_INPUT: %',attr;end if;
 end loop;
 if p_invoice is not null then perform public.expense_check_attachment(p_invoice); end if;
 select * into e from jsonb_populate_record(null::public.expense_entries,p_payload);
 if e.staff_id is not null and (not exists(select from public.profiles where id=actor and role in ('owner','finance')) or not exists(select from public.register_penjahit where id=e.staff_id)) then raise exception 'FORBIDDEN'; end if;
 amount:=e.quantity*e.unit_price+coalesce(e.shipping_admin,0)-coalesce(e.discount_cashback,0);
 if amount is null or not(amount>0 and amount<=9007199254740991) or e.quantity<=0 or e.unit_price<=0 or e.shipping_admin<0 or e.discount_cashback<0 or not isfinite(e.entry_date) then raise exception 'INVALID_INPUT';end if;
 p_payload:=(p_payload-array['input_by','approval_id','id','created_at','updated_at','benefit_payment_id','proof_url','proof_path','proof_payment_url','proof_payment_path'])||jsonb_build_object('total',e.quantity*e.unit_price,'total_payment',amount);

 prior:=a.payload||jsonb_build_object('transactionType',a.transaction_type,'paymentType',a.payment_type);
 revised:=p_payload||jsonb_build_object('transactionType',p_transaction_type,'paymentType',p_payment_type);
 SELECT coalesce(array_agg(k ORDER BY k),ARRAY[]::text[]) INTO changed FROM jsonb_object_keys(prior||revised) k WHERE prior->k IS DISTINCT FROM revised->k;
 IF p_invoice IS NOT NULL THEN changed:=array_append(changed,'invoice'); END IF;
 IF p_payment IS NOT NULL THEN changed:=array_append(changed,'payment'); END IF;
 UPDATE public.expense_approvals SET payload=p_payload,transaction_type=p_transaction_type,payment_type=p_payment_type,
  invoice=coalesce(p_invoice,a.invoice),payment=coalesce(p_payment,a.payment),stage=target,reason=NULL,
  history=a.history||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'actor',actor,'from',a.stage,'to',target,
    'changed',changed,'before',prior,'after',revised)) WHERE id=p_id;
 IF p_post THEN RETURN public.expense_approval_step_v2(p_revision+1,p_id,'FINANCE',NULL,NULL); END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.expense_approval_return(uuid,integer,text),public.expense_approval_revise(uuid,integer,text,jsonb,text,text,jsonb,jsonb,boolean),public.expense_approval_step_v2(integer,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.expense_approval_return(uuid,integer,text),public.expense_approval_revise(uuid,integer,text,jsonb,text,text,jsonb,jsonb,boolean),public.expense_approval_step_v2(integer,uuid,text,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
DECLARE
 requester uuid; reviewer uuid; verifier uuid; receiver uuid; outsider uuid; observed jsonb; req uuid:=gen_random_uuid(); reject_id uuid:=gen_random_uuid();
 f jsonb:=jsonb_build_object('name','proof.png','dataUrl','data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
 payload jsonb:='{"entry_date":"2026-12-01","type_name":"QA","main_category_name":"Test","sub_category_name":"QA","item_name":"Test","vendor_name":"Demo","quantity":2,"unit_price":300,"shipping_admin":50,"discount_cashback":25,"total_payment":1}';
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '172.22.0.3'::inet THEN RAISE EXCEPTION 'local only'; END IF;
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
 PERFORM public.expense_approval_step_v2(4,req,'RECEIVE',NULL,NULL);
 PERFORM set_config('request.jwt.claim.sub',requester::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',requester,'role','authenticated')::text,true);
 BEGIN
  PERFORM public.expense_approval_revise(req,5,'FINANCE',payload,'Expense','Cash',NULL,NULL,true); RAISE EXCEPTION 'owner edit finance';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',verifier::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',verifier,'role','authenticated')::text,true);
 PERFORM public.expense_approval_revise(req,5,'FINANCE',payload,'Expense','Cash',NULL,NULL,false);
 IF EXISTS(SELECT FROM public.expense_entries WHERE approval_id=req) THEN RAISE EXCEPTION 'early posting'; END IF;
 PERFORM public.expense_approval_revise(req,6,'FINANCE',payload||'{"quantity":4,"unit_price":100,"pic":"QA Finance","invoice_number":"INV-TEST"}'::jsonb,'Expense','Cash',f||'{"name":"invoice2.png"}'::jsonb,f||'{"name":"payment2.png"}'::jsonb,true);
 IF NOT (public.expense_approval_list() @> jsonb_build_array(jsonb_build_object('id',req,'stage','POSTED','revision',8,'invoiceName','invoice2.png','paymentName','payment2.png'))) THEN RAISE EXCEPTION 'missing posted'; END IF;
 BEGIN
  PERFORM public.expense_approval_revise(req,6,'FINANCE',payload,'Expense','Cash',NULL,NULL,true); RAISE EXCEPTION 'duplicate post';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'STALE_STAGE' THEN RAISE; END IF; END;
 RESET ROLE;
 IF NOT EXISTS(SELECT FROM public.expense_entries e JOIN public.expense_approvals a ON a.id=e.approval_id WHERE a.id=req AND e.total_payment=425 AND e.invoice_number='INV-TEST' AND e.pic='QA Finance' AND a.creator=requester AND a.history->6->'changed' ? 'quantity' AND a.history->6->'before'->>'quantity'='2' AND a.history->6->'after'->>'quantity'='4') THEN RAISE EXCEPTION 'wrong ledger or audit'; END IF;

END;

 RAISE EXCEPTION 'ROLLBACK_TEST_OK'; END $rollout$;
