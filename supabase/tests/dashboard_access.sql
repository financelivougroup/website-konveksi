-- Local only. Both identities are transient; no existing profile or grant is edited.
begin;
do $test$
declare o uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); c uuid; payload jsonb; statement text;
begin
  if current_database()<>'konveksi_local' then raise exception 'LOCAL ONLY'; end if;
  insert into auth.users(id) values(o),(i);
  insert into public.profiles(id,username,display_name,role) values(o,o::text,'Fixture Owner','owner'),(i,i::text,'Fixture Inventory','inventory');
  set local role authenticated;
  perform set_config('request.jwt.claims',json_build_object('sub',i,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',i::text,true);
  if public.dashboard_access_me()->'rules' is distinct from '{}'::jsonb then raise exception 'wrong default'; end if;
  begin perform public.dashboard_access_admin(); raise exception 'read leaked'; exception when insufficient_privilege then null; end;
  begin perform public.dashboard_access_save('{}'); raise exception 'write leaked'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.dashboard_access_roles; raise exception 'table leaked'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',json_build_object('sub',o,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',o::text,true);
  payload:=jsonb_build_object('id',null,'revision',0,'base','inventory','name','Probe '||i,'members',jsonb_build_array(i),'rules',
    '{"sampling":"view","qr-operator":"none","receive-barang":"none","laporan-kinerja-produksi":"none","production-monitoring":"none"}'::jsonb);
  begin perform public.dashboard_access_save(payload||jsonb_build_object('members',jsonb_build_array(o))); raise exception 'owner assigned'; exception when others then if sqlerrm<>'INVALID_MEMBER' then raise; end if; end;
  begin perform public.dashboard_access_save(payload||'{"rules":{"sampling":"manage"}}'); raise exception 'elevation'; exception when others then if sqlerrm<>'INVALID_PERMISSION' then raise; end if; end;
  c:=public.dashboard_access_save(payload);
  if not (public.dashboard_access_admin()->'users' @> jsonb_build_array(jsonb_build_object('id',i,'custom',c))) then raise exception 'readback'; end if;
  if public.dashboard_access_me()->'rules'<>'{}' then raise exception 'owner restricted'; end if;
  perform set_config('request.jwt.claims',json_build_object('sub',i,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',i::text,true);
  if public.dashboard_access_me()->'rules' is distinct from payload->'rules' then raise exception 'wrong scope'; end if;
  perform public.sampling_list('{"limit":1,"clientId":null,"afterRequestId":null,"stage":null}');
  foreach statement in array array['sampling_create_request(''{}'')','qr_operator_pair(null,null,null,null)','receive_warehouse_queue()','receive_warehouse_history()','kpi_bulan_tersedia()','production_lifecycle_states()'] loop
    begin execute 'select public.'||statement; raise exception 'leaked %',statement;
    exception when insufficient_privilege then if sqlerrm<>'DASHBOARD_ACCESS_DENIED' then raise; end if; end;
  end loop;
  perform set_config('request.jwt.claims',json_build_object('sub',o,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',o::text,true);
  payload:=payload||jsonb_build_object('id',c,'revision',1,'members','[]'::jsonb);
  perform public.dashboard_access_save(payload);
  begin perform public.dashboard_access_save(payload); raise exception 'stale accepted'; exception when others then if sqlerrm<>'STALE_ROLE' then raise; end if; end;
  perform set_config('request.jwt.claims',json_build_object('sub',i,'role','authenticated')::text,true),set_config('request.jwt.claim.sub',i::text,true);
  if public.dashboard_access_me()->'rules' is distinct from '{}'::jsonb then raise exception 'not restored'; end if;
  set local role anon;
  begin perform public.dashboard_access_admin(); raise exception 'anon leaked'; exception when insufficient_privilege then null; end;
end $test$;
select 'DASHBOARD_ACCESS_PASS' as result;
rollback;
