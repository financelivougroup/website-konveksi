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
create function public.expense_approval_list() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.master_product_require_role(false); privileged boolean;
begin
 select role in ('owner','finance') into privileged from public.profiles where id=actor;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'stage',a.stage,'createdAt',a.created_at,'creatorId',a.creator,'createdBy',coalesce(p.display_name,p.username),'expenseId',a.expense_id,'invoiceName',a.invoice->>'name','paymentName',a.payment->>'name','payload',a.payload,'transactionType',a.transaction_type,'paymentType',a.payment_type,'reason',a.reason) order by a.created_at desc,a.id),'[]') from public.expense_approvals a join public.profiles p on p.id=a.creator where privileged or a.creator=actor);
end $$;
create function public.expense_approval_file(p_id uuid,p_kind text) returns text language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.master_product_require_role(false);
begin
 return (select case p_kind when 'invoice' then a.invoice->>'dataUrl' when 'payment' then a.payment->>'dataUrl' end from public.expense_approvals a where a.id=p_id and (a.creator=actor or exists(select from public.profiles where id=actor and role in ('owner','finance'))));
end $$;
create function public.expense_approval_submit(p_id uuid,p_payload jsonb,p_transaction_type text,p_payment_type text,p_invoice jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.master_product_require_role(false); e public.expense_entries; amount numeric; attr text;
begin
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
end $$;
create function public.expense_approval_step(p_id uuid,p_stage text,p_reject_reason text,p_attachment jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.master_product_require_role(false); who text; a public.expense_approvals; e public.expense_entries; target text; posted bigint;
begin
 select role into who from public.profiles where id=actor;
 select * into a from public.expense_approvals where id=p_id and (creator=actor or who in ('owner','finance')) for update;
 if not found then raise exception 'FORBIDDEN';end if;
 if p_stage is distinct from a.stage or a.stage in ('POSTED','REJECTED') then raise exception 'STALE_STAGE'; end if;
 if p_reject_reason is not null then
  if who not in ('owner','finance') then raise exception 'FORBIDDEN';end if;
  if length(trim(p_reject_reason)) not between 1 and 2000 then raise exception 'INVALID_INPUT'; end if;
  target:='REJECTED';
 else
  if who<>'owner' and not ((a.stage in ('PAYMENT','FINANCE') and who='finance') or (a.stage='RECEIVE' and actor=a.creator)) then raise exception 'FORBIDDEN';end if;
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
end $$;
revoke all on function public.guard_validated_expense(),public.expense_check_attachment(jsonb),public.expense_approval_list(),public.expense_approval_file(uuid,text),public.expense_approval_submit(uuid,jsonb,text,text,jsonb),public.expense_approval_step(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.expense_approval_list(),public.expense_approval_file(uuid,text),public.expense_approval_submit(uuid,jsonb,text,text,jsonb),public.expense_approval_step(uuid,text,text,jsonb) to authenticated;
notify pgrst,'reload schema';
