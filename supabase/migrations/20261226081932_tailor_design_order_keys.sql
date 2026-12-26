-- Lookup only. Never rewrite tests, evidence, catalog identities or frozen plans.
-- Legacy POs may have acquired a sample since ACC. Decode their server-issued
-- v1 snapshot even when no legacy PO remains. Malformed keys are exact-only.
create or replace function public.tailor_design_legacy_parts(k text) returns jsonb
language plpgsql immutable strict set search_path=pg_catalog as $$
declare a jsonb;
begin
  if left(k,7) <> 'legacy:' then return null; end if;
  a := substr(k,8)::jsonb;
  if jsonb_typeof(a)='array' and jsonb_typeof(a->0)='string'
     and jsonb_typeof(a->1)='string' and jsonb_array_length(a)=3 then return a; end if;
  return null;
exception when data_exception then return null;
end $$;
revoke all on function public.tailor_design_legacy_parts(text) from public, anon, authenticated, service_role;

-- Exact keys still work (including explicit shared designs). Never propagate
-- aliases through a borrowed sample, another SKU or a second sample key.
create or replace view public.tailor_design_order_keys with (security_invoker=true) as
with orders as materialized (
  select d.oid,d.code,d.raw_code,d.design_key,d.version,d.product,
         nullif(lower(btrim(d.brand)), '') client, nullif(lower(btrim(o.product_id)), '') sku,
         not d.borrowed and (d.design_key like 'sample:%' or d.design_key like 'legacy:%') linkable
  from public.tailor_design_catalog d join public.production_orders o on o.id=d.oid
), historical as (
  select design_key k from public.tailor_design_tests where design_key like 'legacy:%' and version=1
  union
  select approved_design_key from public.planning_produksi where approved_design_key like 'legacy:%'
), snapshots as materialized (
  select k, public.tailor_design_legacy_parts(k) a from historical
), identities as (
  select client,sku,version,design_key k from orders where linkable
  union
  select lower(btrim(a->>0)),lower(btrim(a->>1)),1,k from snapshots where a is not null
)
select o.oid,o.code,o.raw_code,o.design_key,o.version,o.product,
       array_prepend(o.design_key,coalesce(array_agg(i.k order by i.k) filter(where i.k is not null),'{}'::text[])) keys
from orders o left join identities i on o.linkable and i.client=o.client and i.sku=o.sku
  and i.version=o.version and i.k<>o.design_key
  and (i.k like 'legacy:%' or o.design_key like 'legacy:%')
group by o.oid,o.code,o.raw_code,o.design_key,o.version,o.product;
revoke all on public.tailor_design_order_keys from public, anon, authenticated, service_role;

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
 if not exists(select from public.tailor_design_tests where tailor_id=tid and design_key=any(d.keys) and version=d.version and status='approved') then raise exception 'TAILOR_DESIGN_REQUIRED';end if;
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
 join public.tailor_design_tests q on q.tailor_id=p.approved_tailor_id and q.design_key=any(d.keys) and q.version=d.version and q.status='approved'
 join public.register_penjahit t on t.id=p.approved_tailor_id and t.pic_penjahit=p.nama_penjahit and t.status='Aktif' and t.posisi='Penjahit'
 where p.approved_tailor_id=tid and p.approved_order_id=oid_text and p.status='approved' and p.bulan_target=to_char(clock_timestamp() at time zone 'Asia/Jakarta','YYYY-MM') limit 1 for share of p,t;
 return found;
end $function$;
revoke all on function public.tailor_design_plan_check(),public.tailor_design_permitted(integer,text) from public,anon,authenticated,service_role;

-- Preserve existing access guards, design grouping and record history.
do $patch$
declare
  f text:=pg_get_functiondef('public.tailor_design_list()'::regprocedure);
  anchor text:=$a$'tailors',coalesce($a$;
begin
  if strpos(f,'''orderDesignKeys''')>0 then return; end if;
  if array_length(string_to_array(f,anchor),1)<>2 then raise exception 'Unexpected tailor_design_list'; end if;
  execute replace(f,anchor,$map$'orderDesignKeys',coalesce((
    select jsonb_object_agg(ref,keys) from (
      select ref,k.keys,k.oid,count(*) over(partition by ref) n
      from public.tailor_design_order_keys k
      cross join lateral (select distinct unnest(array[k.oid,k.code,k.raw_code]) ref) refs
      where nullif(btrim(ref),'') is not null
    ) candidates where n=1 or ref=oid
  ),'{}'::jsonb),
  $map$||anchor);
end $patch$;
notify pgrst,'reload schema';
