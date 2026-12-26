begin;
do $test$
declare
  actor uuid;
  oid text := 'qa-shipment-rollback';
  line jsonb := '{"materialId":"QA","category":"fabric","unit":"m","qtyPerPiece":0.0125,"providedBy":"CLIENT","unitPrice":null}';
  shipment jsonb;
  saved jsonb;
begin
  if current_database() <> 'konveksi_local' then raise exception 'local only'; end if;
  select id into strict actor from public.profiles where role='owner' order by id limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  -- Produk uji tidak ada di Register Product; penghitung P lama membuat kodenya tetap bisa terbit.
  insert into public.production_code_counters(scope,brand,product_key,next_value) values('P','Jojocara','QA-SHIP',2);
  insert into public.production_orders(id,product_id,brand,lifecycle_stage) values(oid,'QA-SHIP','Jojocara','REQUEST');
  set local role authenticated;
  for shipment in select value from jsonb_array_elements('[{"shippedQty":2.5,"shippedUnit":"roll"},{"shippedQty":0,"shippedUnit":"pax"},{}]') loop
    saved := public.production_material_sourcing_save(jsonb_build_object('orderId',oid,'rows',jsonb_build_array(line || shipment)));
    if public.production_material_sourcing_get(oid) is distinct from saved or saved#>'{rows,0}' is distinct from line || shipment then
      raise exception 'Shipment round trip failed';
    end if;
  end loop;
  for shipment in select value from jsonb_array_elements('[{"shippedQty":2},{"shippedUnit":"roll"},{"shippedQty":-1,"shippedUnit":"roll"},{"shippedQty":1,"shippedUnit":" "}]') loop
    begin
      perform public.production_material_sourcing_save(jsonb_build_object('orderId',oid,'rows',jsonb_build_array(line || shipment)));
      raise exception 'Invalid shipment accepted';
    exception when raise_exception then
      if sqlerrm <> 'INVALID_INPUT: shipment' then raise; end if;
    end;
  end loop;
  reset role;
  if exists (select from public.production_orders where id=oid and (material_receipt is not null or sampling_bom_snapshot is not null)) then
    raise exception 'Receipt or BOM unexpectedly populated';
  end if;
end $test$;
select 'shipment ok' as result;
rollback;
