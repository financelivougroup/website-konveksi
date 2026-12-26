begin;
do $test$
declare
  actor uuid;
  oid text := 'qa-production-size-rollback';
  cloth jsonb := '{"materialId":"QA Fabric","category":"FABRIC","unit":"m","qtyPerPiece":1.5,"providedBy":"CLIENT","unitPrice":null,"sizeRates":[{"size":"S","qtyPerPiece":1.2},{"size":"M","qtyPerPiece":1.5},{"size":"L","qtyPerPiece":1.725}]}';
  shared jsonb := '{"materialId":"QA Label","category":"LABEL BRAND","unit":"pcs","qtyPerPiece":1,"providedBy":"CLIENT","unitPrice":null}';
  saved jsonb; progress jsonb; invalid jsonb;
begin
  if current_database() <> 'konveksi_local' then raise exception 'local only'; end if;
  select id into strict actor from public.profiles where role='owner' order by id limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  -- Produk uji tidak ada di Register Product; penghitung P lama membuat kodenya tetap bisa terbit.
  insert into public.production_code_counters(scope,brand,product_key,next_value) values('P','Jojocara','QA-SIZE',2);
  insert into public.production_orders(id,product_id,brand,lifecycle_stage) values(oid,'QA-SIZE','Jojocara','REQUEST');
  insert into public.production_order_variations(id,production_order_id,color,size,planned_quantity)
    select gen_random_uuid(),oid,c,s,n from (values ('A','S',3),('A','M',5),('B','M',2),('A','L',4)) v(c,s,n);
  set local role authenticated;
  saved := public.production_material_sourcing_save(jsonb_build_object('orderId',oid,'rows',jsonb_build_array(cloth,shared)));
  if public.production_material_sourcing_get(oid) is distinct from saved or saved#>'{rows,0}' is distinct from cloth then raise exception 'round trip'; end if;
  for invalid in select value from jsonb_array_elements('[[],[{"size":"M","qtyPerPiece":1},{"size":" m ","qtyPerPiece":2}],[{"size":"XL","qtyPerPiece":1}],[{"size":"S","qtyPerPiece":0}],[{"size":"S","qtyPerPiece":1,"extra":true}]]') loop
    begin
      perform public.production_material_sourcing_save(jsonb_build_object('orderId',oid,'rows',jsonb_build_array(jsonb_set(cloth,'{sizeRates}',invalid))));
      raise exception 'invalid rates accepted';
    exception when raise_exception then if sqlerrm <> 'INVALID_INPUT: sizeRates' then raise; end if; end;
  end loop;
  reset role;
  progress := public.receive_progress(oid)->'materials';
  if jsonb_array_length(progress) <> 2 or progress#>'{0,required}' is distinct from '21'::jsonb or progress#>'{0,target}' is distinct from '21'::jsonb or progress#>'{1,required}' is distinct from '14'::jsonb then raise exception 'wrong total %', progress; end if;
  set local role authenticated;
  perform public.production_material_sourcing_save(jsonb_build_object('orderId',oid,'rows',jsonb_build_array(cloth || '{"shippedQty":2,"shippedUnit":"roll"}'::jsonb)));
  reset role;
  update public.production_order_variations set planned_quantity=6 where production_order_id=oid and size='L';
  progress := public.receive_progress(oid)->'materials';
  if progress#>'{0,required}' is distinct from '24.45'::jsonb or progress#>'{0,target}' is distinct from '2'::jsonb then raise exception 'wrong shipment %', progress; end if;
end $test$;
select 'size rates ok' as result;
rollback;
