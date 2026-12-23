-- Flow 18 — auto-post setelah Receive Confirmation (fitur rekonsiliasi mutasi
-- bank belum tersedia, sehingga tidak perlu menunggu Finance Validate manual).
-- Proposal only (tanpa BEGIN/COMMIT): parent applies via migration.
-- Definisi mengikuti live public.expense_approval_step_v2 (6 arg, default NULL).
-- Signature, SECURITY DEFINER, search_path '', dan grants yang ada dipertahankan
-- karena CREATE OR REPLACE tidak mengubah hak akses.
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
 -- RECEIVE accepts inventory OR owner.
 if coalesce(case a.stage when 'REVIEW' then who='owner' when 'PAYMENT' then who='owner'
    when 'RECEIVE' then who in ('inventory','owner') when 'FINANCE' then who='finance' end, false) is not true
 then raise exception 'FORBIDDEN'; end if;
 if p_reject_reason is not null then
  if length(trim(p_reject_reason)) not between 1 and 2000 then raise exception 'INVALID_INPUT'; end if;
  target:='REJECTED';
 else
  if p_attachment is not null then perform public.expense_check_attachment(p_attachment);end if;
  case a.stage
   when 'REVIEW' then
    if a.invoice is null then a.invoice:=p_attachment; end if;
    if a.invoice is null then raise exception 'INVOICE_REQUIRED';end if;
    target:=case when upper(btrim(coalesce(a.payload->>'flow_transaction','')))='SALDO SHOPEE' then 'RECEIVE' else 'PAYMENT' end;
   when 'PAYMENT' then
    if p_attachment is null then raise exception 'PAYMENT_REQUIRED';end if;a.payment:=p_attachment;target:='RECEIVE';
   when 'RECEIVE' then
    if p_attachment is null then raise exception 'RECEIVE_PROOF_REQUIRED';end if;
    if coalesce(p_attachment->>'dataUrl','') not like 'data:image/%' then raise exception 'RECEIVE_PHOTO_REQUIRED';end if;
    if p_received_date is null then raise exception 'RECEIVE_DATE_REQUIRED';end if;
    a.receive_proof:=p_attachment;a.receive_date:=p_received_date;
    -- Tanpa rekonsiliasi mutasi bank, Receive langsung memposting ke Expense.
    if a.invoice is null then raise exception 'INVOICE_REQUIRED';end if;
    if a.payment is null and upper(btrim(coalesce(a.payload->>'flow_transaction','')))<>'SALDO SHOPEE' then raise exception 'MISSING_EVIDENCE';end if;
    select * into e from jsonb_populate_record(null::public.expense_entries,a.payload);
    insert into public.expense_entries(approval_id,entry_date,category_id,item_id,type_name,main_category_name,sub_category_name,item_name,category_path,note,input_by,created_at,updated_at,vendor_id,vendor_name,quantity,unit_price,shipping_admin,discount_cashback,flow_transaction,invoice_number,nama_barang,pic,staff_id,total,total_payment)
    values(a.id,e.entry_date,e.category_id,e.item_id,e.type_name,e.main_category_name,e.sub_category_name,e.item_name,coalesce(e.category_path,concat_ws(' > ',e.main_category_name,e.sub_category_name,e.item_name)),e.note,(select coalesce(display_name,username) from public.profiles where id=a.creator),now(),now(),e.vendor_id,e.vendor_name,e.quantity,e.unit_price,coalesce(e.shipping_admin,0),coalesce(e.discount_cashback,0),coalesce(e.flow_transaction,a.payment_type),e.invoice_number,e.nama_barang,e.pic,e.staff_id,e.total,e.total_payment) returning id into posted;
    target:='POSTED';
   when 'FINANCE' then
    -- Tetap ada untuk approval legacy yang sudah terlanjur di FINANCE.
    if a.invoice is null then raise exception 'MISSING_EVIDENCE';end if;
    if a.payment is null and upper(btrim(coalesce(a.payload->>'flow_transaction','')))<>'SALDO SHOPEE' then raise exception 'MISSING_EVIDENCE';end if;
    select * into e from jsonb_populate_record(null::public.expense_entries,a.payload);
    insert into public.expense_entries(approval_id,entry_date,category_id,item_id,type_name,main_category_name,sub_category_name,item_name,category_path,note,input_by,created_at,updated_at,vendor_id,vendor_name,quantity,unit_price,shipping_admin,discount_cashback,flow_transaction,invoice_number,nama_barang,pic,staff_id,total,total_payment)
    values(a.id,e.entry_date,e.category_id,e.item_id,e.type_name,e.main_category_name,e.sub_category_name,e.item_name,coalesce(e.category_path,concat_ws(' > ',e.main_category_name,e.sub_category_name,e.item_name)),e.note,(select coalesce(display_name,username) from public.profiles where id=a.creator),now(),now(),e.vendor_id,e.vendor_name,e.quantity,e.unit_price,coalesce(e.shipping_admin,0),coalesce(e.discount_cashback,0),coalesce(e.flow_transaction,a.payment_type),e.invoice_number,e.nama_barang,e.pic,e.staff_id,e.total,e.total_payment) returning id into posted;
    target:='POSTED';
  end case;
 end if;
 update public.expense_approvals set stage=target,invoice=a.invoice,payment=a.payment,receive_proof=a.receive_proof,receive_date=a.receive_date,expense_id=posted,reason=p_reject_reason,history=history||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'actor',actor,'from',a.stage,'to',target,'reason',p_reject_reason)) where id=p_id;
 return true;
end $function$;
