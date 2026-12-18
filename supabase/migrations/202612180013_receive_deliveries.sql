-- One immutable event per delivery. The order receipt remains a cumulative projection
-- for the production card. Warehouse confirmation does not replace owner approval.
create table if not exists public.receive_deliveries (
  action_key uuid primary key,
  order_id text not null references public.production_orders(id) on delete cascade,
  revision int not null,
  payload jsonb not null,
  actor uuid,
  created_at timestamptz not null default clock_timestamp(),
  unique(order_id, revision)
);
alter table public.receive_deliveries enable row level security;
revoke all on public.receive_deliveries from public, anon, authenticated;

-- Never guess a conversion between a shipment (roll, pax...) and the BOM.
-- Without a shipment target, use the full requirement, not the per-piece rate.
create or replace function public.receive_progress(p_id text)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  with plan as (
    select case when bool_and(coalesce(planned_quantity,0)>0) then sum(planned_quantity) end pcs
    from public.production_order_variations where production_order_id=p_id
  ), expected as (
    select ord, btrim(m->>'materialId') material,
      btrim(coalesce(m->>'shippedUnit',m->>'unit')) unit,
      m->>'unit' bom_unit,(m->>'qtyPerPiece')::numeric * pcs required,m->'shippedQty' shipped,
      coalesce(nullif((m->>'shippedQty')::numeric,0),case when coalesce(m->>'shippedUnit',m->>'unit')=m->>'unit' then (m->>'qtyPerPiece')::numeric * pcs end) target
    from plan, jsonb_array_elements(public.production_material_sourcing_get(p_id)->'rows') with ordinality s(m,ord)
    where m->>'providedBy'='CLIENT'
  ), actual as (
    select l->>'material' material,l->>'unit' unit,sum((l->>'qty')::numeric) received,
      (array_agg(l->>'photoPath' order by revision desc))[1] photo
    from public.receive_deliveries d, jsonb_array_elements(d.payload->'lines') l
    where d.order_id=p_id group by 1,2
  ), progress as (
    select e.*,coalesce(a.received,0) received,a.photo from expected e left join actual a using(material,unit)
  )
  select jsonb_build_object(
    'revision',coalesce((select max(revision) from public.receive_deliveries where order_id=p_id),0),
    'final',exists(select from public.receive_deliveries where order_id=p_id and payload->'final'='true'::jsonb),
    'complete',coalesce(bool_and(coalesce(target,0)>0 and received>=target),false),
    'materials',coalesce(jsonb_agg(jsonb_build_object('material',material,'unit',unit,'target',target,
      'required',required,'bomUnit',bom_unit,'shipped',shipped,'received',received,'remaining',case when target>0 then greatest(0,target-received) end,
      'photoPath',photo) order by ord),'[]'::jsonb)) from progress;
$$;
revoke all on function public.receive_progress(text) from public,anon,authenticated;

create or replace function public.receive_warehouse_queue() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform public.sampling_require_role(false);
  return (select coalesce(jsonb_agg(jsonb_build_object('order',jsonb_build_object('id',o.id,'productionCode',o.product_note,
    'product',o.product,'brand',o.brand,'productId',o.product_id,'stage',o.lifecycle_stage,
    'totalQuantity',(select sum(planned_quantity) from public.production_order_variations where production_order_id=o.id)),
    'lastReceivedDate',o.material_receipt_date)||p.progress order by o.created_at desc,o.id desc),'[]'::jsonb)
    from public.production_orders o cross join lateral (select public.receive_progress(o.id) progress offset 0) p
    where lifecycle_stage='RECEIVE' and p.progress->'materials'<>'[]'::jsonb);
end $$;

create or replace function public.receive_warehouse_history() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform public.sampling_require_role(false);
  return (with events as (
    select order_id,payload->'lines' lines,payload->>'picId' pic,payload->>'date' dt,created_at ts from public.receive_deliveries
    union all
    select id,material_receipt,material_receipt_pic_id,material_receipt_date::text,material_receipt_updated_at
    from public.production_orders o where jsonb_typeof(material_receipt)='array'
      and not exists(select from public.receive_deliveries where order_id=o.id)
  ) select coalesce(jsonb_agg(jsonb_build_object('orderId',o.id,'productionCode',o.product_note,'brand',o.brand,
    'product',o.product,'date',dt,'picId',pic,'updatedAt',ts,'material',l->>'material','qty',l->'qty',
    'unit',l->>'unit','photoPath',l->>'photoPath') order by dt desc nulls last,ts desc nulls last,ord),'[]'::jsonb)
    from events e join public.production_orders o on o.id=e.order_id,
      jsonb_array_elements(e.lines) with ordinality a(l,ord));
end $$;
revoke all on function public.receive_warehouse_queue(),public.receive_warehouse_history() from public,anon;
grant execute on function public.receive_warehouse_queue(),public.receive_warehouse_history() to authenticated;

create or replace function public.receive_form_public_get(p_token text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare o public.production_orders%rowtype;
begin
  select po.* into o from public.receive_form_links l join public.production_orders po on po.id=l.order_id
    where l.token_hash=encode(sha256(convert_to(btrim(p_token),'UTF8')),'hex') and l.revoked_at is null;
  if not found then raise exception 'NOT_FOUND'; end if;
  return jsonb_build_object('order',jsonb_build_object('id',o.id,'product',o.product,'brand',o.brand,
    'productionCode',o.product_note,'stage',o.lifecycle_stage)) || public.receive_progress(o.id);
end $$;

create or replace function public.receive_form_public_save(p_token text,p_input jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  oid text; actor_id uuid; h text; o public.production_orders%rowtype;
  k uuid; old_event public.receive_deliveries%rowtype; progress jsonb; x jsonb;
  proof text; seen text[]:='{}'; found_photo boolean; final boolean; dt date;
begin
  if p_token is null then
    actor_id:=public.production_require_write();
    oid:=p_input->>'orderId';
  else
    h:=encode(sha256(convert_to(btrim(p_token),'UTF8')),'hex');
    select order_id into oid from public.receive_form_links where token_hash=h and revoked_at is null;
  end if;
  if oid is null or oid is distinct from p_input->>'orderId' then raise exception 'NOT_FOUND'; end if;
  perform pg_advisory_xact_lock(hashtextextended(oid,0));
  select * into o from public.production_orders where id=oid for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_token is not null then
    perform from public.receive_form_links where token_hash=h and order_id=oid and revoked_at is null for share;
    if not found then raise exception 'NOT_FOUND'; end if;
  end if;
  if jsonb_typeof(p_input)<>'object' or exists(select from jsonb_object_keys(p_input) j where j not in
    ('orderId','actionKey','revision','lines','picId','date','final')) or jsonb_typeof(p_input->'lines') is distinct from 'array'
    or jsonb_typeof(p_input->'final') is distinct from 'boolean' or jsonb_typeof(p_input->'actionKey') is distinct from 'string'
    or jsonb_typeof(p_input->'picId') is distinct from 'string' or length(btrim(p_input->>'picId')) not between 1 and 200
    or coalesce(p_input->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'INVALID_INPUT'; end if;
  dt:=(p_input->>'date')::date;
  k:=(p_input->>'actionKey')::uuid;
  final:=(p_input->>'final')::boolean;
  select * into old_event from public.receive_deliveries where action_key=k;
  if found then
    if old_event.payload<>p_input or old_event.actor is distinct from actor_id then raise exception 'ACTION_KEY_REUSED'; end if;
    return jsonb_build_object('orderId',oid,'revision',old_event.revision,'final',final);
  end if;
  if o.lifecycle_stage is distinct from 'RECEIVE' then raise exception 'STAGE_CHANGED'; end if;
  progress:=public.receive_progress(oid);
  if progress->'revision' is distinct from p_input->'revision' or (progress->>'final')::boolean then raise exception 'STALE_RECEIPT'; end if;
  if progress->'materials'='[]'::jsonb or jsonb_array_length(p_input->'lines')>200
     or (not final and p_input->'lines'='[]'::jsonb) then raise exception 'INVALID_INPUT: lines'; end if;
  for x in select value from jsonb_array_elements(p_input->'lines') loop
    if jsonb_typeof(x)<>'object' or exists(select from jsonb_object_keys(x) j where j not in ('material','qty','unit','photoPath'))
       or jsonb_typeof(x->'qty') is distinct from 'number' or (x->>'qty')::numeric<=0 or (x->>'qty')::numeric>1000000000
       or x->>'material'=any(seen) or not exists(select from jsonb_array_elements(progress->'materials') m
         where m->'material'=x->'material' and m->'unit'=x->'unit' and m->>'material'<>'' and m->>'unit'<>'')
       then raise exception 'INVALID_INPUT: material'; end if;
    seen:=array_append(seen,x->>'material');
    proof:=x->>'photoPath';
    if proof is null or split_part(proof,'/',1)<>oid or proof !~ '^[a-zA-Z0-9_-]+/(local-)?[a-f0-9-]{36}[.](jpg|png|webp)$'
      then raise exception 'INVALID_PHOTO'; end if;
    if split_part(proof,'/',2) like 'local-%' then
      select exists(select from public.production_local_media where order_id=oid and path=proof) into found_photo;
    elsif to_regclass('storage.objects') is not null then
      execute $q$select exists(select from storage.objects where bucket_id='receive-proofs' and name=$1)$q$ into found_photo using proof;
    else found_photo:=false; end if;
    if not found_photo then raise exception 'INVALID_PHOTO'; end if;
  end loop;
  insert into public.receive_deliveries(action_key,order_id,revision,payload,actor)
    values(k,oid,(progress->>'revision')::int+1,p_input,actor_id);
  progress:=public.receive_progress(oid);
  if final and not (progress->>'complete')::boolean then raise exception 'MATERIAL_NOT_RECEIVED'; end if;
  if p_input->'lines'<>'[]'::jsonb then
    update public.production_orders set material_receipt=(select jsonb_agg(jsonb_build_object('material',m->>'material',
      'unit',m->>'unit','qty',m->'received','photoPath',m->>'photoPath')) from jsonb_array_elements(progress->'materials') m
      where (m->>'received')::numeric>0),material_receipt_pic_id=btrim(p_input->>'picId'),material_receipt_date=dt,
      material_receipt_updated_at=clock_timestamp(),material_receipt_updated_by=actor_id where id=oid;
  end if;
  return jsonb_build_object('orderId',oid,'revision',progress->'revision','final',final);
end $$;
revoke all on function public.receive_form_public_get(text),public.receive_form_public_save(text,jsonb) from public;
grant execute on function public.receive_form_public_get(text),public.receive_form_public_save(text,jsonb) to anon,authenticated;
-- The old replace-all editor is not an alternate delivery writer.
revoke execute on function public.production_material_receipt_save(jsonb) from public,anon,authenticated;

-- Also guard direct updates; the existing lifecycle RPC retains its role and pricing checks.
create or replace function public.receive_require_complete() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare p jsonb;
begin
  if old.lifecycle_stage='RECEIVE' and new.lifecycle_stage is distinct from 'RECEIVE' then
    p:=public.receive_progress(old.id);
    if p->'materials'<>'[]'::jsonb and not exists(select from public.profiles where id=auth.uid() and role='owner') then raise exception 'FORBIDDEN'; end if;
    if p->'materials'<>'[]'::jsonb and not ((p->>'complete')::boolean and (p->>'final')::boolean)
      then raise exception 'MATERIAL_NOT_RECEIVED'; end if;
  end if;
  return new;
end $$;
revoke all on function public.receive_require_complete() from public,anon,authenticated;
drop trigger if exists receive_completion_guard on public.production_orders;
create trigger receive_completion_guard before update of lifecycle_stage on public.production_orders
  for each row execute function public.receive_require_complete();
notify pgrst,'reload schema';
