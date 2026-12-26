-- Prepare is an order-local working copy. Never write Request, receipts or prices.
create table public.production_prepare_boms (
  order_id text primary key references public.production_orders(id) on delete cascade,
  revision integer not null check (revision > 0),
  materials jsonb not null check (jsonb_array_length(materials) > 0),
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);
alter table public.production_prepare_boms enable row level security;
revoke all on public.production_prepare_boms from public, anon, authenticated, service_role;

create function public.production_prepare_bom_get(p_order_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare result jsonb;
begin
  perform public.dashboard_access_require('production-monitoring',false);
  perform public.sampling_require_role(false);
  select jsonb_build_object('orderId',o.id,'revision',coalesce(b.revision,0),
    'editable',coalesce(o.lifecycle_stage='PREPARE' and jsonb_array_length(o.material_sourcing)>0,false),
    'rows',coalesce(b.materials, (select jsonb_agg(line - 'unitPrice' order by ord)
      from jsonb_array_elements(o.material_sourcing) with ordinality s(line,ord)), '[]'::jsonb))
    into result from public.production_orders o left join public.production_prepare_boms b on b.order_id=o.id
    where o.id=p_order_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  return result;
end $$;

create function public.production_prepare_bom_save(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  actor uuid;
  target text := p_input->>'orderId';
  materials_in jsonb := p_input->'rows';
  line jsonb;
  rate jsonb;
  sizes text[];
  covered text[];
  seen text[] := '{}';
  rev integer;
  po public.production_orders%rowtype;
begin
  perform public.dashboard_access_require('production-monitoring',true);
  actor := public.sampling_require_role(true);
  perform public.sampling_check_keys(p_input,array['orderId','revision','rows']);
  if jsonb_typeof(p_input->'orderId') <> 'string' or btrim(target)=''
    or jsonb_typeof(p_input->'revision') <> 'number' or jsonb_typeof(materials_in) <> 'array'
    or jsonb_array_length(materials_in)=0 then raise exception 'INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target,0));
  select * into po from public.production_orders where id=target for update;
  if not found or po.lifecycle_stage is distinct from 'PREPARE' then raise exception 'PREPARE_LOCKED'; end if;
  if coalesce(jsonb_array_length(po.material_sourcing),0)=0 then raise exception 'REQUEST_MATERIALS_REQUIRED'; end if;
  select coalesce((select revision from public.production_prepare_boms where order_id=target),0) into rev;
  if rev <> (p_input->>'revision')::numeric then raise exception 'STALE_PREPARE_BOM'; end if;
  select array_agg(distinct upper(btrim(size))) into sizes from public.production_order_variations where production_order_id=target;
  if sizes is null or exists (select from public.production_order_variations where production_order_id=target
    and coalesce(planned_quantity,0)<=0) then raise exception 'PLAN_REQUIRED'; end if;
  for line in select value from jsonb_array_elements(materials_in) loop
    perform public.sampling_check_keys(line - 'sizeRates' - 'shippedQty' - 'shippedUnit',
      array['materialId','category','unit','providedBy','qtyPerPiece']);
    if jsonb_typeof(line->'materialId') <> 'string' or line->>'materialId' !~ '[^[:space:]]'
      or btrim(line->>'materialId') = any(seen) or jsonb_typeof(line->'category') <> 'string'
      or jsonb_typeof(line->'unit') <> 'string' or line->>'unit' !~ '[^[:space:]]'
      or coalesce(line->>'providedBy','') not in ('CLIENT','KONVEKSI')
      or jsonb_typeof(line->'qtyPerPiece') <> 'number' or (line->>'qtyPerPiece')::numeric <= 0
      or (line->>'qtyPerPiece')::numeric > 9007199254740991 then raise exception 'INVALID_INPUT: material'; end if;
    seen := array_append(seen,btrim(line->>'materialId'));
    if line ?| array['shippedQty','shippedUnit'] and (line->>'providedBy'<>'CLIENT'
      or jsonb_typeof(line->'shippedQty') is distinct from 'number'
      or (line->>'shippedQty')::numeric not between 0 and 9007199254740991
      or jsonb_typeof(line->'shippedUnit') is distinct from 'string'
      or line->>'shippedUnit' !~ '[^[:space:]]' or length(line->>'shippedUnit')>50)
      then raise exception 'INVALID_INPUT: shipment'; end if;
    if line ? 'sizeRates' then
      covered := '{}';
      if jsonb_typeof(line->'sizeRates') <> 'array' then raise exception 'INVALID_INPUT: sizeRates'; end if;
      for rate in select value from jsonb_array_elements(line->'sizeRates') loop
        perform public.sampling_check_keys(rate,array['size','qtyPerPiece']);
        if jsonb_typeof(rate->'size') <> 'string' or btrim(rate->>'size')=''
          or upper(btrim(rate->>'size'))=any(covered) or jsonb_typeof(rate->'qtyPerPiece') <> 'number'
          or (rate->>'qtyPerPiece')::numeric <=0 or (rate->>'qtyPerPiece')::numeric>9007199254740991
          then raise exception 'INVALID_INPUT: sizeRates'; end if;
        covered := array_append(covered,upper(btrim(rate->>'size')));
      end loop;
      if not (covered @> sizes and sizes @> covered) then raise exception 'INVALID_INPUT: sizeRates'; end if;
    end if;
  end loop;
  insert into public.production_prepare_boms(order_id,revision,materials,updated_by)
    values(target,rev+1,materials_in,actor)
    on conflict(order_id) do update set revision=excluded.revision,materials=excluded.materials,
      updated_by=excluded.updated_by,updated_at=now();
  return public.production_prepare_bom_get(target);
end $$;
revoke all on function public.production_prepare_bom_get(text),public.production_prepare_bom_save(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.production_prepare_bom_get(text),public.production_prepare_bom_save(jsonb) to authenticated;
notify pgrst, 'reload schema';
