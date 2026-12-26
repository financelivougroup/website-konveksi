-- After 20261226170000. Issuance returns only a receipt. Every token-bearing
-- page must independently pass readiness in the getter's STABLE snapshot.
-- No new locks, approval writes, eligibility flags or client-provided overrides.
create or replace function public.qr_batch_preflight(b public.qr_product_batches, for_print boolean)
returns void language plpgsql stable security invoker set search_path=pg_catalog as $check$
declare
  stage text;
  enrolled boolean;
begin
  -- The existing RPCs compare qr_cutting_keys to the live manifest (including
  -- parent, WO and variation joins). Keep colour/size as issuance snapshots.
  -- Reconstruct serial assignments, not just totals: exchanging two valid
  -- WO/variation pairs must not silently reassign labels already printed.
  if not (
    with expected as (
      select m.item->>'workOrderId' as wo, (m.item->>'variationId')::uuid as variation,
             (m.item->>'actual')::integer as qty,
             sum((m.item->>'actual')::integer) over (order by m.ord) as last_no
      from jsonb_array_elements(b.cutting_manifest) with ordinality m(item,ord)
    ), pieces as materialized (
      select p.* from public.qr_product_pieces p where p.order_id=b.order_id
    ), actual as (
      select work_order_id as wo, variation_id as variation, count(*) as qty,
             min(serial_no) as first_no, max(serial_no) as last_no
      from pieces group by work_order_id, variation_id
    )
    select (select count(*)=b.quantity and count(distinct token)=b.quantity
              and count(distinct serial_no)=b.quantity from pieces)
       and not exists(select from pieces p join public.qr_tailor_identities t using(token))
       and not exists(
         select from expected e full join actual a using(wo,variation)
         where (a.qty=e.qty and a.last_no=e.last_no and a.first_no=e.last_no-e.qty+1) is not true
       )
  ) then raise exception 'QR_BATCH_INTEGRITY_FAILED'; end if;

  -- A held batch is still issued. In particular, never require enrollment
  -- to leave Cutting: the transition itself may supply that enrollment.
  if not for_print then return; end if;
  select lifecycle_stage into stage from public.production_orders where id=b.order_id;
  if not exists(select from public.qr_operator_batch_approvals a
                where a.order_id=b.order_id and a.batch_issued_at=b.issued_at) then
    if stage='CUTTING' then raise exception 'QR_BATCH_PENDING_PROGRESS'; end if;
    raise exception 'QR_BATCH_APPROVAL_REQUIRED' using errcode='42501';
  end if;
  if public.qr_operator_activation_ready() is not true then
    raise exception 'QR_ACTIVATION_HELD' using errcode='42501';
  end if;
  enrolled := exists(select from public.qr_operator_enrolled_orders e where e.order_id=b.order_id);
  -- A grandfathered exact approval can exist without enrollment. Never
  -- manufacture one, or downgrade an Owner activation candidate to legacy.
  if b.owner_activation_candidate and (not enrolled or stage is distinct from 'PROGRESS') then
    raise exception 'QR_BATCH_NOT_ELIGIBLE';
  end if;
  if enrolled and (
    coalesce(stage,'') not in ('CUTTING','PROGRESS')
    or public.production_order_price_is_complete(b.order_id) is not true
    or exists (
      select from public.work_orders w
      join public.production_order_variations v on v.id=w.source_variation_id and v.production_order_id=w.source_order_id
      where w.source_order_id=b.order_id and (
        (w.prod_status in ('NEW','PROGRESS') and w.invoice_status='NONE') is not true
        or (b.owner_activation_candidate and nullif(btrim(w.work_code),'') is null)
        or not exists(select from public.cutting_records c where c.work_order_id=w.id
          and c.planned_quantity=v.planned_quantity and nullif(btrim(c.execution_pic),'') is not null
          and nullif(btrim(c.evidence_path),'') is not null)
        or exists(select from public.sewing_records s where s.work_order_id=w.id and left(s.id,3)<>'QR-')
        or exists(select from public.finishing_records f where f.work_order_id=w.id and left(f.id,3)<>'QR-')
      )
    )
  ) then raise exception 'QR_BATCH_NOT_ELIGIBLE'; end if;
end $check$;
revoke all on function public.qr_batch_preflight(public.qr_product_batches,boolean)
  from public, anon, authenticated, service_role;

-- Preserve deployed guards, grants and the preceding migration's activation hooks.
do $patch$
declare
  step record;
  body text;
begin
  for step in select * from (values
    ('public.qr_product_labels_issue(text)'::regprocedure,
      $anchor$RETURN jsonb_build_object('orderId',batch.order_id,$anchor$, 'false'),
    ('public.qr_product_labels_get(text,integer,integer)'::regprocedure,
      'WITH page AS (', 'true')
  ) as edits(fn,anchor,printing) loop
    body := pg_get_functiondef(step.fn);
    if strpos(body,'PERFORM public.qr_batch_preflight(batch,'||step.printing||');')>0 then continue; end if;
    if cardinality(string_to_array(body,step.anchor))<>2 or strpos(body,'QR_CUTTING_CHANGED')=0
       or (step.printing='false' and strpos(body,'public.qr_operator_activate_batch(')=0) then
      raise exception 'Unexpected QR RPC definition: %',step.fn;
    end if;
    execute replace(body,step.anchor,'PERFORM public.qr_batch_preflight(batch,'||step.printing||E');\n  '||step.anchor);
  end loop;
end $patch$;
