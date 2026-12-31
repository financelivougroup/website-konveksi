-- Apply atomically. No payroll, payment, production or target writes.
do $migration$
begin
create table if not exists public.target_leave_policy (
  code text not null check (code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  version bigint not null check (version > 0),
  effective_from date not null,
  name text not null check (length(btrim(name)) between 1 and 100),
  enabled boolean not null,
  changed_by uuid,
  changed_at timestamptz not null default clock_timestamp(),
  primary key (code, version)
);
create table if not exists public.target_leave_events (
  event_id uuid not null,
  revision bigint not null check (revision > 0),
  staff_id integer not null references public.register_penjahit(id),
  leave_date date not null check (isfinite(leave_date)),
  code text not null,
  days numeric not null check (days in (0.5,1)),
  status text not null check (status in ('pending','approved','cancelled')),
  received_at timestamptz not null default clock_timestamp(),
  is_current boolean not null default true,
  primary key (event_id, revision)
);
create unique index if not exists target_leave_current on public.target_leave_events(event_id) where is_current;
create unique index if not exists target_leave_one_day on public.target_leave_events(staff_id,leave_date)
  where is_current and status='approved';
alter table public.target_leave_policy enable row level security;
alter table public.target_leave_events enable row level security;
revoke all on public.target_leave_policy, public.target_leave_events from public, anon, authenticated, service_role;

-- Initial rules also cover late imports for open periods. Never reset a saved version.
insert into public.target_leave_policy(code,version,effective_from,name,enabled) values
  ('SAKIT_BERSURAT',1,'-infinity','Sakit bersurat',true),
  ('IZIN_KELUARGA',1,'-infinity','Izin keluarga',true)
on conflict do nothing;

create or replace function public.target_leave_types() returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
begin
  perform public.dashboard_access_require('target-jahit',true);
  if not (public.is_owner() or public.is_finance()) then raise insufficient_privilege; end if;
  return (select coalesce(jsonb_agg(t order by t.code),'[]') from (
    select distinct on (code) code,name,enabled from public.target_leave_policy order by code,version desc
  ) t);
end $fn$;

create or replace function public.target_leave_type_save(p_code text,p_name text,p_enabled boolean) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare
  prev public.target_leave_policy%rowtype;
  today date;
begin
  perform public.dashboard_access_require('target-jahit',true);
  if not (public.is_owner() or public.is_finance()) then raise insufficient_privilege; end if;
  if p_code is null or p_code !~ '^[A-Z][A-Z0-9_]{0,63}$' or p_enabled is null or
     length(btrim(coalesce(p_name,''))) not between 1 and 100 or p_name ~ '[[:cntrl:]]' then
    raise exception 'TARGET_LEAVE_INVALID_TYPE' using errcode='22023';
  end if;
  perform public.kpi_write_gate();
  today := (clock_timestamp() at time zone 'Asia/Jakarta')::date;
  if exists(select from public.bulan_status where status='final' and bulan>=date_trunc('month',today::timestamp)::date) then
    raise exception 'TARGET_LEAVE_PERIOD_CLOSED' using errcode='23514';
  end if;
  select * into prev from public.target_leave_policy where code=p_code order by version desc limit 1;
  if not found or (prev.name,prev.enabled) is distinct from (btrim(p_name),p_enabled) then
    insert into public.target_leave_policy(code,version,effective_from,name,enabled,changed_by)
    values(p_code,coalesce(prev.version,0)+1,today,btrim(p_name),p_enabled,auth.uid());
  end if;
  return jsonb_build_object('code',p_code,'name',btrim(p_name),'enabled',p_enabled);
end $fn$;

-- The source sends one consolidated daily snapshot; staff and date never move.
create or replace function public.target_leave_sync(p_event_id uuid,p_revision bigint,p_staff_id integer,
  p_date date,p_code text,p_days numeric,p_status text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare
  prev public.target_leave_events%rowtype;
  seen public.target_leave_events%rowtype;
begin
  if auth.role() is distinct from 'service_role' then raise insufficient_privilege; end if;
  if p_event_id is null or coalesce(p_revision,0)<1 or coalesce(p_staff_id,0)<1 or p_date is null
    or p_date not between date '0001-01-01' and date '9999-12-31' or p_code is null
    or coalesce(p_days,0) not in (0.5,1) or coalesce(p_status,'') not in ('pending','approved','cancelled') then
    raise exception 'TARGET_LEAVE_INVALID_EVENT' using errcode='22023';
  end if;
  -- Same transaction gate as kpi_change_month_internal, including first close of a month.
  perform public.kpi_write_gate();
  select * into prev from public.target_leave_events where event_id=p_event_id and is_current for update;
  if found then
    if (prev.staff_id,prev.leave_date) is distinct from (p_staff_id,p_date) then
      raise exception 'TARGET_LEAVE_IDENTITY_CONFLICT' using errcode='22023';
    end if;
    if p_revision <= prev.revision then
      select * into seen from public.target_leave_events where event_id=p_event_id and revision=p_revision;
      if found and (seen.code,seen.days,seen.status) is distinct from (p_code,p_days,p_status) then
        raise exception 'TARGET_LEAVE_REVISION_CONFLICT' using errcode='22023';
      end if;
      return jsonb_build_object('result',case when p_revision=prev.revision then 'replay' else 'stale' end,'revision',prev.revision);
    end if;
  end if;
  if exists(select from public.bulan_status where bulan=date_trunc('month',p_date::timestamp)::date and status='final') then
    raise exception 'TARGET_LEAVE_PERIOD_CLOSED' using errcode='23514';
  end if;
  perform from public.register_penjahit where id=p_staff_id and lower(btrim(posisi))='penjahit' for share;
  if not found then raise exception 'TARGET_LEAVE_NOT_TAILOR' using errcode='22023'; end if;
  if not exists(select from public.target_leave_policy where code=p_code) then
    raise exception 'TARGET_LEAVE_UNKNOWN_TYPE' using errcode='22023';
  end if;
  if p_status='approved' and exists(select from public.target_leave_events where staff_id=p_staff_id
      and leave_date=p_date and is_current and status='approved' and event_id<>p_event_id) then
    raise exception 'TARGET_LEAVE_DUPLICATE_DAY' using errcode='22023';
  end if;
  update public.target_leave_events set is_current=false where event_id=p_event_id and is_current;
  insert into public.target_leave_events(event_id,revision,staff_id,leave_date,code,days,status)
  values(p_event_id,p_revision,p_staff_id,p_date,p_code,p_days,p_status);
  return jsonb_build_object('result','applied','revision',p_revision);
end $fn$;

create or replace function public.target_leave_days() returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
begin
  -- Same module and identity predicate as target_salary_rows (not target_bonus_scope).
  perform public.dashboard_access_require('expense',false);
  return (select coalesce(jsonb_agg(jsonb_build_object('staff_id',e.staff_id,'date',e.leave_date,'days',e.days)
           order by e.staff_id,e.leave_date),'[]')
    from public.target_leave_events e
    where e.is_current and e.status='approved' and auth.uid() is not null
      and (public.is_owner() or public.is_finance() or e.staff_id=public.target_self_id())
      and (select p.enabled from public.target_leave_policy p where p.code=e.code and p.effective_from<=e.leave_date
           order by p.version desc limit 1));
end $fn$;

revoke all on function public.target_leave_types(), public.target_leave_type_save(text,text,boolean),
  public.target_leave_days(), public.target_leave_sync(uuid,bigint,integer,date,text,numeric,text)
  from public,anon,authenticated,service_role;
grant execute on function public.target_leave_types(), public.target_leave_type_save(text,text,boolean),
  public.target_leave_days() to authenticated;
grant execute on function public.target_leave_sync(uuid,bigint,integer,date,text,numeric,text) to service_role;
notify pgrst, 'reload schema';
end $migration$;
