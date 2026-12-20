BEGIN;
SET LOCAL lock_timeout='2s';
CREATE OR REPLACE FUNCTION public.expense_approval_list() RETURNS jsonb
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
 select * into a from public.expense_approvals where id=p_id
  and (creator=actor or who in ('owner','finance') or (who='inventory' and stage='RECEIVE')) for update;
 if not found then raise exception 'FORBIDDEN';end if;
 if p_stage is distinct from a.stage or a.stage in ('POSTED','REJECTED') then raise exception 'STALE_STAGE'; end if;
 -- Check the persisted stage, not a client role or a creator shortcut.
 if who is distinct from (case a.stage when 'REVIEW' then 'owner' when 'PAYMENT' then 'owner'
    when 'RECEIVE' then 'inventory' when 'FINANCE' then 'finance' end)
    or (actor=a.creator and a.stage in ('REVIEW','PAYMENT') and p_reject_reason is null)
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
REVOKE ALL ON FUNCTION public.expense_approval_list(),public.expense_approval_step(uuid,text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.expense_approval_list(),public.expense_approval_step(uuid,text,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
