-- Count legacy reversed-code candidates only. Do not link by one field alone.
with m as (select i.id,i.production_order_id,i.work_order_id, count(o.id) as hits,min(o.id) as resolved, bool_and(trim(lower(i.work_code))=trim(lower(o.client_production_code))) as reversed,bool_and(o.created_by like 'excel-migration:%') as imported
 from public.invoices i left join public.production_orders o on lower(trim(o.product_note))=lower(trim(i.client_production_code)) and nullif(trim(i.client_production_code),'') is not null group by i.id) select count(*) n,
 count(*)filter(where hits=1) single,
 count(distinct resolved) orders,
 count(*) filter(where reversed) reversed,
 count(*)filter(where imported) imported,
 count(*)filter(where production_order_id=resolved) linked,
 count(*)filter(where production_order_id is null and work_order_id is null) unlinked from m;
