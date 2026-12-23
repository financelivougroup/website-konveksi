-- Flow 18 / Expense approval receive flow.
-- Proposal only: inspect and rehearse in a rolled-back transaction.
-- No transaction control here; the night runner wraps BEGIN ... ROLLBACK.
-- Verified against live konveksi_local schema 2026-12-23.

-- (a) Penerimaan Barang evidence on the approval itself.
ALTER TABLE public.expense_approvals
  ADD COLUMN IF NOT EXISTS receive_proof jsonb,
  ADD COLUMN IF NOT EXISTS receive_date date;

-- (b) Evidence download also serves the receive proof.
CREATE OR REPLACE FUNCTION public.expense_approval_file(p_id uuid, p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=public.master_product_require_role(false);
BEGIN
  perform public.dashboard_access_require('expense',false);
 return (select case p_kind when 'invoice' then a.invoice->>'dataUrl' when 'payment' then a.payment->>'dataUrl' when 'receive' then a.receive_proof->>'dataUrl' end from public.expense_approvals a where a.id=p_id and (a.creator=actor or exists(select from public.profiles where id=actor and (role in ('owner','finance') or (role='inventory' and a.stage='RECEIVE')))));
end $function$;

-- (c) Inventory at RECEIVE receives the FULL payload so all sections (01-03)
-- are readable. receiptOnly stays true so visibleExpenses keeps the row visible
-- and canReviseRequest stays false. receiveName/receiveDate expose saved proof.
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
   'id',a.id,'requestNo',a.request_no,'stage',a.stage,'revision',jsonb_array_length(a.history),
   'history',case when limited then '[]'::jsonb else coalesce((select jsonb_agg(h.val - 'before' - 'after' order by h.ord) from jsonb_array_elements(a.history) with ordinality h(val,ord)),'[]'::jsonb) end,
   'createdAt',a.created_at,'creatorId',a.creator,
   'createdBy',coalesce(p.display_name,p.username),'expenseId',a.expense_id,
   'invoiceName',a.invoice->>'name',
   'paymentName',a.payment->>'name',
   'receiveName',a.receive_proof->>'name',
   'receiveDate',a.receive_date::text,
   'receiptOnly',limited,'transactionType',a.transaction_type,
   'paymentType',a.payment_type,'reason',a.reason,
   'payload',a.payload
 ) ORDER BY a.created_at DESC,a.id),'[]'::jsonb)
 FROM public.expense_approvals a JOIN public.profiles p ON p.id=a.creator
 CROSS JOIN LATERAL (SELECT who='inventory' AND a.creator<>actor AS limited) mask
 WHERE who IN ('owner','finance') OR a.creator=actor OR (who='inventory' AND a.stage='RECEIVE'));
END $function$;

-- (d) RECEIVE requires receive proof + receive date; FINANCE is unchanged.
DROP FUNCTION IF EXISTS public.expense_approval_step_v2(integer, uuid, text, text, jsonb);
CREATE OR REPLACE FUNCTION public.expense_approval_step_v2(p_revision integer, p_id uuid, p_stage text, p_reject_reason text, p_attachment jsonb, p_received_date date DEFAULT NULL)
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
   when 'RECEIVE' then
    if p_attachment is null then raise exception 'RECEIVE_PROOF_REQUIRED';end if;
    if p_received_date is null then raise exception 'RECEIVE_DATE_REQUIRED';end if;
    a.receive_proof:=p_attachment;a.receive_date:=p_received_date;target:='FINANCE';
   when 'FINANCE' then
    if a.invoice is null or a.payment is null then raise exception 'MISSING_EVIDENCE';end if;
    select * into e from jsonb_populate_record(null::public.expense_entries,a.payload);
    insert into public.expense_entries(approval_id,entry_date,category_id,item_id,type_name,main_category_name,sub_category_name,item_name,category_path,note,input_by,created_at,updated_at,vendor_id,vendor_name,quantity,unit_price,shipping_admin,discount_cashback,flow_transaction,invoice_number,nama_barang,pic,staff_id,total,total_payment)
    values(a.id,e.entry_date,e.category_id,e.item_id,e.type_name,e.main_category_name,e.sub_category_name,e.item_name,coalesce(e.category_path,concat_ws(' > ',e.main_category_name,e.sub_category_name,e.item_name)),e.note,(select coalesce(display_name,username) from public.profiles where id=a.creator),now(),now(),e.vendor_id,e.vendor_name,e.quantity,e.unit_price,coalesce(e.shipping_admin,0),coalesce(e.discount_cashback,0),coalesce(e.flow_transaction,a.payment_type),e.invoice_number,e.nama_barang,e.pic,e.staff_id,e.total,e.total_payment) returning id into posted;
    target:='POSTED';
  end case;
 end if;
 update public.expense_approvals set stage=target,invoice=a.invoice,payment=a.payment,receive_proof=a.receive_proof,receive_date=a.receive_date,expense_id=posted,reason=p_reject_reason,history=history||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'actor',actor,'from',a.stage,'to',target,'reason',p_reject_reason)) where id=p_id;
 return true;
end $function$;
REVOKE ALL ON FUNCTION public.expense_approval_step_v2(integer, uuid, text, text, jsonb, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expense_approval_step_v2(integer, uuid, text, text, jsonb, date) TO authenticated;

-- (e) Owner can edit approval-imported ledger rows; everyone else still locked.
-- DELETE of an approval row always raises.
CREATE OR REPLACE FUNCTION public.guard_validated_expense()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if old.approval_id is not null or (tg_op='UPDATE' and new.approval_id is not null) then
  if tg_op='UPDATE' and exists(select from public.profiles where id=auth.uid() and role='owner') then return new; end if;
  raise exception 'VALIDATED_EXPENSE_LOCKED';
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $function$;
