-- Only a NEW Owner issue authorizes this batch. A permitted Cutting submitter
-- can complete that intent, never create it. Reprints and old rows are inert.
-- The existing approval trigger owns enrollment. Apply atomically.
alter table public.qr_product_batches
  add column if not exists owner_activation_candidate boolean not null default false;

-- Called only inside the existing definer RPCs, with the PO already locked.
create or replace function public.qr_operator_activate_batch(p_order_id text,p_issued_at timestamptz)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $rpc$
declare
  b public.qr_product_batches%rowtype;
  approval uuid;
begin
  select q.* into b from public.qr_product_batches q
    join public.profiles u on u.id=q.issued_by and u.role='owner'
    join public.production_orders o on o.id=q.order_id and o.lifecycle_stage='PROGRESS' and o.status='PULLED'
    where q.order_id=p_order_id and q.issued_at=p_issued_at and q.owner_activation_candidate;
  if not found or public.qr_operator_activation_ready() is not true
    or current_setting('transaction_isolation') <> 'read committed' then return null; end if;
  perform from public.qr_operator_enrollment_epoch where singleton for update;
  if public.production_order_price_is_complete(p_order_id) is not true
     or exists(select from public.delivery_closures where order_id=p_order_id)
     or exists(select from public.qr_operator_batch_approvals where order_id=p_order_id)
     or exists(select from public.qr_operator_enrolled_orders where order_id=p_order_id)
     or exists(select from public.work_orders w where w.source_order_id=p_order_id and (
       exists(select from public.sewing_records s where s.work_order_id=w.id)
       or exists(select from public.finishing_records f where f.work_order_id=w.id)))
     or b.quantity <> (
       select count(*) from public.qr_product_pieces p
       join public.work_orders w on w.id=p.work_order_id and w.source_order_id=p.order_id
         and w.source_variation_id=p.variation_id
       join public.production_order_variations v on v.id=p.variation_id and v.production_order_id=p.order_id
       where p.order_id=p_order_id and w.prod_status in ('NEW','PROGRESS') and w.invoice_status='NONE'
         -- Sewing's qualification trigger resolves both WO id and work_code.
         and nullif(btrim(w.work_code),'') is not null
         and exists(select from public.cutting_records c where c.work_order_id=w.id
           and c.planned_quantity=v.planned_quantity and nullif(btrim(c.execution_pic),'') is not null
           and nullif(btrim(c.evidence_path),'') is not null))
  then return null; end if;
  begin
    insert into public.qr_operator_batch_approvals(order_id,batch_issued_at)
      values(b.order_id,b.issued_at) returning approval_id into approval;
  exception when raise_exception or insufficient_privilege then
    -- The manifest may have changed since printing; keep manual work usable.
    if sqlerrm in ('QR_BATCH_NOT_ENROLLABLE','QR_ACTIVATION_HELD') then return null; end if;
    raise;
  end;
  if approval is null or not exists(select from public.qr_operator_enrolled_orders where order_id=p_order_id)
     then raise exception 'QR_ENROLLMENT_REQUIRED'; end if;
  return approval;
end $rpc$;
revoke all on function public.qr_operator_activate_batch(text,timestamptz) from public,anon,authenticated,service_role;

do $patch$
declare
  issue regprocedure := 'public.qr_product_labels_issue(text)'::regprocedure;
  submit regprocedure := 'public.production_cutting_submit(text,uuid,text)'::regprocedure;
  body text;
  anchor text;
  replacement text;
  step record;
begin
  if exists(select from pg_proc where oid in (issue,submit) and not prosecdef) then
    raise exception 'Expected definer RPCs';
  end if;
  for step in select * from (values
    (issue, $old$INSERT INTO public.qr_product_batches (order_id,batch_code,product,quantity,cutting_manifest,issued_by)
    VALUES (p_order_id,source_order.product_note,source_order.product,piece_count,manifest,actor)$old$,
    $new$INSERT INTO public.qr_product_batches (order_id,batch_code,product,quantity,cutting_manifest,issued_by,owner_activation_candidate)
    VALUES (p_order_id,source_order.product_note,source_order.product,piece_count,manifest,actor,
      source_order.lifecycle_stage IN ('CUTTING','PROGRESS') IS TRUE AND source_order.status IS NOT DISTINCT FROM 'PULLED'
      AND EXISTS (SELECT FROM public.profiles u WHERE u.id=actor AND u.role='owner'))$new$),
    (issue, $old$g(piece);$old$, $new$g(piece);
    IF batch.owner_activation_candidate AND source_order.lifecycle_stage='PROGRESS' THEN
      PERFORM public.qr_operator_activate_batch(batch.order_id,batch.issued_at);
    END IF;$new$),
    -- Take the epoch before legacy statement triggers take FOR SHARE. Two
    -- concurrent candidate submissions must not both upgrade shared locks.
    (submit, $old$update work_orders set prod_status='PROGRESS' where source_order_id=p_order and prod_status='NEW';$old$,
    $new$if exists(select from public.qr_product_batches where order_id=p_order and owner_activation_candidate) then
   perform from public.qr_operator_enrollment_epoch where singleton for update;
 end if;
 update work_orders set prod_status='PROGRESS' where source_order_id=p_order and prod_status='NEW';$new$),
    (submit, $old$update production_orders set lifecycle_stage='PROGRESS' where id=p_order;$old$,
    $new$update production_orders set lifecycle_stage='PROGRESS' where id=p_order;
 perform public.qr_operator_activate_batch(q.order_id,q.issued_at)
   from public.qr_product_batches q where q.order_id=p_order and q.owner_activation_candidate;$new$)
  ) as changes(fn,old_sql,new_sql) loop
    body := pg_get_functiondef(step.fn);
    anchor := step.old_sql;
    replacement := step.new_sql;
    if strpos(body,replacement)>0 then continue; end if;
    -- The live function uses uppercase SQL keywords. Match the exact
    -- original span; never lowercase the function body or its literals.
    if step.fn=submit and strpos(body,anchor)=0 then
      anchor := case anchor
        when $sql$update work_orders set prod_status='PROGRESS' where source_order_id=p_order and prod_status='NEW';$sql$
          then $sql$UPDATE work_orders SET prod_status='PROGRESS' WHERE source_order_id=p_order AND prod_status='NEW';$sql$
        when $sql$update production_orders set lifecycle_stage='PROGRESS' where id=p_order;$sql$
          then $sql$UPDATE production_orders SET lifecycle_stage='PROGRESS' WHERE id=p_order;$sql$
        else anchor end;
    end if;
    if array_length(string_to_array(body,anchor),1) is distinct from 2 then
      raise exception 'Unexpected RPC definition: %', step.fn;
    end if;
    execute replace(body,anchor,replacement);
  end loop;
end $patch$;
