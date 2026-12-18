-- Use a matching local confirmed sample without modifying it or advancing any stage.
begin;
do $test$
declare
  actor uuid; payload jsonb; detail jsonb; oid text; reopened jsonb; brand text; k text; refs jsonb;
begin
  if current_database() <> 'konveksi_local' then raise exception 'local only'; end if;
  select id into strict actor from public.profiles where role='owner' order by id limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  select jsonb_build_object('actionKey',gen_random_uuid(),'selection',jsonb_build_object(
    'clientId',s.client_id::text,'requestId',s.id,'attemptId',a.id,'bomRevision',b.revision),
    'order',jsonb_build_object('id',null,'brand',c.nama_client,'product',s.product,
      'productId','  ','productionCode','stale preview','clientProductionCode','', 'components','[]'::jsonb,
      'variations','[{"color":"Black","size":"M","plannedQuantity":3}]'::jsonb))
  into strict payload from public.sampling_requests s join public.register_client c on c.id=s.client_id
    join public.sampling_attempts a on a.id=s.active_attempt_id
    join lateral (select * from public.sampling_bom_revisions where attempt_id=a.id order by revision desc limit 1) b on true
  where c.nama_client='Jojocara' and s.stage='COMPLETED' and a.stage='COMPLETED'
    and a.decision->>'value'='APPROVED' and b.confirmation is not null order by s.created_at desc limit 1;
  set local role authenticated;
  detail:=public.order_entry_save_sample_once(payload);
  oid:=detail->>'id';
  reopened:=public.order_entry_get(oid);
  if reopened is distinct from detail or public.order_entry_save_sample_once(payload) is distinct from detail
    or not (reopened @> '{"productId":null,"clientProductionCode":null}')
    or (reopened->>'productionCode') not like 'PO/%'
    or reopened#>>'{variations,0,variationId}' is distinct from (reopened->>'productionCode')||'-BLK-M'
    or not starts_with(reopened#>>'{variations,0,workCode}',(reopened->>'productionCode')||' | ')
    or not exists(select from jsonb_array_elements(public.order_entry_list()) j
      where j->>'id'=oid and j @> '{"productId":null,"clientProductionCode":null}')
    then raise exception 'Invalid optional identity %',oid; end if;
  detail:=public.order_entry_save(oid,reopened->>'productionCode','','',reopened->>'product','Jojocara',
    jsonb_set(payload#>'{order,variations}','{0,id}',reopened#>'{variations,0,id}'),'[]',actor::text);
  if detail->>'id' is distinct from oid then raise exception 'Re-save failed'; end if;
  foreach brand in array array[' Livou ','CASSCA'] loop
    foreach k in array array['productId','clientProductionCode'] loop
      refs:=jsonb_build_object('productId','SKU','clientProductionCode','REF',k,'  ');
      begin
        perform public.order_entry_save(null,'preview',refs->>'clientProductionCode',refs->>'productId',
          'Test',brand,payload#>'{order,variations}','[]',actor::text);
        raise exception 'Missing % accepted',k;
      exception when sqlstate '22023' then if sqlerrm not like '%Livou%' then raise; end if; end;
    end loop;
  end loop;
  reset role;
  if not exists(select from public.production_orders where id=oid and sampling_bom_snapshot->'source'=payload->'selection')
    then raise exception 'Lost sample'; end if;
end $test$;
select 'OPTIONAL_IDENTITY_OK' as result;
rollback;
