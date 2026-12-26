-- DEV only. Caller must roll back the migration and this test together.
-- Use an issued, not-yet-approved batch; never remove an existing approval for a fixture.
do $test$
declare
  x record;
  proof uuid := gen_random_uuid();
  approval uuid;
  pair jsonb;
  photo text := 'data:image/jpeg;base64,' || replace(encode(decode('ffd8ff' || repeat('00',200) || 'ffd9','hex'),'base64'),E'\n','');
begin
  if current_database() <> 'konveksi_local' then raise exception 'DEV only'; end if;
  select u.id actor, p.token piece, t.token sticker, t.tailor_id tid, w.pic_penjahit who,
         b.order_id oid, b.issued_at issued, d.design_key design, o.product, o.product_note, o.client_production_code
    into strict x
    from public.qr_product_batches b
    join public.qr_product_pieces p using(order_id)
    join public.production_orders o on o.id=b.order_id
    join public.tailor_design_catalog d on d.oid=o.id
    cross join public.qr_tailor_identities t
    join public.register_penjahit w on w.id=t.tailor_id
    cross join public.profiles u
    join public.qr_operator_station_grants g on g.actor_id=u.id and g.station='sewing'
   where u.role='owner' and w.status='Aktif' and w.posisi='Penjahit' and t.issued_at is not null
     and not exists(select from public.qr_operator_batch_approvals a where a.order_id=b.order_id)
     and not exists(select from public.qr_operator_enrolled_orders e where e.order_id=b.order_id)
     and o.lifecycle_stage in ('CUTTING','PROGRESS') and public.production_order_price_is_complete(o.id)
     and public.qr_cutting_keys(public.qr_cutting_manifest(o.id))=public.qr_cutting_keys(b.cutting_manifest)
   order by b.issued_at desc,p.serial_no,t.tailor_id,u.id limit 1;
  perform set_config('request.jwt.claim.sub',x.actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',x.actor,'role','authenticated')::text,true);
  set local role authenticated;
  begin
    insert into public.qr_operator_batch_approvals(order_id,batch_issued_at) values(x.oid,x.issued);
    raise exception 'operator may not approve directly';
  exception when insufficient_privilege then null; end;
  begin
    perform public.qr_operator_pair('sewing',x.piece,x.sticker,null);
    raise exception 'missing qualification accepted';
  exception when insufficient_privilege then if sqlerrm <> 'QR_PAIR_DENIED' then raise; end if; end;
  perform public.tailor_design_submit(jsonb_build_object('id',proof,'tailorId',x.tid,'designKey',x.design,
    'testDate',(now() at time zone 'Asia/Jakarta')::date,'qty',1,'photos',jsonb_build_array(photo)));
  perform public.tailor_design_review(jsonb_build_object('id',proof,'status','approved'));
  insert into public.planning_produksi(id,nama_penjahit,product,product_note,client_production_code,qty,bulan_target,status)
    values(-26001226,x.who,x.product,x.product_note,x.client_production_code,1,to_char(now() at time zone 'Asia/Jakarta','YYYY-MM'),'approved');
  begin
    perform public.qr_operator_pair('sewing',x.piece,x.sticker,null);
    raise exception 'unapproved pair accepted';
  exception when insufficient_privilege then if sqlerrm <> 'QR_BATCH_APPROVAL_REQUIRED' then raise; end if; end;
  begin
    perform public.qr_operator_reserve_video('sewing',x.piece,x.sticker,null,'video/webm',100);
    raise exception 'unapproved reserve accepted';
  exception when insufficient_privilege then if sqlerrm <> 'QR_BATCH_APPROVAL_REQUIRED' then raise; end if; end;
  reset role;
  -- Privileged approval write used by the operator finalization rehearsals. Trigger stays enabled.
  begin
    insert into public.qr_operator_batch_approvals(order_id,batch_issued_at) values(x.oid,x.issued-interval '1 second');
    raise exception 'stale batch accepted';
  exception when raise_exception then if sqlerrm <> 'QR_BATCH_NOT_ENROLLABLE' then raise; end if; end;
  if exists(select from public.qr_operator_enrolled_orders where order_id=x.oid)
    or exists(select from public.qr_operator_video_reservations where product_token=x.piece)
    or exists(select from public.qr_operator_batch_approvals where order_id=x.oid)
  then raise exception 'unexpected side effect'; end if;
  insert into public.qr_operator_batch_approvals(order_id,batch_issued_at) values(x.oid,x.issued) returning approval_id into strict approval;
  if not exists(select from public.qr_operator_enrolled_orders where order_id=x.oid) then raise exception 'missing enrollment'; end if;
  set local role authenticated;
  pair := public.qr_operator_pair('sewing',x.piece,x.sticker,null);
  if pair->>'orderId' is distinct from x.oid or pair ? 'approvalId' then raise exception 'pair contract'; end if;
  perform public.qr_operator_reserve_video('sewing',x.piece,x.sticker,null,'video/webm',100);
  perform public.qr_operator_reserve_video('sewing',x.piece,x.sticker,null,'video/webm',100);
  reset role;
  if (select count(*) from public.qr_operator_video_reservations where product_token=x.piece and approval_id=approval and is_current) <> 1
  then raise exception 'reservation approval or retry mismatch'; end if;
  set constraints all immediate;
  -- Undo even if a developer accidentally runs only this block in autocommit.
  raise exception using errcode='ZQ001', message='QR_REHEARSAL_COMPLETE';
exception when sqlstate 'ZQ001' then
  if sqlerrm <> 'QR_REHEARSAL_COMPLETE' then raise; end if;
end
$test$;
