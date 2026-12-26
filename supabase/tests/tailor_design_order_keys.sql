-- Local only, run immediately after the migration in the runner's rollback transaction.
do $test$
declare
  vk text; x record; a record; v2 record; k text; sk text; listed jsonb; proof uuid:=gen_random_uuid();
  day date:=(now() at time zone 'Asia/Jakarta')::date; pid bigint:=-843022;
  report text:=gen_random_uuid()::text;
begin
  if current_database()<>'konveksi_local' then raise exception 'Local only'; end if;
  if has_table_privilege('authenticated','public.tailor_design_order_keys','select')
     or has_function_privilege('anon','public.tailor_design_legacy_parts(text)','execute')
     or has_function_privilege('authenticated','public.tailor_design_permitted(integer,text)','execute')
  then raise exception 'unexpected access'; end if;
  select p.id actor,t.tailor_id tid,t.token sticker,r.pic_penjahit who,q.token piece,w.id wo,w.work_code,
         d.oid,d.code,d.raw_code,d.product,d.design_key,o.product_id,o.brand,l.sample_code
  into strict x from public.profiles p join public.qr_operator_station_grants g on g.actor_id=p.id and g.station='sewing'
  cross join public.qr_tailor_identities t join public.register_penjahit r on r.id=t.tailor_id
  cross join public.qr_product_pieces q join public.work_orders w on w.id=q.work_order_id
  join public.cutting_records c on c.work_order_id=w.id join public.production_orders o on o.id=q.order_id
  join public.tailor_design_catalog d on d.oid=o.id
  join public.register_client client on client.nama_client=o.brand
  join public.design_product_links l on l.client_id=client.id and l.product_id=o.product_id
  where p.role='owner' and t.issued_at is not null and r.status='Aktif' and r.posisi='Penjahit'
    and exists(select from public.sampling_requests sr join public.sampling_attempts sa on sa.request_id=sr.id
      where sr.client_id=client.id and public.design_code(sr.sample_code)=l.sample_code and sa.design_version=2)
    and exists(select from public.tailor_design_catalog sibling where sibling.oid<>d.oid and sibling.design_key=d.design_key) and d.design_key like 'legacy:%'
    and c.total_cutting>coalesce((select sum(qty_selesai) from public.sewing_records where work_order_id=w.id),0)
  order by t.tailor_id,q.token limit 1;
  k:=x.design_key;
  select s.id,s.request_id into strict a from public.sampling_attempts s join public.sampling_requests r on r.id=s.request_id
    join public.register_client c on c.id=r.client_id where c.nama_client=x.brand and s.design_version=1 and public.design_code(r.sample_code)=x.sample_code
      and exists(select from public.sampling_requests sr join public.sampling_attempts sa on sa.request_id=sr.id
        where sr.client_id=r.client_id and sr.id<>r.id and public.design_code(sr.sample_code)=x.sample_code and sa.design_version=2) limit 1;
  select s.id,s.request_id into strict v2 from public.sampling_attempts s join public.sampling_requests r on r.id=s.request_id
    join public.register_client c on c.id=r.client_id where c.nama_client=x.brand and s.design_version=2 and public.design_code(r.sample_code)=x.sample_code and r.id<>a.request_id limit 1;
  vk:='sample:'||v2.request_id||':v2';
  sk:='sample:'||a.request_id||':v1';
  perform set_config('request.jwt.claim.sub',x.actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',x.actor,'role','authenticated')::text,true);
  insert into public.tailor_design_tests(id,tailor_id,tailor,design_key,product,brand,version,test_date,qty,note,submitted_by,photos)
    values(proof,x.tid,x.who,k,x.product,x.brand,1,day,1,'',x.actor,array['fixture']);
  set local role authenticated;
  perform public.tailor_design_review(jsonb_build_object('id',proof,'status','approved'));
  insert into public.planning_produksi(id,nama_penjahit,product,product_note,qty,bulan_target,status)
    values(pid,x.who,x.product,x.code,1,to_char(day,'YYYY-MM'),'approved');
  reset role;
  -- The dev copy has issued legacy pieces but no corresponding sampled PO.
  -- Simulate the later catalog snapshot without editing any locked BOM or
  -- bypassing its triggers. Leave source joins, versions and ownership intact.
  create table public.test_sample_link(id text primary key,snapshot jsonb);
  execute 'create or replace view public.tailor_design_catalog with (security_invoker=true) as ' ||
    replace(pg_get_viewdef('public.tailor_design_catalog'::regclass,true),'o.sampling_bom_snapshot',
      'coalesce((select f.snapshot from public.test_sample_link f where f.id=o.id),o.sampling_bom_snapshot)');
  insert into public.test_sample_link values(x.oid,jsonb_build_object('source',jsonb_build_object('requestId',a.request_id,'attemptId',a.id)));
  set local role authenticated;
  listed:=public.tailor_design_list();
  if listed->'orderDesignKeys'->x.oid->>0 is distinct from sk
     or not coalesce(listed->'orderDesignKeys'->x.code ? k,false)
     or not coalesce(listed->'orderDesignKeys'->x.raw_code ? k,false)
     or listed#>>'{records,0,designKey}' is distinct from k then raise exception 'aliases/history'; end if;
  update public.planning_produksi set qty=2 where id=pid;
  if (select approved_design_key from public.planning_produksi where id=pid) is distinct from k then raise exception 'frozen'; end if;
  if public.qr_operator_pair('sewing',x.piece,x.sticker,null)->>'orderId' is distinct from x.oid then raise exception 'old QR'; end if;
  update public.planning_produksi set status='draft' where id=pid;
  reset role;
  if public.tailor_design_permitted(x.tid,x.oid) then raise exception 'draft'; end if;
  set local role authenticated;
  update public.planning_produksi set status='approved' where id=pid;
  if (select approved_design_key from public.planning_produksi where id=pid) is distinct from sk then raise exception 'new ACC'; end if;
  if public.qr_operator_pair('sewing',x.piece,x.sticker,null)->>'orderId' is distinct from x.oid then raise exception 'new QR'; end if;
  insert into public.sewing_records(id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan,input_by,input_at)
    values(report,x.wo,x.work_code,x.who,1,day,x.actor::text,now());
  reset role;
  if not exists(select from public.sewing_records where id=report) then raise exception 'manual'; end if;
  if not exists(select from public.tailor_design_order_keys where oid<>x.oid and design_key=k and sk=any(keys)) then raise exception 'reverse'; end if;
  -- A different tailor with only the sample proof may plan a legacy PO.
  declare other record; legacy record;
  begin
    select id,pic_penjahit into strict other from public.register_penjahit
      where id<>x.tid and status='Aktif' and posisi='Penjahit' limit 1;
    select oid,code,product into strict legacy from public.tailor_design_catalog where design_key=k limit 1;
    insert into public.tailor_design_tests(id,tailor_id,tailor,design_key,product,brand,version,test_date,qty,note,submitted_by,photos,status)
      values(gen_random_uuid(),other.id,other.pic_penjahit,sk,x.product,x.brand,1,day,1,'',x.actor,array['fixture'],'approved');
    insert into public.planning_produksi(id,nama_penjahit,product,product_note,qty,bulan_target,status)
      values(pid-1,other.pic_penjahit,legacy.product,legacy.code,1,to_char(day,'YYYY-MM'),'approved');
    if not public.tailor_design_permitted(other.id,legacy.oid) or public.tailor_design_permitted(other.id,x.oid)
       or public.tailor_design_permitted(x.tid,legacy.oid) then raise exception 'reverse or wrong PO'; end if;
    update public.planning_produksi set status='draft' where id=pid-1;
  end;
  update public.production_orders set product='Renamed' where id=x.oid;
  if not public.tailor_design_permitted(x.tid,x.oid) then raise exception 'renamed'; end if;
  update public.production_orders set product=x.product,product_id='other' where id=x.oid;
  if public.tailor_design_permitted(x.tid,x.oid) then raise exception 'same name'; end if;
  update public.production_orders set product_id=null where id=x.oid;
  if public.tailor_design_permitted(x.tid,x.oid) then raise exception 'blank ID'; end if;
  update public.production_orders set product_id=x.product_id,brand=(select nama_client from public.register_client where nama_client<>x.brand limit 1) where id=x.oid;
  if public.tailor_design_permitted(x.tid,x.oid) then raise exception 'borrowed'; end if;
  update public.production_orders set brand=x.brand where id=x.oid;
  update public.test_sample_link set snapshot=jsonb_build_object('source',jsonb_build_object('requestId',v2.request_id,'attemptId',v2.id)) where id=x.oid;
  listed:=public.tailor_design_list();
  if listed->'orderDesignKeys'->x.oid->>0 is distinct from vk
     or not coalesce(listed->'orderDesignKeys'->x.code ?& array[k,sk],false)
     or not public.tailor_design_permitted(x.tid,x.oid) then raise exception 'v2 aliases'; end if;
  set local role authenticated;
  update public.planning_produksi set qty=3 where id=pid;
  if (select approved_design_key from public.planning_produksi where id=pid) is distinct from sk then raise exception 'v1 frozen'; end if;
  update public.planning_produksi set status='draft' where id=pid;
  update public.planning_produksi set status='approved' where id=pid;
  if (select approved_design_key from public.planning_produksi where id=pid) is distinct from vk then raise exception 'v2 ACC'; end if;
  if public.qr_operator_pair('sewing',x.piece,x.sticker,null)->>'orderId' is distinct from x.oid then raise exception 'v2 QR'; end if;
  reset role;
  -- Sample-only evidence, distinct batches and versions; no matching by name.
  declare other record; sibling record; next_month text:=to_char(day+interval '1 month','YYYY-MM');
  begin
    select tailor_id tid,tailor who into strict other from public.tailor_design_tests where design_key=sk;
    select oid,code,product into strict sibling from public.tailor_design_catalog where design_key=k limit 1;
    insert into public.test_sample_link values(sibling.oid,jsonb_build_object('source',jsonb_build_object('requestId',a.request_id,'attemptId',a.id)));
    -- No register link: two independent sampled orders still qualify by SKU.
    delete from public.design_product_links where product_id=x.product_id and sample_code=x.sample_code
      and client_id=(select id from public.register_client where nama_client=x.brand);
    set local role authenticated;
    insert into public.planning_produksi(id,nama_penjahit,product,product_note,qty,bulan_target,status)
      values(pid-2,other.who,x.product,x.code,1,next_month,'approved');
    reset role;
    if public.tailor_design_permitted(other.tid,x.oid) then raise exception 'wrong month'; end if;
    begin
      update public.planning_produksi set bulan_target=to_char(day,'YYYY-MM') where id=pid-2;
      raise exception 'changed month';
    exception when others then if sqlerrm<>'TAILOR_REAPPROVAL_REQUIRED' then raise; end if; end;
    update public.planning_produksi set status='draft',bulan_target=to_char(day,'YYYY-MM') where id=pid-2;
    update public.planning_produksi set status='approved' where id=pid-2;
    if not public.tailor_design_permitted(other.tid,x.oid) or public.tailor_design_permitted(other.tid,sibling.oid)
       then raise exception 'sample v1 to v2 or wrong PO'; end if;
    update public.planning_produksi set status='draft' where id=pid-2;
    update public.production_orders set product_id='OTHER-SKU' where id=sibling.oid;
    if exists(select from public.tailor_design_order_keys where oid=x.oid and sk=any(keys)) then raise exception 'other SKU'; end if;
    update public.production_orders set product_id=x.product_id where id=sibling.oid;
    delete from public.test_sample_link where id=sibling.oid;
    insert into public.design_product_links(id,client_id,product_id,sample_code)
      select -843022,id,x.product_id,x.sample_code from public.register_client where nama_client=x.brand;
    if not exists(select from public.tailor_design_order_keys where oid=sibling.oid and sk=any(keys))
       then raise exception 'register link without sampled PO'; end if;
    begin
      update public.planning_produksi set product='Wrong product',status='approved' where id=pid-2;
      raise exception 'wrong product';
    exception when others then if sqlerrm<>'TAILOR_ORDER_INVALID' then raise; end if; end;
  end;
  -- A draft still blocks both execution paths despite the product qualification.
  update public.planning_produksi set status='draft' where id=pid;
  if public.qr_operator_target(x.actor,'sewing',x.piece,x.sticker,null) is not null then raise exception 'v2 QR'; end if;
  begin
    insert into public.sewing_records(id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan,input_by,input_at)
      values(gen_random_uuid()::text,x.wo,x.work_code,x.who,1,day,x.actor::text,now());
    raise exception 'v2 manual';
  exception when insufficient_privilege then if sqlerrm not like 'Penjahit belum%' then raise; end if; end;
  update public.planning_produksi set status='approved' where id=pid;
  -- Orphaned legacy snapshots still work when all matching POs have migrated.
  insert into public.test_sample_link
    select oid,jsonb_build_object('source',jsonb_build_object('requestId',a.request_id,'attemptId',a.id))
    from public.tailor_design_catalog where design_key=k;
  update public.test_sample_link set snapshot=jsonb_build_object('source',jsonb_build_object('requestId',a.request_id,'attemptId',a.id)) where id=x.oid;
  if exists(select from public.tailor_design_catalog where design_key=k)
     or not public.tailor_design_permitted(x.tid,x.oid) then raise exception 'orphaned legacy'; end if;
  set constraints all immediate;
  raise exception using errcode='Z1001',message='rollback fixtures';
exception when sqlstate 'Z1001' then null;
end $test$;
select 'TAILOR_ORDER_KEYS_OK' result;