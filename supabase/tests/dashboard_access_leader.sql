-- Local rollback rehearsal. Staff's test restrictions never persist.
begin;
do $test$
declare
  o uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); u uuid:=gen_random_uuid();
  leader jsonb; draft jsonb; actual jsonb;
begin
  if current_database()<>'konveksi_local' then raise exception 'LOCAL ONLY'; end if;
  perform pg_advisory_xact_lock(612190001);
  insert into auth.users(id) values(o),(s),(u);
  insert into public.profiles(id,username,display_name,role) values
    (o,o::text,'Probe owner','owner'),(s,s::text,'Probe Leader','staff'),(u,u::text,'Probe Staff','staff');
  update public.dashboard_access_roles set rules='{"expense":"none"}' where system_role and base='staff';
  update public.profiles set orang_id=(select id from public.register_penjahit where posisi is not null limit 1) where id=s;
  set local role authenticated;
  perform set_config('request.jwt.claims',json_build_object('sub',o,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',o::text,true);
  select value into strict leader from jsonb_array_elements(public.dashboard_access_admin()->'roles') where value->>'name'='Leader';
  if (leader @> '{"base":"staff","system":false,"builtin":true}') is not true then raise exception 'Leader contract'; end if;
  if not exists(select from jsonb_array_elements(public.dashboard_access_admin()->'users') where value->>'id'=s::text and value->>'department' is not null)
    or not exists(select from jsonb_array_elements(public.dashboard_access_admin()->'users') where value->>'id'=u::text and value->'department'='null'::jsonb)
    then raise exception 'department mapping'; end if;
  draft:=(leader-'system'-'builtin')||jsonb_build_object('members',jsonb_build_array(s),'rules','{"expense":"full","invoicing":"none"}'::jsonb);
  begin
    perform public.dashboard_access_save(draft||'{"name":"Renamed"}'::jsonb);
    raise exception 'rename accepted';
  exception when raise_exception then if sqlerrm<>'SYSTEM_ROLE' then raise; end if; end;
  perform public.dashboard_access_save(draft);
  if not exists(select from jsonb_array_elements(public.dashboard_access_admin()->'users') where value->>'id'=s::text and value->>'custom'=leader->>'id') then raise exception 'assignment missing'; end if;
  perform set_config('request.jwt.claims',json_build_object('sub',s,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',s::text,true);
  actual:=public.dashboard_access_me();
  if actual->>'role' is distinct from 'staff' or actual->'rules' is distinct from '{"expense":"none","invoicing":"none"}'::jsonb then raise exception 'Staff ceiling'; end if;
  perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',u::text,true);
  if public.dashboard_access_me()->'rules' is distinct from '{"expense":"none"}'::jsonb then raise exception 'implicit assignment'; end if;
end $test$;
rollback;
