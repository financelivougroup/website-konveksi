-- One choice per production note, not one per stock variation. No POS raw payload is returned.
create function public.order_entry_available_pdff() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.sampling_require_role(false);
 return (
  with matched as (
   select upper(btrim(i.product_note)) code, i.purchase_id, i.id, i.quantity,
     nullif(btrim(i.product_custom_id),'') sku, nullif(btrim(i.product_name),'') product,
     coalesce(i.date_request,i.pancake_inserted_at) requested,
     coalesce(nullif(btrim(p.custom_id::text),''),p.display_id::text,i.purchase_id::text) order_no
   from public.pancake_stock_items i left join public.pancake_purchases p on p.id=i.purchase_id
   where upper(btrim(i.product_note)) ~ '^PDFF_(LVU|CSC)-'
     and not exists(select 1 from public.production_orders o where lower(btrim(o.product_note))=lower(btrim(i.product_note)))
  ), lines as (
   select code,purchase_id,max(requested) requested,max(order_no) order_no,
     min(sku) sku,min(product) product,sum(quantity) qty,
     count(distinct sku)=1 and count(distinct product)=1 and count(sku)=count(*) and count(product)=count(*) ok
   from matched group by code,purchase_id
  ), latest as (
   select distinct on (code) * from lines order by code,requested desc nulls last,purchase_id desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'code',l.code,'clientId',c.id::text,'clientCode',c.kode_client,'brand',c.nama_client,
    'productId',l.sku,'product',l.product,'quantity',coalesce(l.qty,0),'orderNumber',l.order_no,
    'date',coalesce(to_char(l.requested,'YYYY-MM-DD'),'')) order by l.requested desc nulls last,l.code),'[]'::jsonb)
  from latest l join public.register_client c on upper(btrim(c.kode_client))=case substring(l.code from 6 for 3) when 'CSC' then '02-CSC' when 'LVU' then '01-LVU' end
  where l.ok and upper(l.sku)=split_part(l.code,'_',2)
 );
end $$;
revoke all on function public.order_entry_available_pdff() from public,anon,authenticated;
grant execute on function public.order_entry_available_pdff() to authenticated;
notify pgrst,'reload schema';
