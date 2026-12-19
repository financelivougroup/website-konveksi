-- Dashboard restrictions only: never replace profiles.role, station grants or domain gates.
-- No RLS changes on legacy tables. Only the named RPCs below enforce additional data checks.
create table if not exists public.dashboard_access_roles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 50),
  base text not null check (base in ('finance','inventory','supervisor','staff')),
  system_role boolean not null default false,
  rules jsonb not null default '{}' check (jsonb_typeof(rules)='object'),
  revision integer not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique(id,base)
);
create unique index if not exists dashboard_access_names on public.dashboard_access_roles(lower(name));
create unique index if not exists dashboard_access_system on public.dashboard_access_roles(base) where system_role;
create table if not exists public.dashboard_access_members (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  role_id uuid not null,
  base text not null,
  foreign key(role_id,base) references public.dashboard_access_roles(id,base)
);
alter table public.dashboard_access_roles enable row level security;
alter table public.dashboard_access_members enable row level security;
revoke all on public.dashboard_access_roles, public.dashboard_access_members from public, anon, authenticated, service_role;
insert into public.dashboard_access_roles(name,base,system_role)
select initcap(b),b,true from unnest(array['finance','inventory','supervisor','staff']) b on conflict do nothing;

create or replace function public.dashboard_access_me() returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('id',p.id,'role',p.role,'rules',
    coalesce((select jsonb_object_agg(k,level) from (select k,case when bool_or(v='none') then 'none' else 'view' end as level
      from public.dashboard_access_roles r
            cross join lateral jsonb_each_text(r.rules) e(k,v)
            where r.base=p.role and (r.system_role or r.id=m.role_id ) group by k) x), '{}'::jsonb))
  from public.profiles p left join public.dashboard_access_members m on m.user_id=p.id and m.base=p.role
  where p.id=auth.uid()
$$;

create or replace function public.dashboard_access_require(p_module text,p_write boolean) returns void
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare a jsonb:=public.dashboard_access_me(); level text:=a->'rules'->>p_module;
begin
  if a is null or level='none' or (p_write and level='view') then
    raise exception 'DASHBOARD_ACCESS_DENIED' using errcode='42501';
  end if;
end $$;

create or replace function public.dashboard_access_admin() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if public.is_owner() is not true then raise exception 'OWNER_ONLY' using errcode='42501'; end if;
  return jsonb_build_object('roles', (select jsonb_agg(jsonb_build_object(
    'id',id,'name',name,'base',base,'system',system_role,'rules',rules,'revision',revision)
    order by system_role desc,name) from public.dashboard_access_roles),
    'users',(select jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'username',p.username,
      'base',p.role,'custom',m.role_id) order by p.display_name,p.username)
      from public.profiles p left join public.dashboard_access_members m on m.user_id=p.id and m.base=p.role));
end $$;

-- Save one role atomically. Members absent from a custom role fall back to their system role.
create or replace function public.dashboard_access_save(p_input jsonb) returns uuid
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  r public.dashboard_access_roles%rowtype;
  label text:=btrim(p_input->>'name');
  b text:=p_input->>'base';
  ruleset jsonb:=p_input->'rules';
  members uuid[];
begin
  if public.is_owner() is not true then raise exception 'OWNER_ONLY' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(612190001);
  if jsonb_typeof(p_input) is distinct from 'object'
     or not p_input ?& array['id','revision','base','name','rules','members']
     or p_input - array['id','revision','base','name','rules','members'] <> '{}'
     or jsonb_typeof(p_input->'name') <> 'string' or length(label) not between 1 and 50
     or lower(label)='owner' or b is null or b not in ('finance','inventory','supervisor','staff')
     or jsonb_typeof(ruleset) <> 'object' or jsonb_typeof(p_input->'members') <> 'array'
     or jsonb_typeof(p_input->'revision') <> 'number' then raise exception 'INVALID_ROLE'; end if;
  if exists(select from jsonb_each(ruleset) e where key not in (
    'production-monitoring','sampling','planning-produksi','target-jahit','qr-operator','receive-barang','master-product','pancake','register-material','register-harga','kategori-biaya','contact','invoicing','expense','laporan-target-jahit','laporan-kinerja-produksi','stock-monitoring','profit-loss','complain-penalti'
  ) or (value <> '"none"' and not(key='sampling' and value='"view"'))) then raise exception 'INVALID_PERMISSION'; end if;
  members:=array(select jsonb_array_elements_text(p_input->'members')::uuid);
  if p_input->'id'='null' then
    if p_input->'revision'<>'0' then raise exception 'STALE_ROLE'; end if;
    insert into public.dashboard_access_roles(name,base,rules,updated_by) values(label,b,ruleset,auth.uid()) returning * into r;
  else
    select * into r from public.dashboard_access_roles where id=(p_input->>'id')::uuid for update;
    if not found or r.base<>b or to_jsonb(r.revision)<>p_input->'revision' then raise exception 'STALE_ROLE'; end if;
    if r.system_role and (label<>r.name or cardinality(members)>0) then raise exception 'SYSTEM_ROLE'; end if;
    update public.dashboard_access_roles set name=label,rules=ruleset,revision=revision+1,updated_by=auth.uid(),updated_at=now() where id=r.id;
  end if;
  if not r.system_role then
    perform 1 from public.profiles where id=any(members) and role=b for share;
    if (select count(*) from public.profiles where id=any(members) and role=b)<>cardinality(members)
      or exists(select from public.dashboard_access_members where user_id=any(members) and role_id<>r.id and base=b)
      then raise exception 'INVALID_MEMBER'; end if;
    delete from public.dashboard_access_members where role_id=r.id or user_id=any(members);
    insert into public.dashboard_access_members(user_id,role_id,base) select u,r.id,b from unnest(members) u;
  end if;
  return r.id;
end $$;
revoke all on function public.dashboard_access_require(text,boolean) from public,anon,authenticated,service_role;
revoke all on function public.dashboard_access_me(), public.dashboard_access_admin(), public.dashboard_access_save(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.dashboard_access_me(), public.dashboard_access_admin(), public.dashboard_access_save(jsonb) to authenticated;

-- Add a precondition only at these audited module entry points, not shared role helpers.
-- Fail on signature/language drift; retain the original body, owner and ACLs.
do $guard$
declare item record; body text; definition text; guard text;
begin
  for item in select * from (values
    ('public.sampling_list(jsonb)'::regprocedure,'sampling',false),
    ('public.sampling_get(jsonb)'::regprocedure,'sampling',false),
    ('public.sampling_mutate(text,jsonb)'::regprocedure,'sampling',true),
    ('public.sampling_progress_write(jsonb,boolean)'::regprocedure,'sampling',true),
    ('public.sampling_waiting_bundle(jsonb)'::regprocedure,'sampling',true),
    ('public.sampling_waiting_details_save(jsonb)'::regprocedure,'sampling',true),
    ('public.sampling_request_delete(jsonb)'::regprocedure,'sampling',true),
    ('public.sampling_media_reserve(jsonb)'::regprocedure,'sampling',true),
    ('public.sampling_request_design_photo_reserve(jsonb)'::regprocedure,'sampling',true),
    ('public.sampling_pattern_upload(uuid,uuid,uuid,text,integer)'::regprocedure,'sampling',true),
    ('public.sampling_local_put(jsonb,integer,text)'::regprocedure,'sampling',true),
    ('public.receive_warehouse_queue()'::regprocedure,'receive-barang',false),
    ('public.receive_warehouse_history()'::regprocedure,'receive-barang',false),
    ('public.qr_operator_pair(text,uuid,uuid,integer)'::regprocedure,'qr-operator',true),
    ('public.qr_operator_finalize(uuid)'::regprocedure,'qr-operator',true),
    ('public.qr_operator_reserve_video(text,uuid,uuid,integer,text,integer)'::regprocedure,'qr-operator',true),
    ('public.kpi_bulan_tersedia()'::regprocedure,'laporan-kinerja-produksi',false),
    ('public.kpi_target_bulanan(date,date)'::regprocedure,'laporan-kinerja-produksi',false),
    ('public.kpi_riwayat_pribadi(date,date,integer,integer,date,text,text)'::regprocedure,'laporan-kinerja-produksi',false),
    ('public.kpi_save_setting(text,jsonb,text)'::regprocedure,'laporan-kinerja-produksi',true),
    ('public.kpi_save_price_version(text,date,jsonb,text,uuid,integer)'::regprocedure,'laporan-kinerja-produksi',true),
    ('public.kpi_set_month(date,boolean,text)'::regprocedure,'laporan-kinerja-produksi',true),
    ('public.production_lifecycle_advance(jsonb)'::regprocedure,'production-monitoring',true),
    ('public.production_lifecycle_states()'::regprocedure,'production-monitoring',false)
  ) t(fn,module_id,writing) loop
    select p.prosrc,pg_get_functiondef(p.oid) into strict body,definition
    from pg_proc p join pg_language l on l.oid=p.prolang
    where p.oid=item.fn and p.prosecdef and l.lanname='plpgsql';
    guard:=format('perform public.dashboard_access_require(%L,%L);',item.module_id,item.writing);
    if strpos(body,guard)>0 then continue; end if;
    if body !~* '(?:^|\n)begin[[:space:]]' or strpos(definition,body)=0 then
      raise exception 'Unexpected definition %',item.fn;
    end if;
    execute replace(definition,body,regexp_replace(body,'(^|\n)(begin)([[:space:]])',E'\\1\\2\n  '||guard||E'\\3','i'));
    if not exists(select from pg_proc where oid=item.fn and strpos(prosrc,guard)>0) then raise exception 'Missing guard %',item.fn; end if;
  end loop;
end $guard$;
notify pgrst,'reload schema';
