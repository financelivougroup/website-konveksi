-- Local only, run immediately after the migration in the runner's rollback transaction.
do $test$
declare
  x record; a record; v2 record; k text; sk text; listed jsonb; proof uuid:=gen_random_uuid();
  day date:=(now() at time zone 'Asia/Jakarta')::date; pid bigint:=-843022;
  report text:=gen_random_uuid()::text;
begin
  if current_database()<>'konveksi_local' then raise exception 'Local only'; end if;
  if has_table_privilege('authenticated','public.tailor_design_order_keys','select')
     or has_function_privilege('anon','public.tailor_design_legacy_parts(text)','execute')
     or has_function_privilege('authenticated','public.tailor_design_permitted(integer,text)','execute')
  then raise exception 'unexpected access'; end if;
  select p.id actor,t.tailor_id tid,t.token sticker,r.pic_penjahit who,q.token piece,w.id wo,w.work_code,
         d.oid,d.code,d.raw_code,d.product,d.design_key,o.product_id,o.brand
  into strict x from public.profiles p join public.qr_operator_station_grants g on g.actor_id=p.id and g.station='sewing'
  cross join public.qr_tailor_identities t join public.register_penjahit r on r.id=t.tailor_id
  cross join public.qr_product_pieces q join public.work_orders w on w.id=q.work_order_id
  join public.cutting_records c on c.work_order_id=w.id join public.production_orders o on o.id=q.order_id
  join public.tailor_design_catalog d on d.oid=o.id
  where p.role='owner' and t.issued_at is not null and r.status='Aktif' and r.posisi='Penjahit'
    and o.brand='Livou' and o.product_id='LVU-PNT-02' and d.design_key like 'legacy:%'
    and c.total_cutting>coalesce((select sum(qty_selesai) from public.sewing_records where work_order_id=w.id),0)
  order by t.tailor_id=3 desc,q.token limit 1;
  k:=x.design_key;
  select s.id,s.request_id into strict a from public.sampling_attempts s join public.sampling_requests r on r.id=s.request_id
    join public.register_client c on c.id=r.client_id where c.nama_client=x.brand and s.design_version=1 and r.id='c2c790db-db2c-501c-9987-2790ab4620e7' limit 1;
  select s.id,s.request_id into strict v2 from public.sampling_attempts s join public.sampling_requests r on r.id=s.request_id
    join public.register_client c on c.id=r.client_id where c.nama_client=x.brand and s.design_version=2 limit 1;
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
  update public.production_orders set product_id=x.product_id,brand='Cassca' where id=x.oid;
  if public.tailor_design_permitted(x.tid,x.oid) then raise exception 'borrowed'; end if;
  update public.production_orders set brand=x.brand where id=x.oid;
  update public.test_sample_link set snapshot=jsonb_build_object('source',jsonb_build_object('requestId',v2.request_id,'attemptId',v2.id)) where id=x.oid;
  if exists(select from public.tailor_design_order_keys where oid=x.oid and k=any(keys)) then raise exception 'v2'; end if;
  begin
    update public.planning_produksi set status='draft' where id=pid;
    update public.planning_produksi set status='approved' where id=pid;
    raise exception 'v2 approved';
  exception when others then if sqlerrm<>'TAILOR_DESIGN_REQUIRED' then raise; end if; end;
  if public.qr_operator_target(x.actor,'sewing',x.piece,x.sticker,null) is not null then raise exception 'v2 QR'; end if;
  begin
    insert into public.sewing_records(id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan,input_by,input_at)
      values(gen_random_uuid()::text,x.wo,x.work_code,x.who,1,day,x.actor::text,now());
    raise exception 'v2 manual';
  exception when insufficient_privilege then if sqlerrm not like 'Penjahit belum%' then raise; end if; end;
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
