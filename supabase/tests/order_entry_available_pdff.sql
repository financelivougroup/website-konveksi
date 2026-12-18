-- Exercise the authenticated picker with real local Pancake rows. No orders persist.
begin;
do $$
declare actor uuid; choices jsonb; pick jsonb; test_id text:='qa-'||gen_random_uuid()::text; qty int;
begin
 if current_database()<>'konveksi_local' then raise exception 'LOCAL_ONLY';end if;
 select id into strict actor from public.profiles where username='admin' and role='owner';
 perform set_config('request.jwt.claim.sub',actor::text,true);
 if has_function_privilege('anon','public.order_entry_available_pdff()','EXECUTE') then raise exception 'anonymous access';end if;
 choices:=public.order_entry_available_pdff();
 if jsonb_array_length(choices)<>(select count(distinct upper(btrim(x->>'code'))) from jsonb_array_elements(choices)x) then raise exception 'duplicate options';end if;
 for pick in select value from jsonb_array_elements(choices) loop
  if not exists (select from public.pancake_stock_items i join public.register_client c on c.id::text=pick->>'clientId' where upper(btrim(i.product_note))=pick->>'code' and btrim(i.product_custom_id)=pick->>'productId' and btrim(i.product_name)=pick->>'product' and c.nama_client=pick->>'brand') then raise exception 'lost identity';end if;
  if exists(select from public.production_orders o where lower(btrim(o.product_note))=lower(pick->>'code')) then raise exception 'already used';end if;
 end loop;
 if jsonb_array_length(choices)>0 then
  pick:=choices->0;
  insert into public.production_orders(id,client_production_code,brand,product,product_id,production_date) values(test_id,pick->>'code',pick->>'brand',pick->>'product',pick->>'productId',current_date);
  select count(*) into qty from jsonb_array_elements(public.order_entry_available_pdff()) x where x->>'code'=pick->>'code';
  if qty<>0 then raise exception 'used code still visible';end if;
 end if;
end $$;
select 'PASS' as result;
rollback;
