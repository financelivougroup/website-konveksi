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

  perform public.sampling_validate_sourced_lines('[{"id":"a","materialId":"Katun","quantity":null,"category":"FABRIC","unit":"m"}]','CLIENT');
  update public.sampling_bom_revisions set lines='[{"id":"a","materialId":"Katun","quantity":null,"category":"FABRIC","unit":"m"}]' where attempt_id=(payload#>>'{selection,attemptId}')::uuid;
  set local role authenticated;
  detail:=public.order_entry_save_sample_once(payload);
  oid:=detail->>'id';
  if public.production_lifecycle_states()->>oid is distinct from 'REQUEST' then raise exception 'not request'; end if;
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
  payload:=jsonb_set(payload,'{order,id}',to_jsonb(oid));
  begin
    perform public.order_entry_save_sample_once(payload||jsonb_build_object('actionKey',gen_random_uuid()));
    raise exception 'Order resaved outside Request';
  exception when others then if sqlerrm<>'ORDER_REQUEST_STAGE_REQUIRED' then raise; end if; end;
  reset role;
end $test$;
select 'REQUEST_OK' as result;
rollback;