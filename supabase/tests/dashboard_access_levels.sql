-- Local only. Rehearse as API roles, not as the database owner. No sequence allocation.
begin;
do $test$
declare
  o uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); s uuid:=gen_random_uuid();
  draft jsonb; saved uuid; cfg jsonb; sys jsonb; lvl text; i integer:=0;
  plan_id bigint:=-190004; statement text; choices jsonb;
begin
  if current_database()<>'konveksi_local' then raise exception 'LOCAL ONLY'; end if;
  if exists(select from public.dashboard_access_tables() t where
    (select count(*) from pg_policies p where p.schemaname='public' and p.tablename=t.relation_name
      and p.permissive='RESTRICTIVE' and p.policyname in ('dashboard_read','dashboard_insert','dashboard_update','dashboard_delete'))<>4
    or not (select relrowsecurity from pg_class where oid=format('public.%I',t.relation_name)::regclass)) then
    raise exception 'RLS coverage missing';
  end if;
  insert into auth.users(id) values(o),(f),(s);
  insert into public.profiles(id,username,display_name,role) values
    (o,o::text,'Probe owner','owner'),(f,f::text,'Probe finance','finance'),(s,s::text,'Probe staff','staff');
  set local role authenticated;
  perform set_config('request.jwt.claims',json_build_object('sub',o,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',o::text,true);
  cfg:=public.dashboard_access_admin(); choices:=cfg->'levels';
  if (select count(*) from jsonb_each(choices))<>19 or (select count(*) from jsonb_each(choices) where value='["full","edit","view","none"]')<>13 then raise exception 'capabilities'; end if;
  draft:=jsonb_build_object('id',null,'revision',0,'base','finance','name','Probe '||f,'members',jsonb_build_array(f),'rules','{}'::jsonb);
  begin perform public.dashboard_access_save(draft||jsonb_build_object('members',jsonb_build_array(o))); raise exception 'owner assigned';
  exception when others then if sqlerrm<>'INVALID_MEMBER' then raise; end if; end;
  begin perform public.dashboard_access_save(draft||'{"base":"owner"}'); raise exception 'owner changed';
  exception when others then if sqlerrm<>'INVALID_ROLE' then raise; end if; end;
  foreach statement in array array['{"qr-operator":"edit"}','{"sampling":null}','{"sampling":"manage"}','{"atur-akses":"full"}'] loop
    begin perform public.dashboard_access_save(draft||jsonb_build_object('rules',statement::jsonb)); raise exception 'invalid accepted %',statement;
    exception when others then if sqlerrm<>'INVALID_PERMISSION' then raise; end if; end;
  end loop;
  foreach lvl in array array['edit','view','none','full'] loop
    perform set_config('request.jwt.claims',json_build_object('sub',o,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',o::text,true);
    draft:=draft||jsonb_build_object('id',saved,'revision',i,'rules',(select jsonb_object_agg(key,lvl) from jsonb_each(choices) where value ? lvl));
    saved:=public.dashboard_access_save(draft); i:=i+1;
    if public.dashboard_access_me()->'rules' is distinct from '{}'::jsonb then raise exception 'owner capped'; end if;
    perform set_config('request.jwt.claims',json_build_object('sub',f,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',f::text,true);
    if public.dashboard_access_me()->'rules' is distinct from draft->'rules' then raise exception 'effective %',lvl; end if;
    if lvl='edit' then
      insert into public.planning_produksi(id,nama_penjahit,product,bulan_target) values(plan_id,'Probe','Probe','2026-12');
      update public.planning_produksi set qty=7 where id=plan_id;
      if not found then raise exception 'edit refused'; end if;
    elsif lvl in ('view','none') then
      update public.planning_produksi set qty=8 where id=plan_id;
      if found then raise exception 'changed %',lvl; end if;
      begin insert into public.planning_produksi(id,nama_penjahit,product,bulan_target) values(plan_id-1,'Probe','Probe','2026-12'); raise exception 'inserted %',lvl;
      exception when insufficient_privilege then null; end;
      foreach statement in array array['sampling_invoice_issue(''{}'')','material_catalog_save(''{}'')','kpi_generate_targets(null)','order_entry_set_variation_photo(null,null)','production_lifecycle_advance(''{}'')'] loop
        begin execute 'select public.'||statement; raise exception 'leaked %',statement;
        exception when insufficient_privilege then if sqlerrm<>'DASHBOARD_ACCESS_DENIED' then raise; end if; end;
      end loop;
    end if;
    if exists(select from public.planning_produksi where id=plan_id and qty=7) is distinct from (lvl<>'none') then raise exception 'read %',lvl; end if;
    delete from public.planning_produksi where id=plan_id;
    if found is distinct from (lvl='full') then raise exception 'delete %',lvl; end if;
    if lvl<>'full' then
      begin perform public.sampling_request_delete('{}'); raise exception 'delete leaked'; exception when insufficient_privilege then if sqlerrm<>'DASHBOARD_ACCESS_DENIED' then raise; end if; end;
      begin perform public.permanent_delete_execute('planning_produksi',array[plan_id::text],null); raise exception 'permanent delete leaked'; exception when insufficient_privilege then if sqlerrm<>'DASHBOARD_ACCESS_DENIED' then raise; end if; end;
    else
      -- Full reaches finance's existing delete validator; it does not authorize creating a sample.
      begin perform public.sampling_request_delete('{}'); raise exception 'invalid delete'; exception when invalid_parameter_value then null; end;
      begin perform public.sampling_create_request('{}'); raise exception 'base elevated'; exception when insufficient_privilege then if sqlerrm<>'FORBIDDEN' then raise; end if; end;
    end if;
  end loop;
  perform set_config('request.jwt.claims',json_build_object('sub',o,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',o::text,true);
  select value into strict sys from jsonb_array_elements(cfg->'roles') where value->>'base'='finance' and value->>'system'='true';
  perform public.dashboard_access_save((sys-'system')||'{"members":[],"rules":{"sampling":"view","expense":"none","contact":"edit"}}');
  perform set_config('request.jwt.claims',json_build_object('sub',f,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',f::text,true);
  if not (public.dashboard_access_me()->'rules' @> '{"sampling":"view","expense":"none","contact":"edit"}') then raise exception 'system bypass'; end if;
  perform set_config('request.jwt.claims',json_build_object('sub',s,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',s::text,true);
  begin perform public.dashboard_access_admin(); raise exception 'staff admin'; exception when insufficient_privilege then null; end;
  begin perform public.dashboard_access_save(draft); raise exception 'staff save'; exception when insufficient_privilege then null; end;
end $test$;
select 'DASHBOARD_LEVELS_PASS' as result;
rollback;
