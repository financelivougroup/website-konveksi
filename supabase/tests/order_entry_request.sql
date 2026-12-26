-- Local regression, after 007 and the PDFF duplicate guards (008). No permanent fixtures.
begin;
do $test$
declare
  actor uuid; payload jsonb; detail jsonb; oid text; item record; result jsonb; draft jsonb; n integer:=0;
begin
  if current_database() <> 'konveksi_local' then raise exception 'local only'; end if;
  alter sequence public.production_lifecycle_events_id_seq restart with 10000000;
  select id into strict actor from public.profiles where role='owner' order by id limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  select jsonb_build_object('actionKey',gen_random_uuid(),'selection',jsonb_build_object(
    'clientId',s.client_id::text,'requestId',s.id,'attemptId',a.id,'bomRevision',b.revision),
    'order',jsonb_build_object('id',null,'brand',c.nama_client,'product',s.product,
      'productId','QA-MII','productionCode',public.production_code_preview(c.nama_client,'QA-MII'),
      'clientProductionCode','PDFF_QA-MII_B-00_PRDN','components','[]'::jsonb,
      'variations','[{"color":"Black","size":"M","plannedQuantity":3}]'::jsonb))
  into strict payload from public.sampling_requests s join public.register_client c on c.id=s.client_id
    join public.sampling_attempts a on a.id=s.active_attempt_id
    join lateral (select * from public.sampling_bom_revisions where attempt_id=a.id order by revision desc limit 1) b on true
  where s.product='Mii Pants' and c.nama_client='Cassca' and s.stage='COMPLETED' and a.stage='COMPLETED'
    and a.decision->>'value'='APPROVED' and b.confirmation is not null order by s.created_at desc limit 1;

  for item in
    select product_note,product_custom_id,product_name,brand_name,
      jsonb_agg(jsonb_build_object('color',colour,'size',size,'plannedQuantity',null) order by colour,size) variations
    from public.pancake_stock_items
    where product_note in ('PDFF_LVU-PNT-02_B-10_PRDN','PDFF_CSC-PNT-02_B-04_PRDN')
    group by 1,2,3,4
  loop
    n:=n+1;
    set local role authenticated;
    detail:=public.order_entry_save(null,public.production_code_preview(item.brand_name,item.product_custom_id),
      item.product_note,item.product_custom_id,item.product_name,item.brand_name,item.variations,'[]',actor::text);
    oid:=detail->>'id';
    if detail->>'clientProductionCode' is distinct from item.product_note
      or public.production_lifecycle_states()->>oid is distinct from 'REQUEST'
      or jsonb_array_length(detail->'variations') is distinct from jsonb_array_length(item.variations)
      or exists(select from jsonb_array_elements(detail->'variations') j where j->>'id' is null or
        not starts_with(j->>'workCode',(detail->>'productionCode')||' | '))
      or not exists(select from jsonb_array_elements(public.order_entry_list()) j
         where j->>'id'=oid and j->>'clientProductionCode'=item.product_note)
      then raise exception 'Invalid Request %',item.product_name; end if;
    begin
      perform public.order_entry_save(null,detail->>'productionCode',' '||lower(item.product_note)||' ',
        item.product_custom_id,item.product_name,item.brand_name,item.variations,'[]',actor::text);
      raise exception 'PDFF used twice';
    exception when unique_violation then
      if sqlerrm not like '%production_orders_client_pdff_unique%' and sqlerrm <> 'PDFF_ALREADY_USED' then raise; end if;
    end;
    begin
      perform public.production_lifecycle_advance(jsonb_build_object('actionKey',gen_random_uuid(),
        'orderId',oid,'target','COSTING','expectedStage','REQUEST'));
      raise exception 'Missing sample accepted';
    exception when others then if sqlerrm<>'REQUEST_SAMPLE_REQUIRED' then raise; end if; end;
    begin
      perform public.order_entry_save_sample_once(jsonb_set(payload,'{order}',jsonb_build_object(
        'id',oid,'productionCode',detail->>'productionCode','clientProductionCode',item.product_note,
        'brand',item.brand_name,'productId',item.product_custom_id,'product',item.product_name,
        'variations',item.variations,'components','[]'::jsonb)));
      raise exception 'Wrong sample accepted';
    exception when others then if sqlerrm not like 'Produk % sudah tersambung ke desain SMPL_LVU-01, bukan SMPL_CSC-28' then raise; end if; end;
    reset role;
    if exists(select from public.production_orders where id=oid and sampling_bom_snapshot is not null)
      or exists(select from public.production_order_prices where production_order_id=oid)
      or exists(select from public.register_harga where production_order_id=oid) then raise exception 'Unexpected side effect'; end if;
  end loop;
  if n<>2 then raise exception 'Missing Pancake fixtures'; end if;

  set local role authenticated;
  draft:=payload->'order';
  begin
    perform public.order_entry_save(null,draft->>'productionCode',draft->>'clientProductionCode',draft->>'productId',
      draft->>'product',draft->>'brand',(draft->'variations')||(draft->'variations'),'[]',actor::text);
    raise exception 'Duplicate accepted';
  exception when sqlstate '22023' then if sqlerrm not like '%duplikat%' then raise; end if; end;
  begin
    perform public.order_entry_save(null,draft->>'productionCode',draft->>'clientProductionCode',draft->>'productId',
      draft->>'product',draft->>'brand',draft->'variations','[{}]',actor::text);
    raise exception 'Invalid component accepted';
  exception when sqlstate '22023' then if sqlerrm not like 'Delapan%' then raise; end if; end;

  -- Synthetic client note; actual Completed sample, with no initial planned qty.
  detail:=public.order_entry_save_sample_once(jsonb_set(payload,'{order,variations,0,plannedQuantity}','null'));
  begin
    perform public.production_lifecycle_advance(jsonb_build_object('actionKey',gen_random_uuid(),
      'orderId',detail->>'id','target','COSTING','expectedStage','REQUEST'));
    raise exception 'Missing plan accepted';
  exception when others then if sqlerrm<>'INCOMPLETE_PLANS' then raise; end if; end;

  -- Save first, attach manually afterwards to the SAME Request.
  detail:=public.order_entry_save(null,draft->>'productionCode','PDFF_QA-MII_B-01_PRDN',draft->>'productId',
    draft->>'product',draft->>'brand',draft->'variations','[]',actor::text);
  oid:=detail->>'id';
  payload:=payload||jsonb_build_object('actionKey',gen_random_uuid(),'order',draft||jsonb_build_object(
    'id',oid,'productionCode',detail->>'productionCode','clientProductionCode',detail->>'clientProductionCode'));
  detail:=public.order_entry_save_sample_once(payload);
  if detail->>'id' is distinct from oid or public.order_entry_save_sample_once(payload) is distinct from detail
     or public.production_preparation_get(jsonb_build_object('orderId',oid))#>'{snapshot,source}' is distinct from payload->'selection'
     or detail#>'{pricing,components}' is distinct from '[]'::jsonb then raise exception 'Invalid attachment'; end if;
  begin
    perform public.order_entry_save_sample_once(jsonb_set(payload,'{order,variations,0,plannedQuantity}','4'));
    raise exception 'Action replay accepted';
  exception when others then if sqlerrm<>'ACTION_KEY_REUSED' then raise; end if; end;
  result:=public.production_material_sourcing_get(oid);
  if result->>'saved'<>'false' or jsonb_array_length(result->'rows')<1 or result#>>'{rows,0,providedBy}' is not null or result#>>'{rows,0,qtyPerPiece}' is not null then raise exception 'Bad initial materials %',result; end if;
  begin
    perform public.production_lifecycle_advance(jsonb_build_object('actionKey',gen_random_uuid(),'orderId',oid,'expectedStage','REQUEST','target','COSTING'));
    raise exception 'Missing materials accepted';
  exception when others then if sqlerrm<>'REQUEST_MATERIALS_REQUIRED' then raise; end if; end;
  draft:=jsonb_build_object('orderId',oid,'rows',jsonb_build_array((result#>'{rows,0}')||'{"providedBy":"CLIENT","qtyPerPiece":1.3}'::jsonb));
  perform public.production_material_sourcing_save(draft);
  draft:=jsonb_set(draft,'{rows,0,providedBy}','"KONVEKSI"');
  perform public.production_material_sourcing_save(draft);
  if public.production_material_sourcing_get(oid)->'rows' is distinct from draft->'rows' then raise exception 'Material readback failed'; end if;
  result:=public.production_lifecycle_advance(jsonb_build_object('actionKey',gen_random_uuid(),'orderId',oid,
    'expectedStage','REQUEST','target','COSTING'));
  if result->>'stage' is distinct from 'COSTING' then raise exception 'No transition'; end if;
  begin
    perform public.production_lifecycle_advance(jsonb_build_object('actionKey',gen_random_uuid(),'orderId',oid,
      'expectedStage','COSTING','target','RECEIVE'));
    raise exception 'Costing skipped';
  exception when others then if sqlerrm<>'PRICE_NOT_APPROVABLE' then raise; end if; end;
  begin
    perform public.order_entry_save_sample_once(payload||jsonb_build_object('actionKey',gen_random_uuid()));
    raise exception 'Order resaved outside Request';
  exception when others then if sqlerrm<>'ORDER_REQUEST_STAGE_REQUIRED' then raise; end if; end;
  reset role;
end $test$;
select 'REQUEST_OK' as result;
rollback;
