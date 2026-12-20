-- Phase 1: one read-only snapshot, aggregate counts only. Run separately on approved targets.
-- Reversed means relative to stored order columns, NOT proof the invoice is wrong.
-- Excel marker is a provenance hint only. Missing upstream totals do not prove an import failure.
-- A repeated product/SKU, stage submission or payment is not a duplicate order.
with orders as (
  select id, nullif(lower(trim(product_note)), '') as internal_key,
         nullif(lower(trim(client_production_code)), '') as client_key,
         created_by ~* 'excel' as excel_marker
  from public.production_orders
), bills as (
  select i.id, i.production_order_id as linked, i.work_order_id, w.source_order_id as via_wo,
         i.order_price_id, p.production_order_id as via_price,
         nullif(lower(trim(i.work_code)), '') as a,
         nullif(lower(trim(i.client_production_code)), '') as b,
         exists (select 1 from public.invoice_payments pay where pay.invoice_id=i.id) as paid_history
  from public.invoices i
  left join public.work_orders w on w.id=i.work_order_id
  left join public.production_order_prices p on p.id=i.order_price_id
), pairs as (
  -- OR counts an order once even if both fields coincide. Never match blanks.
  select i.id, count(o.id) as hits, min(o.id) as candidate,
         bool_and(i.a=o.client_key and i.b=o.internal_key and i.a<>i.b) as reversed,
         bool_and(o.excel_marker) as excel_marker
  from bills i left join orders o on (i.a=o.internal_key and i.b=o.client_key)
                                 or (i.a=o.client_key and i.b=o.internal_key)
  group by i.id
), mapped as (
  select i.*, m.hits, m.reversed, m.excel_marker, m.candidate,
         (i.linked is not null and o.id is null)
         or (i.work_order_id is not null and i.via_wo is null)
         or (i.order_price_id is not null and i.via_price is null)
         or (select count(distinct ref)>1 from (values (i.linked),(i.via_wo),(i.via_price),
               (case when m.hits=1 then m.candidate end)) refs(ref)) as conflict
  from bills i join pairs m using(id) left join orders o on o.id=i.linked
), claims as (
  -- Include ambiguous competitors and independent references, not just linked invoices.
  select o.id, count(distinct i.id) as claimants,
         count(*) filter(where i.linked=o.id) as explicit_links
  from orders o join bills i on o.id in (i.linked,i.via_wo,i.via_price)
    or (i.a=o.internal_key and i.b=o.client_key) or (i.a=o.client_key and i.b=o.internal_key)
  group by o.id
), review as (
  select m.*, m.linked is null and m.work_order_id is null and m.hits=1 and m.a<>m.b
         and not m.conflict and c.claimants=1 as sole_candidate
  from mapped m left join claims c on m.hits=1 and c.id=m.candidate
), stages as (
  -- Keep absent records distinct from recorded zero. Aggregate before joining to avoid fan-out.
  select w.id,w.source_order_id,w.source_variation_id,w.work_code,w.variation_id,
         o.excel_marker, o.id is null or v.id is null as missing_source,
         v.production_order_id is distinct from w.source_order_id or w.work_code is distinct from v.work_code
           or w.variation_id is distinct from v.variation_id or w.warna is distinct from v.color
           or w.size is distinct from v.size or nullif(lower(trim(w.product_note)), '') is distinct from o.internal_key
           or nullif(lower(trim(w.client_production_code)), '') is distinct from o.client_key as drift,
         (select sum(total_cutting) from public.cutting_records where work_order_id=w.id) as c,
         (select sum(qty_selesai) from public.sewing_records where work_order_id=w.id) as s,
         (select sum(qty_kancing) from public.kancing_records where work_order_id=w.id) as k,
         (select sum(qty_finishing) from public.finishing_records where work_order_id=w.id) as f
  from public.work_orders w left join orders o on o.id=w.source_order_id
  left join public.production_order_variations v on v.id=w.source_variation_id
), checks as (
  select *, (s>0 and c is null) or (k>0 and s is null) or (f>0 and k is null) as gap,
         coalesce(s>c,false) or coalesce(k>s,false) or coalesce(f>k,false) as excess
  from stages
), anomalies as (
  select * from checks where gap or excess
)
select
  (select count(*) from orders) as orders,
  (select count(*) from orders where excel_marker) as excel_marked_orders,
  (select count(*) from orders where internal_key ~ '^pdff_' and client_key ~ '^po/') as orders_pdff_in_internal_po_in_client,
  (select count(*) from (select internal_key from orders where internal_key is not null group by 1 having count(*)>1) d) as duplicate_internal_key_groups,
  count(*) as invoices,
  count(*) filter(where linked is null and work_order_id is null) as unlinked,
  count(*) filter(where hits=0) as no_full_pair,
  count(*) filter(where hits>1 or a=b) as ambiguous_or_same_codes,
  count(*) filter(where hits=1 and reversed) as reversed_unique,
  count(*) filter(where hits=1 and reversed and linked=candidate) as reversed_already_linked,
  count(*) filter(where conflict) as conflicting_or_dangling_refs,
  count(*) filter(where sole_candidate) as unlinked_sole_candidates,
  count(*) filter(where sole_candidate and reversed and excel_marker) as unlinked_sole_reversed_excel_marked,
  count(*) filter(where sole_candidate and paid_history) as candidates_with_payments,
  (select count(*) from claims where explicit_links>1) as duplicate_explicit_invoice_order_groups,
  (select count(*) from claims where claimants>1) as competing_invoice_order_groups,
  (select count(*) from stages) as work_orders,
  (select count(*) from stages where missing_source) as missing_wo_source,
  (select count(*) from stages where not missing_source and drift) as wo_identity_drift,
  (select count(*) from (select source_variation_id from stages where source_variation_id is not null group by 1 having count(*)>1) d) as duplicate_wo_variation_groups,
  (select count(*) from (select work_code from stages where nullif(trim(work_code),'') is not null group by 1 having count(*)>1) d) as duplicate_work_code_groups,
  (select count(*) from (select variation_id from stages where nullif(trim(variation_id),'') is not null group by 1 having count(distinct source_order_id)>1) d) as reused_variation_ids_across_orders,
  (select count(*) from anomalies) as inconsistent_wo,
  (select count(*) from anomalies where s>coalesce(c,0)) as sewing_over_cutting,
  (select count(*) from anomalies where k>coalesce(s,0)) as kancing_over_sewing,
  (select count(*) from anomalies where f>coalesce(k,0)) as finishing_over_kancing,
  (select count(*) from anomalies where gap and not excess) as missing_upstream_only,
  (select count(*) from anomalies where excess and not gap) as recorded_excess_only,
  (select count(*) from anomalies where gap and excess) as both_gap_and_excess,
  (select count(*) from anomalies where excel_marker) as inconsistent_wo_on_excel_marked_orders,
  (select count(*) from anomalies a where exists (select 1 from public.qr_product_pieces q where q.work_order_id=a.id)) as inconsistent_wo_with_labels
from review;
