-- Keep receipt by the requester; independent approval, payment and posting.
BEGIN;
SET LOCAL lock_timeout='2s';
CREATE OR REPLACE FUNCTION public.expense_approval_step(p_id uuid, p_stage text, p_reject_reason text, p_attachment jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=public.master_product_require_role(false); who text; a public.expense_approvals; e public.expense_entries; target text; posted bigint;
BEGIN
  perform public.dashboard_access_require('expense',true);
 select role into who from public.profiles where id=actor;
 select * into a from public.expense_approvals where id=p_id and (creator=actor or who in ('owner','finance')) for update;
 if not found then raise exception 'FORBIDDEN';end if;
 if p_stage is distinct from a.stage or a.stage in ('POSTED','REJECTED') then raise exception 'STALE_STAGE'; end if;
 if actor=a.creator and p_reject_reason is null and a.stage<>'RECEIVE' then raise exception 'FORBIDDEN'; end if;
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
end $function$
;
REVOKE ALL ON FUNCTION public.expense_approval_step(uuid,text,text,jsonb) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.expense_approval_step(uuid,text,text,jsonb) TO authenticated;
COMMIT;
