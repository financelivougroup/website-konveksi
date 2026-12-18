begin;
alter table public.production_orders disable trigger production_orders_code_apply;
insert into public.production_orders(id,product,brand,lifecycle_stage,material_sourcing) values
('test-receive-013','TEST','TEST','RECEIVE','[{"materialId":"Cloth","unit":"m","qtyPerPiece":1.5,"providedBy":"CLIENT"},{"materialId":"Zip","unit":"pcs","qtyPerPiece":1,"providedBy":"KONVEKSI"},{"materialId":"Tape","unit":"m","qtyPerPiece":2,"providedBy":"CLIENT","shippedQty":3,"shippedUnit":"roll"}]');
alter table public.production_orders enable trigger production_orders_code_apply;
insert into public.production_order_variations(id,production_order_id,planned_quantity) values(gen_random_uuid(),'test-receive-013',10);
select set_config('request.jwt.claim.sub',(select id::text from public.profiles where role='owner' limit 1),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('request.jwt.claim.sub'),'role','authenticated')::text,true);
set local role authenticated;
select set_config('test.receive',public.receive_form_link('test-receive-013')->>'token',true);
set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true),set_config('request.jwt.claim.sub','',true);
do $$
declare token text:=current_setting('test.receive'); oid text:='test-receive-013'; p jsonb; x jsonb; a jsonb; path text; payload jsonb;
begin
  p:=public.receive_form_public_get(token);
  assert jsonb_array_length(p->'materials')=2 and p#>>'{materials,0,target}'='15.0' and p#>>'{materials,1,unit}'='roll';
  begin perform public.receive_warehouse_queue(); raise exception 'anon allowed'; exception when insufficient_privilege then null; end;
  path:=oid||'/local-'||gen_random_uuid()||'.jpg';
  perform public.production_local_photo(p_path=>path,p_token=>token,p_data=>'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
  x:=jsonb_build_object('material','Cloth','qty',6,'unit','m','photoPath',path);
  payload:=jsonb_build_object('orderId',oid,'actionKey',gen_random_uuid(),'revision',0,'final',false,'picId','TEST','date','2026-12-18','lines',jsonb_build_array(x));
  begin perform public.receive_form_public_save(token,payload||'{"final":true}'); raise exception 'partial accepted'; exception when others then if sqlerrm<>'MATERIAL_NOT_RECEIVED' then raise; end if; end;
  begin perform public.receive_form_public_save(token,jsonb_set(payload,'{lines,0,material}','"Zip"')); raise exception 'non-client accepted'; exception when others then if sqlerrm<>'INVALID_INPUT: material' then raise; end if; end;
  begin perform public.receive_form_public_save(token,jsonb_set(payload,'{lines,0,photoPath}','"missing"')); raise exception 'bad photo'; exception when others then if sqlerrm<>'INVALID_PHOTO' then raise; end if; end;
  a:=public.receive_form_public_save(token,payload);
  assert public.receive_form_public_save(token,payload)=a;
  assert (public.receive_form_public_get(token)#>>'{materials,0,remaining}')::numeric=9;
  perform set_config('test.payload',payload::text,true);
end $$;
reset role;
select set_config('request.jwt.claim.sub',(select id::text from public.profiles where role='owner' limit 1),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('request.jwt.claim.sub'),'role','authenticated')::text,true);
set local role authenticated;
do $$
declare payload jsonb:=current_setting('test.payload')::jsonb; x jsonb:=payload#>'{lines,0}'; oid text:=payload->>'orderId';
 advance jsonb:=jsonb_build_object('actionKey',gen_random_uuid(),'orderId',oid,'target','PREPARE','expectedStage','RECEIVE');
begin
  begin perform public.production_lifecycle_advance(advance); raise exception 'premature'; exception when others then if sqlerrm<>'MATERIAL_NOT_RECEIVED' then raise; end if; end;
  perform public.receive_form_public_save(null,payload||jsonb_build_object('actionKey',gen_random_uuid(),'revision',1,'lines',jsonb_build_array(x||'{"qty":9}',x||'{"material":"Tape","qty":3,"unit":"roll"}')));
  begin perform public.production_lifecycle_advance(advance); raise exception 'unconfirmed'; exception when others then if sqlerrm<>'MATERIAL_NOT_RECEIVED' then raise; end if; end;
  assert (select count(*) from jsonb_array_elements(public.receive_warehouse_history()) h where h->>'orderId'=oid)=3;
  assert exists(select from jsonb_array_elements(public.receive_warehouse_queue()) q where q#>>'{order,id}'=oid and (q->>'complete')::boolean);
  perform public.receive_form_public_save(null,payload||jsonb_build_object('actionKey',gen_random_uuid(),'revision',2,'final',true,'lines','[]'::jsonb));
  assert public.production_lifecycle_advance(advance)->>'stage'='PREPARE';
end $$;
select 'RECEIVE_PASS' witness;
rollback;
