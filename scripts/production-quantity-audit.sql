-- Read only. Count work orders, not individual reports. Investigate before correcting.
with w as (select id,quantity,prod_status,invoice_status,
 coalesce((select sum(total_cutting) from public.cutting_records where work_order_id=w.id),0) c,
 coalesce((select sum(qty_selesai) from public.sewing_records where work_order_id=w.id),0) s,
 coalesce((select sum(qty_kancing) from public.kancing_records where work_order_id=w.id),0) k,
 coalesce((select sum(qty_finishing) from public.finishing_records where work_order_id=w.id),0) f from public.work_orders w) select count(*) total,
 count(*) filter(where s>c) sewing_over,
 count(*) filter(where k>s) button_over,
 count(*) filter(where f>k) finish_over,
 count(*) filter(where s>c or k>s or f>k) inconsistent,
 count(*) filter(where prod_status='FINISHED' and (c<quantity or s<quantity or k<quantity or f<quantity)) as short_finished from w;
