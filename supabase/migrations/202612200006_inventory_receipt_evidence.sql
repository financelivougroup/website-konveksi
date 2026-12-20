-- Read-only access follows the existing RECEIVE queue, never other stages.
BEGIN;
SET LOCAL lock_timeout='2s';
CREATE OR REPLACE FUNCTION public.expense_approval_file(p_id uuid, p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=public.master_product_require_role(false);
BEGIN
  perform public.dashboard_access_require('expense',false);
 return (select case p_kind when 'invoice' then a.invoice->>'dataUrl' when 'payment' then a.payment->>'dataUrl' end from public.expense_approvals a where a.id=p_id and (a.creator=actor or exists(select from public.profiles where id=actor and (role in ('owner','finance') or (role='inventory' and a.stage='RECEIVE')))));
end $function$
;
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
   'id',a.id,'stage',a.stage,'createdAt',a.created_at,'creatorId',a.creator,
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
NOTIFY pgrst,'reload schema';
COMMIT;
