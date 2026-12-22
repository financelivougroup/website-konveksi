-- Nomor PO / nomor transaksi otomatis untuk pengajuan approval.
-- Procurement → PO-YYYY-NNNN, Expense → EXP-YYYY-NNNN. Nomor dibagikan saat
-- submit (dalam transaksi yang sama dengan insert) memakai advisory lock agar
-- dua pengajuan bersamaan tidak pernah mendapat nomor yang sama.

ALTER TABLE public.expense_approvals ADD COLUMN IF NOT EXISTS request_no text;

WITH numbered AS (
  SELECT id,
         CASE WHEN transaction_type = 'Procurement' THEN 'PO' ELSE 'EXP' END AS prefix,
         extract(year FROM created_at)::int AS yr,
         row_number() OVER (
           PARTITION BY transaction_type, extract(year FROM created_at)
           ORDER BY created_at, id
         ) AS rn
  FROM public.expense_approvals
  WHERE request_no IS NULL
)
UPDATE public.expense_approvals a
SET request_no = n.prefix || '-' || n.yr || '-' || lpad(n.rn::text, 4, '0')
FROM numbered n
WHERE a.id = n.id;

CREATE UNIQUE INDEX IF NOT EXISTS expense_approvals_request_no_key
  ON public.expense_approvals (request_no)
  WHERE request_no IS NOT NULL;

CREATE OR REPLACE FUNCTION public.expense_approval_submit(p_id uuid, p_payload jsonb, p_transaction_type text, p_payment_type text, p_invoice jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare actor uuid:=public.master_product_require_role(false); e public.expense_entries; amount numeric; attr text;
  prefix text; yr int; next_no int; req_no text;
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
 prefix:=case when p_transaction_type='Procurement' then 'PO' else 'EXP' end;
 yr:=extract(year from current_date)::int;
 perform pg_advisory_xact_lock(hashtext('expense_approval_no_'||prefix||'-'||yr));
 select coalesce(max((regexp_match(request_no,'([0-9]+)$'))[1]::int),0)+1 into next_no from public.expense_approvals where request_no like prefix||'-'||yr||'-%';
 req_no:=prefix||'-'||yr||'-'||lpad(next_no::text,4,'0');
 insert into public.expense_approvals(id,creator,payload,transaction_type,payment_type,invoice,request_no) values(p_id,actor,p_payload,p_transaction_type,p_payment_type,p_invoice,req_no) on conflict(id) do nothing;
 if not found and not exists(select from public.expense_approvals where id=p_id and creator=actor and payload=p_payload and transaction_type=p_transaction_type and payment_type=p_payment_type and (invoice is not distinct from p_invoice or p_invoice is null)) then raise exception 'REQUEST_CONFLICT'; end if;
 return true;
end $function$;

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
END $function$;
