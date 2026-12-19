-- system_role means automatically applied to the entire base. Leader is
-- built in but opt-in; dashboard_access_me still intersects it with Staff.
do $migration$
declare d text;
begin
  if current_database()<>'konveksi_local' then raise exception 'LOCAL ONLY'; end if;
  perform pg_advisory_xact_lock(612190001);
  alter table public.dashboard_access_roles add column if not exists builtin boolean not null default false;
  if exists(select from public.dashboard_access_roles where lower(name)='leader' and (base<>'staff' or system_role)) then
    raise exception 'LEADER_BASE_CONFLICT';
  end if;
  insert into public.dashboard_access_roles(name,base,system_role,builtin,rules)
    values('Leader','staff',false,true,'{}')
    on conflict (lower(name)) do update set builtin=true,name='Leader'
    where not dashboard_access_roles.builtin or dashboard_access_roles.name<>'Leader';

  -- Preserve the existing save validation, revision checks and membership writes.
  d:=pg_get_functiondef('public.dashboard_access_save(jsonb)'::regprocedure);
  if position('if r.builtin and label<>r.name' in d)=0 then
    if position('if r.system_role and (label<>r.name' in d)=0 then raise exception 'SAVE_GUARD_MISSING'; end if;
    execute replace(d,'if r.system_role and (label<>r.name',
      $guard$if r.builtin and label<>r.name then raise exception 'SYSTEM_ROLE'; end if;
    if r.system_role and (label<>r.name$guard$);
  end if;
  create or replace function public.dashboard_access_admin() returns jsonb
  language plpgsql stable security definer set search_path to 'pg_catalog','public'
  as $admin$
  begin
    if public.is_owner() is not true then raise exception 'OWNER_ONLY' using errcode='42501'; end if;
    return jsonb_build_object('levels',public.dashboard_access_levels(),'roles', (select jsonb_agg(jsonb_build_object(
      'id',id,'name',name,'base',base,'system',system_role,'builtin',system_role or builtin,'rules',rules,'revision',revision)
      order by system_role desc,name) from public.dashboard_access_roles),
      'users',(select jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'username',p.username,
        'base',p.role,'custom',m.role_id,'department',r.posisi) order by p.display_name,p.username)
        from public.profiles p left join public.dashboard_access_members m on m.user_id=p.id and m.base=p.role
        left join public.register_penjahit r on r.id=p.orang_id));
  end $admin$;
  notify pgrst,'reload schema';
end $migration$;
