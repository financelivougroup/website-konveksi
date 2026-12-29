do $$ declare payload jsonb; begin
 if current_database()<>'postgres' or has_function_privilege('anon','public.order_entry_clients()','execute') then raise exception 'invalid target or grants'; end if;
 perform set_config('request.jwt.claims',json_build_object('sub',(select id from public.profiles where role='inventory' limit 1),'role','authenticated')::text,true);
 set local role authenticated;
 payload:=public.order_entry_clients();
 if jsonb_array_length(payload)=0 or exists(select from jsonb_array_elements(payload) x where x - 'id' - 'namaClient' <> '{}'::jsonb or not x ?& array['id','namaClient']) or exists(select from public.register_client) then raise exception 'projection mismatch'; end if;
 raise notice 'Inventory clients %, Contact hidden',jsonb_array_length(payload);
 reset role;
end $$;
