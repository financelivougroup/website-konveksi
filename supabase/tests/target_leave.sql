-- DEV only. After migration in an enclosing rollback transaction.
-- The inner subtransaction also removes every fixture on standalone success.
do $test$
declare
  d date := (clock_timestamp() at time zone 'Asia/Jakarta')::date;
  employee integer := 1900000871;
  actor uuid;
  key1 uuid := gen_random_uuid();
  key2 uuid := gen_random_uuid();
  code text := 'SAKIT_BERSURAT';
  result jsonb;
  who text;
begin
  if current_database() <> 'konveksi_local' then raise exception 'DEV only'; end if;
  if has_table_privilege('authenticated','public.target_leave_events','SELECT')
    or has_table_privilege('service_role','public.target_leave_policy','INSERT')
    or has_function_privilege('anon','public.target_leave_days()','EXECUTE')
    or has_function_privilege('authenticated','public.target_leave_sync(uuid,bigint,integer,date,text,numeric,text)','EXECUTE')
    then raise exception 'ACL leak'; end if;
  insert into public.register_penjahit(id,pic_penjahit,status,posisi) overriding system value values
    (employee,'DUMMY LEAVE A','Aktif','Penjahit'),(employee+1,'DUMMY LEAVE B','Aktif','Penjahit'),
    (employee+2,'DUMMY LEAVE C','Aktif','Finishing');
  select id into strict actor from public.profiles where role='owner' limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  set local role authenticated;
  if not public.target_leave_types() @> '[{"code":"SAKIT_BERSURAT","enabled":true},{"code":"IZIN_KELUARGA","enabled":true}]' then
    raise exception 'defaults'; end if;
  perform public.target_leave_type_save('DUMMY_LEAVE','Dummy leave',true);
  if not public.target_leave_types() @> '[{"code":"DUMMY_LEAVE","enabled":true}]' then raise exception 'add'; end if;
  perform public.target_leave_type_save('DUMMY_LEAVE','Dummy leave',false);
  if not public.target_leave_types() @> '[{"code":"DUMMY_LEAVE","enabled":false}]' then raise exception 'disable'; end if;
  perform public.target_leave_type_save('DUMMY_LEAVE','Dummy leave',true);
  if not public.target_leave_types() @> '[{"code":"DUMMY_LEAVE","enabled":true}]' then raise exception 'enable'; end if;
  perform public.target_leave_type_save(code,'Sakit bersurat',false);
  reset role;
  perform set_config('request.jwt.claim.role','service_role',true);
  set local role service_role;
  perform public.target_leave_sync(key1,1,employee,d-1,code,1,'pending');
  perform public.target_leave_sync(key1,2,employee,d-1,code,0.5,'approved');
  perform public.target_leave_sync(key1,2,employee,d-1,code,0.5,'approved');
  perform public.target_leave_sync(key2,1,employee,d,code,1,'approved');
  perform public.target_leave_sync(gen_random_uuid(),1,employee+1,d,'DUMMY_LEAVE',1,'approved');
  begin perform public.target_leave_sync(key1,2,employee,d-1,code,1,'approved'); raise exception 'collision';
  exception when invalid_parameter_value then null; end;
  begin perform public.target_leave_sync(key1,3,employee,d+1,code,1,'approved'); raise exception 'moved';
  exception when invalid_parameter_value then null; end;
  begin perform public.target_leave_sync(gen_random_uuid(),1,employee,d-1,code,0.5,'approved'); raise exception 'duplicate';
  exception when invalid_parameter_value then null; end;
  begin perform public.target_leave_sync(gen_random_uuid(),1,employee,d+1,code,1.5,'approved'); raise exception 'excess';
  exception when invalid_parameter_value then null; end;
  begin perform public.target_leave_sync(gen_random_uuid(),1,employee+2,d,code,1,'approved'); raise exception 'position';
  exception when invalid_parameter_value then null; end;
  reset role;
  if (select count(*) from public.target_leave_events where event_id=key1)<>2 then raise exception 'retry'; end if;
  perform set_config('request.jwt.claim.role','authenticated',true);
  foreach who in array array['owner','finance','staff','supervisor','inventory'] loop
    select id into strict actor from public.profiles where role=who limit 1;
    if who='staff' then
      delete from public.target_staff_links where user_id=actor;
      insert into public.target_staff_links(user_id,staff_id,registered_name) values(actor,employee,'DUMMY LEAVE A');
    end if;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
    set local role authenticated;
    begin
      select coalesce(jsonb_agg(x order by x->>'staff_id'),'[]') into result from jsonb_array_elements(public.target_leave_days()) x
        where (x->>'staff_id')::integer in (employee,employee+1);
      if result is distinct from (
        case when who in ('owner','finance','staff') then jsonb_build_array(jsonb_build_object('staff_id',employee,'date',d-1,'days',0.5)) else '[]'::jsonb end ||
        case when who in ('owner','finance') then jsonb_build_array(jsonb_build_object('staff_id',employee+1,'date',d,'days',1)) else '[]'::jsonb end
      ) then raise exception 'wrong scope/shape %',who; end if;
    exception when insufficient_privilege then
      if who='owner' then raise; end if;
      begin perform public.target_salary_rows(); raise exception 'unexpected denial %',who;
      exception when insufficient_privilege then null; end;
    end;
    if who not in ('owner','finance') then
      begin perform public.target_leave_type_save(code,'Forbidden',true); raise exception 'edit leak';
      exception when insufficient_privilege then null; end;
      begin perform public.target_leave_types(); raise exception 'types leak';
      exception when insufficient_privilege then null; end;
    else
      if not public.target_leave_types() @> '[{"code":"SAKIT_BERSURAT","enabled":false}]' then raise exception 'setting'; end if;
    end if;
    reset role;
  end loop;
  -- A linked staff member assigned to Gudang must lose even self-scoped reads.
  select id into strict actor from public.profiles where role='staff' limit 1;
  delete from public.dashboard_access_members where user_id=actor;
  insert into public.dashboard_access_members(user_id,role_id,base)
    select actor,id,base from public.dashboard_access_roles where role_key='gudang';
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  set local role authenticated;
  if not public.is_gudang() then raise exception 'missing Gudang fixture'; end if;
  begin perform public.target_leave_days(); raise exception 'Gudang leave leak';
  exception when insufficient_privilege then null; end;
  begin perform public.target_leave_types(); raise exception 'Gudang settings leak';
  exception when insufficient_privilege then null; end;
  begin perform public.target_salary_rows(); raise exception 'Gudang salary leak';
  exception when insufficient_privilege then null; end;
  reset role;
  select id into strict actor from public.profiles where role='owner' limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.role','service_role',true);
  set local role service_role;
  perform public.target_leave_sync(key1,4,employee,d-1,code,0.5,'cancelled');
  perform public.target_leave_sync(key1,3,employee,d-1,code,1,'approved');
  perform public.target_leave_sync(key2,2,employee,d,'DUMMY_LEAVE',1,'pending');
  reset role;
  perform set_config('request.jwt.claim.role','authenticated',true);
  set local role authenticated;
  if public.target_leave_days() @> jsonb_build_array(jsonb_build_object('staff_id',employee)) then raise exception 'cancel/pending'; end if;
  reset role;
  insert into public.bulan_status(bulan,status,ditutup_oleh,ditutup_pada) values(date_trunc('month',d::timestamp)::date,'final',actor,now());
  perform set_config('request.jwt.claim.role','service_role',true);
  set local role service_role;
  begin perform public.target_leave_sync(gen_random_uuid(),1,employee,d,code,1,'approved'); raise exception 'closed insert';
  exception when check_violation then null; end;
  begin perform public.target_leave_sync(key2,3,employee,d,'DUMMY_LEAVE',1,'approved'); raise exception 'closed';
  exception when check_violation then null; end;
  reset role;
  perform set_config('request.jwt.claim.role','authenticated',true);
  set local role authenticated;
  begin perform public.target_leave_type_save(code,'Sakit bersurat',true); raise exception 'closed setting';
  exception when check_violation then null; end;
  reset role;
  set constraints all immediate;
  raise exception using errcode='ZLT01';
exception when sqlstate 'ZLT01' then raise notice 'target_leave passed; fixtures rolled back';
end $test$;
