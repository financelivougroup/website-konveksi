-- Qualification follows the ordering client + Product ID, never the display
-- name, batch, or test version. Do not rewrite evidence or frozen assignments.
-- The first key remains the exact catalog key, even for borrowed, unlinked
-- and external designs. Only direct, owner-side identities add aliases.
create or replace view public.tailor_design_order_keys with (security_invoker=true) as
with clients as (
  select lower(btrim(nama_client)) brand,min(id) client_id
  from public.register_client where nullif(btrim(nama_client),'') is not null
  group by 1 having count(*)=1
), orders as materialized (
  select d.oid,d.code,d.raw_code,d.design_key,d.version,d.product,c.client_id,
         nullif(upper(btrim(o.product_id)),'') sku,
         not d.borrowed and (d.design_key like 'sample:%' or d.design_key like 'legacy:%') linkable
  from public.tailor_design_catalog d join public.production_orders o on o.id=d.oid
  left join clients c on c.brand=lower(btrim(d.brand))
), historical as (
  select design_key k from public.tailor_design_tests where design_key like 'legacy:%' and version=1
  union
  select approved_design_key from public.planning_produksi where approved_design_key like 'legacy:%'
), snapshots as materialized (
  select k,public.tailor_design_legacy_parts(k) a from historical
), samples as materialized (
  -- Include prior versions even after their last PO has moved to a new BOM.
  select distinct r.client_id,r.id request_id,public.design_code(r.sample_code) sample_code,
         'sample:'||r.id||':v'||coalesce(a.design_version,1) k
  from public.sampling_requests r join public.sampling_attempts a on a.request_id=r.id
), sources as (
  select o.client_id,o.sku,s.request_id from orders o
  join samples s on s.client_id=o.client_id and s.k=o.design_key
  where o.linkable and o.sku is not null
  union
  -- A Register test may predate every PO. Never follow a cross-client link.
  select l.client_id,l.product_id,s.request_id from public.design_product_links l
  join samples s on s.client_id=l.client_id and s.sample_code=l.sample_code
), unambiguous as (
  -- A sample used by several SKUs cannot identify which one was tested.
  -- Keep exact matches, but never spread that evidence to other keys.
  select client_id,min(sku) sku,request_id from sources
  group by client_id,request_id having count(*)=1
), identities as (
  select client_id,sku,design_key k from orders where linkable and design_key like 'legacy:%'
  union
  select c.client_id,upper(btrim(a->>1)),k from snapshots
  join clients c on c.brand=lower(btrim(a->>0))
  union
  select src.client_id,src.sku,s.k from unambiguous src
  join samples s on s.client_id=src.client_id and s.request_id=src.request_id
)
select o.oid,o.code,o.raw_code,o.design_key,o.version,o.product,
       array_prepend(o.design_key,coalesce(array_agg(i.k order by i.k) filter(where i.k is not null),'{}'::text[])) keys
from orders o left join identities i on o.linkable and i.client_id=o.client_id and i.sku=o.sku and i.k<>o.design_key
group by o.oid,o.code,o.raw_code,o.design_key,o.version,o.product;
revoke all on public.tailor_design_order_keys from public,anon,authenticated,service_role;

-- Both approval and execution consume the same server-issued keys as
-- tailor_design_list(). A version is part of a sample key, not a PO filter.
CREATE OR REPLACE FUNCTION public.tailor_design_plan_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare tid integer; d record;begin
 new.approved_tailor_id:=null;new.approved_order_id:=null;new.approved_design_key:=null;
 if new.status<>'approved' then return new;end if;
 if tg_op='UPDATE' and old.status='approved' and (old.nama_penjahit,old.product_note,old.product,old.bulan_target,old.client_production_code) is distinct from (new.nama_penjahit,new.product_note,new.product,new.bulan_target,new.client_production_code) then raise exception 'TAILOR_REAPPROVAL_REQUIRED';end if;
 if new.bulan_target !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or new.qty<=0 then raise exception 'TAILOR_ORDER_INVALID';end if;
 select case when count(*)=1 then min(id) end into tid from public.register_penjahit where pic_penjahit=new.nama_penjahit and status='Aktif' and posisi='Penjahit';
 begin
 select c.* into strict d from public.tailor_design_order_keys c join public.production_orders o on o.id=c.oid
 where new.product_note in(c.code,c.raw_code) and c.product=new.product and (new.client_production_code is null or new.client_production_code in(o.product_note,o.client_production_code));
 exception when no_data_found or too_many_rows then raise exception 'TAILOR_ORDER_INVALID';end;
 if not exists(select from public.tailor_design_tests where tailor_id=tid and design_key=any(d.keys) and status='approved') then raise exception 'TAILOR_DESIGN_REQUIRED';end if;
 new.approved_tailor_id:=tid;new.approved_order_id:=d.oid;new.approved_design_key:=d.design_key;
 if tg_op='UPDATE' and old.status='approved' and old.approved_design_key is not null then
   if old.approved_tailor_id is distinct from tid or old.approved_order_id is distinct from d.oid
      or not (old.approved_design_key=any(d.keys)) then raise exception 'TAILOR_REAPPROVAL_REQUIRED'; end if;
   new.approved_design_key:=old.approved_design_key;
 end if;
 return new;
end $function$;

-- Common manual Sewing and QR gate.
CREATE OR REPLACE FUNCTION public.tailor_design_permitted(tid integer, oid_text text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
 perform p.id from public.planning_produksi p join public.tailor_design_order_keys d on d.oid=p.approved_order_id and p.approved_design_key=any(d.keys)
 join public.tailor_design_tests q on q.tailor_id=p.approved_tailor_id and q.design_key=any(d.keys) and q.status='approved'
 join public.register_penjahit t on t.id=p.approved_tailor_id and t.pic_penjahit=p.nama_penjahit and t.status='Aktif' and t.posisi='Penjahit'
 where p.approved_tailor_id=tid and p.approved_order_id=oid_text and p.status='approved' and p.bulan_target=to_char(clock_timestamp() at time zone 'Asia/Jakarta','YYYY-MM') limit 1 for share of p,t;
 return found;
end $function$;
revoke all on function public.tailor_design_plan_check(),public.tailor_design_permitted(integer,text) from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
