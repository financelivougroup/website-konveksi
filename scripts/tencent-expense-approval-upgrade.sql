-- Target-specific upgrade for the pre-approval Tencent database ONLY.
-- Run as ONE atomic block via Studio MCP after backup and release authorization.
DO $upgrade$
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '172.22.0.3'::inet
 OR to_regclass('public.expense_entries') IS NULL OR to_regclass('public.expense_approvals') IS NOT NULL
 OR to_regprocedure('public.dashboard_access_require(text,boolean)') IS NULL
 OR to_regprocedure('public.register_check_file(text,integer,boolean)') IS NOT NULL
 THEN RAISE EXCEPTION 'EXPENSE_TARGET_MISMATCH'; END IF;
 PERFORM set_config('lock_timeout','2s',true);
CREATE FUNCTION public.register_check_file(p_url text, p_limit integer, p_pdf boolean)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare mime text:=split_part(p_url,',',1); b bytea;
begin
 if p_url is null or length(p_url)>p_limit*4/3+128 or p_url not like 'data:%,%' or strpos(split_part(p_url,',',2),',')>0 then raise exception 'INVALID_FILE'; end if;
 b:=decode(substr(p_url,length(mime)+2),'base64');
 if length(b)>p_limit or length(b)<12 or not (
  (mime='data:image/jpeg;base64' and substring(b from 1 for 3)=decode('ffd8ff','hex')) or
  (mime='data:image/png;base64' and substring(b from 1 for 8)=decode('89504e470d0a1a0a','hex')) or
  (mime='data:image/webp;base64' and substring(b from 1 for 4)=decode('52494646','hex') and substring(b from 9 for 4)=decode('57454250','hex')) or
  (p_pdf and mime='data:application/pdf;base64' and substring(b from 1 for 5)=decode('255044462d','hex'))
 ) then raise exception 'INVALID_FILE'; end if;
end $function$
;
REVOKE ALL ON FUNCTION public.register_check_file(text,integer,boolean) FROM public,anon,authenticated;
-- Pending requests never enter the expense ledger. All state changes use row locks.
create table public.expense_approvals (
 id uuid primary key, creator uuid not null references public.profiles(id), created_at timestamptz not null default now(),
 stage text not null default 'REVIEW' check(stage in ('REVIEW','PAYMENT','RECEIVE','FINANCE','POSTED','REJECTED')),
 payload jsonb not null, transaction_type text not null check(transaction_type in ('Expense','Procurement')), payment_type text not null,
 invoice jsonb, payment jsonb, reason text, history jsonb not null default '[]',
 expense_id bigint unique references public.expense_entries(id), check((stage='POSTED')=(expense_id is not null))
);
alter table public.expense_approvals enable row level security;
revoke all on public.expense_approvals from public,anon,authenticated;
alter table public.expense_entries add column approval_id uuid unique references public.expense_approvals(id);
-- No direct client inserts. Payroll/benefit server procedures keep their own security-definer grants.
revoke insert,truncate,trigger on public.expense_entries from public,anon,authenticated;
create function public.guard_validated_expense() returns trigger language plpgsql set search_path='' as $$
begin
 if old.approval_id is not null or (tg_op='UPDATE' and new.approval_id is not null) then raise exception 'VALIDATED_EXPENSE_LOCKED'; end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
create trigger guard_validated_expense before update or delete on public.expense_entries for each row execute function public.guard_validated_expense();
create function public.expense_check_attachment(f jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if jsonb_typeof(f) is distinct from 'object' or f - 'name' - 'dataUrl' <> '{}' or coalesce(length(trim(f->>'name')),0) not between 1 and 255 then raise exception 'INVALID_FILE'; end if;
 perform public.register_check_file(f->>'dataUrl',3145728,true);
end $$;
CREATE FUNCTION public.expense_approval_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE actor uuid:=public.master_product_require_role(false); who text;
BEGIN
 PERFORM public.dashboard_access_require('expense',false);
 SELECT role INTO STRICT who FROM public.profiles WHERE id=actor;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id',a.id,'stage',a.stage,'createdAt',a.created_at,'creatorId',a.creator,
   'createdBy',coalesce(p.display_name,p.username),'expenseId',a.expense_id,
   'invoiceName',CASE WHEN NOT limited THEN a.invoice->>'name' END,
   'paymentName',CASE WHEN NOT limited THEN a.payment->>'name' END,
   'receiptOnly',limited,'transactionType',a.transaction_type,
   'paymentType',CASE WHEN limited THEN '' ELSE a.payment_type END,'reason',a.reason,
   'payload',CASE WHEN NOT limited THEN a.payload ELSE jsonb_build_object(
     'entry_date',a.payload->>'entry_date','type_name',a.transaction_type,
     'main_category_name','','sub_category_name','','category_path','',
     'item_name',CASE WHEN sensitive THEN 'Konfirmasi penerimaan' ELSE a.payload->>'item_name' END,
     'nama_barang',CASE WHEN sensitive THEN '' ELSE coalesce(a.payload->>'nama_barang','') END,
     'vendor_name',CASE WHEN sensitive THEN '' ELSE a.payload->>'vendor_name' END,
     'quantity',CASE WHEN sensitive THEN NULL ELSE a.payload->'quantity' END,
     'category_id',NULL,'item_id',NULL,'vendor_id',NULL,'staff_id',NULL,
     'note','','pic','','unit_price',0,'shipping_admin',0,'discount_cashback',0,'flow_transaction','') END
 ) ORDER BY a.created_at DESC,a.id),'[]'::jsonb)
 FROM public.expense_approvals a JOIN public.profiles p ON p.id=a.creator
 CROSS JOIN LATERAL (SELECT who='inventory' AND a.creator<>actor AS limited,
    a.payload->>'staff_id' IS NOT NULL OR upper(trim(coalesce(a.payload->>'sub_category_name','')))='SALARY' AS sensitive) mask
 WHERE who IN ('owner','finance') OR a.creator=actor OR (who='inventory' AND a.stage='RECEIVE'));
END $function$;
CREATE FUNCTION public.expense_approval_file(p_id uuid, p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=public.master_product_require_role(false);
BEGIN
  perform public.dashboard_access_require('expense',false);
 return (select case p_kind when 'invoice' then a.invoice->>'dataUrl' when 'payment' then a.payment->>'dataUrl' end from public.expense_approvals a where a.id=p_id and (a.creator=actor or exists(select from public.profiles where id=actor and role in ('owner','finance'))));
end $function$
;
CREATE FUNCTION public.expense_approval_submit(p_id uuid, p_payload jsonb, p_transaction_type text, p_payment_type text, p_invoice jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=public.master_product_require_role(false); e public.expense_entries; amount numeric; attr text;
BEGIN
  perform public.dashboard_access_require('expense',true);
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
 insert into public.expense_approvals(id,creator,payload,transaction_type,payment_type,invoice) values(p_id,actor,p_payload,p_transaction_type,p_payment_type,p_invoice) on conflict(id) do nothing;
 if not found and not exists(select from public.expense_approvals where id=p_id and creator=actor and payload=p_payload and transaction_type=p_transaction_type and payment_type=p_payment_type and (invoice is not distinct from p_invoice or p_invoice is null)) then raise exception 'REQUEST_CONFLICT'; end if;
 return true;
end $function$
;
CREATE FUNCTION public.expense_approval_step(p_id uuid, p_stage text, p_reject_reason text, p_attachment jsonb)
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
 if p_stage is distinct from a.stage or a.stage in ('POSTED','REJECTED') then raise exception 'STALE_STAGE'; end if;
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
 update public.expense_approvals set stage=target,invoice=a.invoice,payment=a.payment,expense_id=posted,reason=p_reject_reason,history=history||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'actor',actor,'from',a.stage,'to',target)) where id=p_id;
 return true;
end $function$
;
revoke all on function public.guard_validated_expense(),public.expense_check_attachment(jsonb),public.expense_approval_list(),public.expense_approval_file(uuid,text),public.expense_approval_submit(uuid,jsonb,text,text,jsonb),public.expense_approval_step(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.expense_approval_list(),public.expense_approval_file(uuid,text),public.expense_approval_submit(uuid,jsonb,text,text,jsonb),public.expense_approval_step(uuid,text,text,jsonb) to authenticated;
notify pgrst,'reload schema';
END $upgrade$;