-- DEV MCP only, after migration in the same rollback transaction.
do $test$
declare
  po text := 'qr-dummy-'||gen_random_uuid();
  variation uuid := gen_random_uuid();
  price uuid := gen_random_uuid();
  issuer uuid;
  inventory uuid;
  old_po text;
  receipt jsonb;
  action_id uuid := gen_random_uuid();
  note_id uuid := gen_random_uuid();
  proof uuid := gen_random_uuid();
  today date := (now() at time zone 'Asia/Jakarta')::date;
  x record;
  piece uuid;
  station_name text;
  reservation uuid;
  photo text := 'data:image/jpeg;base64,' || replace(encode(decode('ffd8ff' || repeat('00',200) || 'ffd9','hex'),'base64'),E'\n','');
begin
  if current_database() <> 'konveksi_local' then raise exception 'DEV only'; end if;
  alter sequence public.production_lifecycle_events_id_seq restart with 9000000000;
  if has_function_privilege('anon','public.qr_operator_activate_batch(text,timestamptz)','EXECUTE')
     or has_function_privilege('authenticated','public.qr_operator_activate_batch(text,timestamptz)','EXECUTE')
     or has_function_privilege('service_role','public.qr_operator_activate_batch(text,timestamptz)','EXECUTE')
    then raise exception 'unexpected grants'; end if;
  select id into strict issuer from public.profiles u where role='owner' and
    (select count(distinct station) from public.qr_operator_station_grants where actor_id=u.id and station in ('sewing','finishing'))=2 limit 1;
  select id into strict inventory from public.profiles where role='inventory' limit 1;
  select b.order_id into strict old_po from public.qr_product_batches b join public.production_orders o on o.id=b.order_id
   where o.lifecycle_stage='PROGRESS' and public.qr_cutting_keys(public.qr_cutting_manifest(o.id))=public.qr_cutting_keys(b.cutting_manifest)
     and not exists(select from public.qr_operator_batch_approvals a where a.order_id=b.order_id)
   order by b.quantity limit 1;
  perform set_config('request.jwt.claim.sub',issuer::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',issuer,'role','authenticated')::text,true);
  set local role authenticated;
  perform public.qr_product_labels_issue(old_po);
  reset role;
  if exists(select from public.qr_operator_batch_approvals where order_id=old_po) then raise exception 'old reprint approved'; end if;
  insert into public.production_orders(id,product,brand,product_id,lifecycle_stage,status)
    select po,'DUMMY QR activation',o.brand,o.product_id,'CUTTING','PULLED' from public.production_orders o
      cross join lateral public.production_code_product(o.brand,o.product_id,null,current_date) n
      where n.p is not null limit 1;
  insert into public.production_order_prices(id,production_order_id,total_per_piece) values(price,po,8);
  insert into public.production_order_price_components(order_price_id,component_key,label,amount_per_piece)
    select price,k,k,1 from unnest(array['finishing','jahit','jasa_pasang_kancing','margin','material_basic','obras','operational','potong']) k;
  insert into public.production_order_variations(id,production_order_id,planned_quantity,quantity,color,size)
    values(variation,po,1,1,'Dummy','M');
  insert into public.work_orders(id,source_order_id,source_variation_id,prod_status,invoice_status,work_code)
    values(po,po,variation,'NEW','NONE',po);
  insert into public.cutting_records(id,work_order_id,planned_quantity,total_cutting,locked,input_at,execution_date,execution_pic,evidence_path)
    values(po,po,1,1,true,now(),current_date,'Dummy','dummy/qr-test/proof');
  begin
    perform set_config('request.jwt.claim.sub',inventory::text,true);
    perform set_config('request.jwt.claims',json_build_object('sub',inventory,'role','authenticated')::text,true);
    set local role authenticated;
    perform public.qr_product_labels_issue(po);
    perform set_config('request.jwt.claim.sub',issuer::text,true);
    perform set_config('request.jwt.claims',json_build_object('sub',issuer,'role','authenticated')::text,true);
    perform public.production_cutting_submit(po,action_id,null);
    perform public.qr_product_labels_issue(po);
    reset role;
    if not exists(select from public.qr_product_batches where order_id=po and not owner_activation_candidate)
      or exists(select from public.qr_operator_batch_approvals where order_id=po) then raise exception 'non-owner approved'; end if;
    raise exception sqlstate 'ZQ002';
  exception when sqlstate 'ZQ002' then null; end;
  begin
    set local role authenticated;
    perform public.production_cutting_submit(po,action_id,null);
    perform public.qr_product_labels_issue(po);
    reset role;
    if not exists(select from public.qr_operator_batch_approvals join public.qr_operator_enrolled_orders using(order_id) where order_id=po)
      then raise exception 'progress issue did not enroll'; end if;
    raise exception sqlstate 'ZQ002';
  exception when sqlstate 'ZQ002' then null; end;
  set local role authenticated;
  receipt := public.qr_product_labels_issue(po);
  reset role;
  if not exists(select from public.qr_product_batches where order_id=po and owner_activation_candidate)
    or exists(select from public.qr_operator_batch_approvals where order_id=po)
    or exists(select from public.qr_operator_enrolled_orders where order_id=po) then raise exception 'cutting candidate'; end if;
  begin
    select t.tailor_id tid,w.pic_penjahit who,d.design_key design,o.product,o.product_note,o.client_production_code
      into strict x from public.production_orders o join public.tailor_design_catalog d on d.oid=o.id
      cross join public.qr_tailor_identities t join public.register_penjahit w on w.id=t.tailor_id
      where o.id=po and w.status='Aktif' and w.posisi='Penjahit' and t.issued_at is not null limit 1;
    set local role authenticated;
    perform public.tailor_design_submit(jsonb_build_object('id',proof,'tailorId',x.tid,'designKey',x.design,
      'testDate',today,'qty',1,'photos',jsonb_build_array(photo)));
    perform public.tailor_design_review(jsonb_build_object('id',proof,'status','approved'));
    insert into public.planning_produksi(id,nama_penjahit,product,product_note,client_production_code,qty,bulan_target,status)
      values(-26001226,x.who,x.product,x.product_note,x.client_production_code,1,to_char(today,'YYYY-MM'),'approved');
    reset role;
    insert into public.sewing_records(id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan,input_by,input_at)
      values(po,po,po,x.who,1,today,issuer::text,now());
    set local role authenticated;
    perform public.production_cutting_submit(po,action_id,null);
    reset role;
    if exists(select from public.qr_operator_batch_approvals where order_id=po) then raise exception 'manual order enrolled'; end if;
    update public.production_orders set product=product where id=po;
    raise exception sqlstate 'ZQ002';
  exception when sqlstate 'ZQ002' then null; end;
  begin
    update public.work_orders set work_code=null where id=po;
    set local role authenticated;
    perform public.production_cutting_submit(po,action_id,null);
    reset role;
    if exists(select from public.qr_operator_batch_approvals where order_id=po) then raise exception 'missing work code enrolled'; end if;
    raise exception sqlstate 'ZQ002';
  exception when sqlstate 'ZQ002' then null; end;
  begin
    update public.cutting_records set total_cutting=2 where work_order_id=po;
    set local role authenticated;
    perform public.production_cutting_submit(po,action_id,null);
    reset role;
    if exists(select from public.qr_operator_batch_approvals where order_id=po) then raise exception 'changed manifest enrolled'; end if;
    raise exception sqlstate 'ZQ002';
  exception when sqlstate 'ZQ002' then null; end;
  begin
    update public.app_settings set value='false'::jsonb where key='qr_operator_activation_ready';
    set local role authenticated;
    perform public.production_cutting_submit(po,action_id,null);
    reset role;
    if exists(select from public.qr_operator_batch_approvals where order_id=po) then raise exception 'hold bypassed'; end if;
    raise exception sqlstate 'ZQ002';
  exception when sqlstate 'ZQ002' then null; end;
  -- The Owner's recorded intent survives handoff to the Cutting writer.
  perform set_config('request.jwt.claim.sub',inventory::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',inventory,'role','authenticated')::text,true);
  set local role authenticated;
  perform public.production_cutting_submit(po,action_id,null);
  perform public.production_cutting_submit(po,action_id,null);
  perform set_config('request.jwt.claim.sub',issuer::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',issuer,'role','authenticated')::text,true);
  if public.qr_product_labels_issue(po) is distinct from receipt then raise exception 'reprint changed'; end if;
  if public.production_lifecycle_states()->>po is distinct from 'PROGRESS' then raise exception 'not progress'; end if;
  reset role;
  if (select count(*) from public.production_lifecycle_events where order_id=po)<>1
    or not exists(select from public.qr_operator_batch_approvals join public.qr_operator_enrolled_orders using(order_id)
      where order_id=po and batch_issued_at=(receipt->>'issuedAt')::timestamptz) then raise exception 'activation retry'; end if;
  begin
    update public.production_orders set product=product where id=po;
    raise exception 'manual edit allowed';
  exception when insufficient_privilege then if sqlerrm <> 'QR_ENROLLED_WRITE_DENIED' then raise; end if; end;
  select token into strict piece from public.qr_product_pieces where order_id=po;
  select t.token sticker,t.tailor_id tid,w.pic_penjahit who,d.design_key design,o.product,o.product_note,o.client_production_code,f.id pic
    into strict x from public.production_orders o join public.tailor_design_catalog d on d.oid=o.id
    cross join public.qr_tailor_identities t join public.register_penjahit w on w.id=t.tailor_id
    cross join public.register_penjahit f where o.id=po and w.status='Aktif' and w.posisi='Penjahit' and t.issued_at is not null
    and f.status='Aktif' and f.posisi='Finishing' limit 1;
  set local role authenticated;
  perform public.tailor_design_submit(jsonb_build_object('id',proof,'tailorId',x.tid,'designKey',x.design,
    'testDate',today,'qty',1,'photos',jsonb_build_array(photo)));
  perform public.tailor_design_review(jsonb_build_object('id',proof,'status','approved'));
  insert into public.planning_produksi(id,nama_penjahit,product,product_note,client_production_code,qty,bulan_target,status)
    values(-26001226,x.who,x.product,x.product_note,x.client_production_code,1,to_char(today,'YYYY-MM'),'approved');
  foreach station_name in array array['sewing','finishing'] loop
    reservation := (public.qr_operator_reserve_video(station_name,piece,x.sticker,case when station_name='finishing' then x.pic end,'video/mp4',3)->>'reservationId')::uuid;
    reset role;
    -- Synthetic Worker attestation in rollback only; activation never uses service_role.
    set local role service_role;
    perform public.qr_evidence_video_attest(issuer,reservation,'qr-evidence-video/v1/'||reservation||'.mp4','video/mp4',3,'fx',repeat('a',64));
    reset role;
    set local role authenticated;
    perform public.qr_operator_finalize(reservation);
  end loop;
  if public.production_lifecycle_states()->>po is distinct from 'DELIVERY' then raise exception 'not delivery'; end if;
  perform public.delivery_create(jsonb_build_object('id',note_id,'date',today,'bookedBy','CLIENT','address','Dummy',
    'lines',jsonb_build_array(jsonb_build_object('woId',po,'qty',1))));
  perform public.delivery_dispatch(note_id,'CLIENT',today,'Dummy',null,null);
  perform public.delivery_close(po,null);
  if public.production_lifecycle_states()->>po is distinct from 'COMPLETED' then raise exception 'not completed'; end if;
  reset role;
  set constraints all immediate;
  raise exception sqlstate 'ZQ001';
exception when sqlstate 'ZQ001' then null;
end $test$;
