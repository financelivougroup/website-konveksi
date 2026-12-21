BEGIN;
CREATE OR REPLACE FUNCTION public.receive_warehouse_history()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform public.dashboard_access_require('receive-barang','f');
  perform public.sampling_require_role(false);
  return (with events as (
    select order_id,payload->'lines' lines,payload->>'picId' pic,payload->>'date' dt,created_at ts,'IN/'||order_id||'/'||revision::text as receipt_no from public.receive_deliveries
    union all
    select id,material_receipt,material_receipt_pic_id,material_receipt_date::text,material_receipt_updated_at,null::text
    from public.production_orders o where jsonb_typeof(material_receipt)='array'
      and not exists(select from public.receive_deliveries where order_id=o.id)
  ) select coalesce(jsonb_agg(jsonb_build_object('receiptNo',receipt_no,'orderId',o.id,'productionCode',o.product_note,'brand',o.brand,
    'product',o.product,'date',dt,'picId',pic,'updatedAt',ts,'material',l->>'material','qty',l->'qty',
    'unit',l->>'unit','photoPath',l->>'photoPath') order by dt desc nulls last,ts desc nulls last,ord),'[]'::jsonb)
    from events e join public.production_orders o on o.id=e.order_id,
      jsonb_array_elements(e.lines) with ordinality a(l,ord));
end $function$
;
NOTIFY pgrst,'reload schema';
COMMIT;
