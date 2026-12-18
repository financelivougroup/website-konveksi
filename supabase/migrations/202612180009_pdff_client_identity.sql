-- Imported rows carry PDFF in product_note; app-created rows store it in client_production_code.
do $$
declare def text:=pg_get_functiondef('public.order_entry_available_pdff()'::regprocedure);
begin
 if strpos(def,'lower(btrim(o.product_note))=lower(btrim(i.product_note))')=0 then raise exception 'Unexpected PDFF function';end if;
 execute replace(def,'lower(btrim(o.product_note))=lower(btrim(i.product_note))','lower(btrim(i.product_note)) in (lower(btrim(o.product_note)),lower(btrim(o.client_production_code)))');
end $$;
create unique index production_orders_client_pdff_unique on public.production_orders(lower(btrim(client_production_code))) where upper(btrim(client_production_code)) ~ '^PDFF_(CSC|LVU)-';
create function public.order_pdff_not_imported() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if upper(btrim(new.client_production_code)) ~ '^PDFF_(CSC|LVU)-' and exists(select from public.production_orders o where o.id<>new.id and lower(btrim(o.product_note))=lower(btrim(new.client_production_code))) then
  raise exception 'PDFF_ALREADY_USED' using errcode='23505';
 end if;
 return new;
end $$;
revoke all on function public.order_pdff_not_imported() from public,anon,authenticated;
create trigger production_pdff_import_guard before insert or update of client_production_code on public.production_orders for each row execute function public.order_pdff_not_imported();
notify pgrst,'reload schema';
