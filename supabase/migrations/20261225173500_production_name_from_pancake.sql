-- Nama produk Livou dan Cassca mengikuti Pancake. Sebelumnya nama di order terbaru yang menang,
-- jadi LVU-SHT-12 terbaca "Odette Shirt" padahal di Pancake "Odette Oversized Shirt".
-- Hanya pemilihan nama yang berubah. Produk tanpa data Pancake tetap memakai nama order terbaru.
create or replace function public.design_production_products()
returns table (client_id bigint, client text, product_id text, product text, orders integer)
language sql stable security definer set search_path to '' as $f$
  with sumber as (
    select c.id as client_id, c.nama_client as client, upper(btrim(o.product_id)) as product_id,
      btrim(o.product) as product, o.id as order_id, o.created_at as waktu,
      false as pancake, null::timestamp as diminta, null::timestamp as masuk
    from public.production_orders o
    join public.register_client c on lower(btrim(c.nama_client)) = lower(btrim(o.brand))
    union all
    select c.id, c.nama_client, upper(btrim(i.product_custom_id)),
      -- "Gena Pants | LVU-PNT-02" adalah Gena Pants. Akhiran selain Product ID barisnya sendiri dibiarkan.
      case when right(n.nama, length(n.akhiran)) = n.akhiran then btrim(left(n.nama, -length(n.akhiran))) else n.nama end,
      null, null, true, i.date_request, i.pancake_inserted_at
    from public.pancake_stock_items i
    cross join lateral (select btrim(i.product_name) as nama, ' | ' || btrim(i.product_custom_id) as akhiran) n
    join public.register_client c on upper(btrim(c.kode_client)) =
      case substring(upper(btrim(i.product_note)) from 6 for 3) when 'CSC' then '02-CSC' when 'LVU' then '01-LVU' end
    where upper(btrim(i.product_note)) ~ '^PDFF_(LVU|CSC)-'
  )
  select s.client_id, min(s.client), s.product_id,
    (array_agg(s.product order by s.pancake desc, s.diminta desc nulls last, s.masuk desc nulls last, s.waktu desc nulls last, s.product))[1],
    count(distinct s.order_id)::integer
  from sumber s
  where nullif(s.product_id, '') is not null and s.product_id !~ '^P[0-9]{3,}$' and nullif(s.product, '') is not null
  group by s.client_id, s.product_id
$f$;
