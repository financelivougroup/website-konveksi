-- Local-only rollback: sampled Request, separate Prepare revision and purchased material.
begin;
do $test$
declare
  actor uuid; token text; pic text; proof text; delivery jsonb; oid text; snapshot jsonb; item text; before_qty numeric;
  cloth jsonb := '{"materialId":"QA Black","category":"FABRIC","providedBy":"CLIENT","unit":"m","unitPrice":null,"qtyPerPiece":9,"variationColor":"Black","sizeRates":[{"size":"M","qtyPerPiece":1},{"size":"L","qtyPerPiece":1.5},{"size":"XL","qtyPerPiece":2}]}';
  plain jsonb := '{"materialId":"QA Espresso","category":"FABRIC","providedBy":"CLIENT","unit":"m","unitPrice":null,"qtyPerPiece":2,"variationColor":"Smoked Espresso","shippedQty":3,"shippedUnit":"roll"}';
  shared jsonb := '{"materialId":"QA Shared","category":"LABEL BRAND","providedBy":"CLIENT","unit":"pcs","unitPrice":null,"qtyPerPiece":1}';
  rows_in jsonb; payload jsonb; bad jsonb; result jsonb; advance jsonb; prep jsonb; invalid jsonb;
begin
  if current_database() <> 'konveksi_local' then raise exception 'local only'; end if;
  alter sequence public.production_lifecycle_events_id_seq restart with 10000000;
  select id into strict actor from public.profiles where role='owner' order by id limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  select o.id,o.sampling_bom_snapshot into strict oid,snapshot from public.production_orders o
    where lifecycle_stage='REQUEST' and status='DRAFT' and sampling_bom_snapshot is not null
    and not exists(select from public.work_orders where source_order_id=o.id)
    and not exists(select from public.production_order_prices where production_order_id=o.id)
    and not exists(select from public.production_prepare_boms where order_id=o.id) limit 1 for update;
  select btrim(material_name) into strict item from public.material_purchases limit 1;
  delete from public.production_order_variations where production_order_id=oid;
  insert into public.production_order_variations(id,production_order_id,color,size,planned_quantity)
    select gen_random_uuid(),oid,c,s,n from (values ('Black',66),('Smoked Espresso',51)) v(c,n)
      cross join unnest(array['M','L','XL']) s;
  rows_in := jsonb_build_array(cloth,plain,shared);
  payload := jsonb_build_object('orderId',oid,'rows',rows_in);
  advance := jsonb_build_object('orderId',oid,'actionKey',gen_random_uuid(),'target','COSTING','expectedStage','REQUEST');
  set local role authenticated;
  select (m->>'usedQty')::numeric into strict before_qty from jsonb_array_elements(public.material_register_list()) m where m->>'name'=item;
  reset role;
  set local role anon;
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{"role":"anon"}',true);
  begin perform public.production_material_sourcing_save(payload); raise exception 'anonymous write';
  exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  set local role authenticated;
  result := public.production_material_sourcing_save(payload);
  if result->'rows' is distinct from rows_in or public.production_material_sourcing_get(oid) is distinct from result then raise exception 'request roundtrip'; end if;
  result := public.receive_progress_get(oid)->'materials';
  if result#>'{0,required}' is distinct from '297'::jsonb or result#>'{1,required}' is distinct from '306'::jsonb
    or result#>'{1,target}' is distinct from '3'::jsonb or result#>'{2,required}' is distinct from '351'::jsonb then raise exception 'scoped demand %',result; end if;
  for invalid in select value from jsonb_array_elements('[null,42,"","black","Black ","Missing"]') loop
    begin perform public.production_material_sourcing_save(jsonb_set(payload,'{rows,1,variationColor}',invalid)); raise exception 'invalid color accepted';
    exception when raise_exception then if sqlerrm <> 'INVALID_INPUT: variationColor' then raise; end if; end;
  end loop;
  reset role;
  update public.production_order_variations set size='S' where production_order_id=oid and color='Smoked Espresso' and size='XL';
  set local role authenticated;
  begin perform public.production_material_sourcing_save(jsonb_set(payload,'{rows,0,variationColor}','"Smoked Espresso"')); raise exception 'wrong sizes';
  exception when raise_exception then if sqlerrm <> 'INVALID_INPUT: sizeRates' then raise; end if; end;
  perform public.production_material_sourcing_save(payload #- '{rows,0,sizeRates,2}');
  begin perform public.production_lifecycle_advance(advance); raise exception 'missing XL';
  exception when raise_exception then if sqlerrm <> 'REQUEST_MATERIALS_REQUIRED' then raise; end if; end;
  perform public.production_material_sourcing_save(payload);
  reset role;
  update public.production_order_variations set color='Brown' where production_order_id=oid and color='Smoked Espresso';
  set local role authenticated;
  begin perform public.production_lifecycle_advance(advance); raise exception 'stale color';
  exception when raise_exception then if sqlerrm <> 'REQUEST_MATERIALS_REQUIRED' then raise; end if; end;
  reset role;
  update public.production_order_variations set color='Smoked Espresso' where production_order_id=oid and color='Brown';
  set local role authenticated;
  if public.production_lifecycle_advance(advance)->>'stage' is distinct from 'COSTING' then raise exception 'costing'; end if;
  begin perform public.production_lifecycle_advance(jsonb_build_object('orderId',oid,'actionKey',gen_random_uuid(),'target','RECEIVE')); raise exception 'price bypass';
  exception when raise_exception then if sqlerrm <> 'PRICE_NOT_APPROVABLE' then raise; end if; end;
  reset role;
  -- Isolate warehouse flow without creating an approval or modifying prices.
  update public.production_orders set lifecycle_stage='RECEIVE' where id=oid;
  select id::text into strict pic from public.register_penjahit where public.receive_employee_valid(id::text) limit 1;
  set local role authenticated;
  token := public.receive_form_link(oid)->>'token';
  reset role;
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{"role":"anon"}',true);
  set local role anon;
  result := public.receive_form_public_get(token);
  if result#>'{materials,0,target}' is distinct from '297'::jsonb then raise exception 'warehouse scope'; end if;
  proof := oid||'/'||gen_random_uuid()||'.png';
  perform public.receive_proof_part(proof,token,0,1,'image/png','iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
  delivery := jsonb_build_object('orderId',oid,'actionKey',gen_random_uuid(),'revision',0,'picId',pic,'date',current_date,'final',true,
    'lines',(select jsonb_agg(jsonb_build_object('material',m->'material','unit',m->'unit','qty',m->'target','photoPath',proof))
      from jsonb_array_elements(result->'materials') m));
  if public.receive_form_public_save(token,delivery)->>'stage' is distinct from 'PREPARE' then raise exception 'receive advance'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  update public.production_orders set marker_gelar='{"picId":"QA","date":"2026-12-01","rows":[{"color":"Black","panjangPerGelar":1,"jumlahGelar":1},{"color":"Smoked Espresso","panjangPerGelar":1,"jumlahGelar":1}]}' where id=oid;
  set local role authenticated;
  prep := public.production_prepare_bom_get(oid)-'editable';
  if prep->'rows' is distinct from jsonb_build_array(cloth-'unitPrice',plain-'unitPrice',shared-'unitPrice') then raise exception 'copy'; end if;
  foreach bad in array array[jsonb_set(prep,'{rows,1,variationColor}','null'),jsonb_set(prep,'{rows,1,variationColor}','"Unknown"'),
    jsonb_set(prep,'{rows,0,variationColor}','"Smoked Espresso"'),prep #- '{rows,0,sizeRates,2}',jsonb_set(prep,'{rows,0,unitPrice}','3')] loop
    begin perform public.production_prepare_bom_save(bad); raise exception 'invalid prepare accepted';
    exception when sqlstate '22023' or raise_exception then if sqlerrm not like 'INVALID_INPUT%' then raise; end if; end;
  end loop;
  prep := jsonb_set(prep,'{rows,0}',(cloth-'unitPrice')||jsonb_build_object('providedBy','KONVEKSI','materialId',item));
  prep := jsonb_set(prep,'{rows,1,variationColor}','"Black"');
  result := public.production_prepare_bom_save(prep);
  if result->'rows' is distinct from prep->'rows' or result is distinct from public.production_prepare_bom_get(oid) then raise exception 'prepare roundtrip'; end if;
  -- A scoped row must not shrink the size set for the following shared row.
  prep := jsonb_set(prep,'{revision}','1');
  begin perform public.production_prepare_bom_save(jsonb_set(prep,'{rows,2,sizeRates}',cloth->'sizeRates'));
    raise exception 'shared S missing';
  exception when raise_exception then if sqlerrm <> 'INVALID_INPUT: sizeRates' then raise; end if; end;
  if public.receive_progress_get(oid)#>'{materials,1,required}' is distinct from '306'::jsonb then raise exception 'receipt changed'; end if;
  advance := jsonb_build_object('orderId',oid,'actionKey',gen_random_uuid(),'target','CUTTING','expectedStage','PREPARE');
  reset role;
  update public.production_order_variations set size='XXL' where production_order_id=oid and color='Black' and size='M';
  set local role authenticated;
  begin perform public.production_lifecycle_advance(advance); raise exception 'stale prepare';
  exception when raise_exception then if sqlerrm <> 'PREPARE_MATERIALS_REQUIRED' then raise; end if; end;
  reset role;
  update public.production_order_variations set size='M' where production_order_id=oid and size='XXL';
  set local role authenticated;
  if public.production_lifecycle_advance(advance)->>'stage' is distinct from 'CUTTING' or public.production_prepare_bom_get(oid)->'rows' is distinct from prep->'rows' then raise exception 'cutting'; end if;
  if (select (m->>'usedQty')::numeric from jsonb_array_elements(public.material_register_list()) m where m->>'name'=item) is distinct from before_qty+297 then raise exception 'register usage'; end if;
  if public.production_material_sourcing_get(oid)->'rows' is distinct from rows_in then raise exception 'request changed'; end if;
  reset role;
  if (select sampling_bom_snapshot from public.production_orders where id=oid) is distinct from snapshot then raise exception 'sample changed'; end if;
  set constraints all immediate;
end $test$;
select 'material variation color ok' as result;
rollback;
