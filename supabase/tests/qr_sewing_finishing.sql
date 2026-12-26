-- DEV only. Caller must roll back the migration and this test together.
-- Exercise a fresh enrollment and an already approved, unenrolled batch. No external uploads.
do $test$
declare
  x record; legacy boolean;
  proof uuid;
  approval uuid;
  pair jsonb; fin integer; pic integer; other_tailor uuid;
  station_name text; rid uuid; upload jsonb; receipt jsonb;
  photo text := 'data:image/jpeg;base64,' || replace(encode(decode('ffd8ff' || repeat('00',200) || 'ffd9','hex'),'base64'),E'\n','');
begin
  if current_database() <> 'konveksi_local' then raise exception 'DEV only'; end if;
  foreach legacy in array array[false,true] loop
    proof := gen_random_uuid();
    pic := null;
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
       and legacy = exists(select from public.qr_operator_batch_approvals a where a.order_id=b.order_id and a.batch_issued_at=b.issued_at)
       and not exists(select from public.qr_operator_enrolled_orders e where e.order_id=b.order_id)
       and ((not legacy and o.lifecycle_stage in ('CUTTING','PROGRESS') and public.production_order_price_is_complete(o.id)
         and public.qr_cutting_keys(public.qr_cutting_manifest(o.id))=public.qr_cutting_keys(b.cutting_manifest))
         or (legacy and exists(select from public.work_orders wo where wo.id=p.work_order_id and wo.work_code is not null)
           and (select sum(total_cutting) from public.cutting_records where work_order_id=p.work_order_id)>
               coalesce((select sum(qty_selesai) from public.sewing_records where work_order_id=p.work_order_id),0)))
     order by b.issued_at desc,p.serial_no,t.tailor_id,u.id limit 1;
    perform set_config('request.jwt.claim.sub',x.actor::text,true);
    perform set_config('request.jwt.claims',json_build_object('sub',x.actor,'role','authenticated')::text,true);
    set local role authenticated;
    perform public.tailor_design_submit(jsonb_build_object('id',proof,'tailorId',x.tid,'designKey',x.design,
      'testDate',(now() at time zone 'Asia/Jakarta')::date,'qty',1,'photos',jsonb_build_array(photo)));
    perform public.tailor_design_review(jsonb_build_object('id',proof,'status','approved'));
    insert into public.planning_produksi(id,nama_penjahit,product,product_note,client_production_code,qty,bulan_target,status)
      values(case when legacy then -26001227 else -26001226 end,x.who,x.product,x.product_note,x.client_production_code,1,to_char(now() at time zone 'Asia/Jakarta','YYYY-MM'),'approved');
    reset role;
    if legacy then
      select approval_id into strict approval from public.qr_operator_batch_approvals where order_id=x.oid and batch_issued_at=x.issued;
    else
      insert into public.qr_operator_batch_approvals(order_id,batch_issued_at) values(x.oid,x.issued) returning approval_id into strict approval;
      if not exists (select from public.qr_operator_enrolled_orders where order_id=x.oid) then raise exception 'missing enrollment'; end if;
    end if;
    select id into strict fin from public.register_penjahit where lower(btrim(posisi))='finishing' and lower(btrim(status))='aktif' and id<>x.tid order by id limit 1;
    select token into strict other_tailor from public.qr_tailor_identities where tailor_id<>x.tid and issued_at is not null limit 1;
    set local role authenticated;
    begin
      perform public.qr_operator_pair('finishing',x.piece,x.sticker,fin);
      raise exception 'Finishing accepted before Sewing';
    exception when insufficient_privilege then if sqlerrm <> 'QR_PAIR_DENIED' then raise; end if; end;
    foreach station_name in array array['sewing','finishing'] loop
      if station_name='finishing' then
        pic := fin;
        begin
          perform public.qr_operator_pair('finishing',x.piece,other_tailor,pic);
          raise exception 'Different tailor accepted';
        exception when insufficient_privilege then if sqlerrm <> 'QR_PAIR_DENIED' then raise; end if; end;
        begin
          perform public.qr_operator_pair('finishing',x.piece,x.sticker,x.tid);
          raise exception 'Tailor as finishing PIC accepted';
        exception when insufficient_privilege then if sqlerrm <> 'QR_PAIR_DENIED' then raise; end if; end;
        begin
          perform public.qr_operator_reserve_video('kancing',x.piece,x.sticker,fin,'video/webm',100);
          raise exception 'Kancing accepted';
        exception when insufficient_privilege then if sqlerrm <> 'QR_PAIR_DENIED' then raise; end if; end;
      end if;
      pair := public.qr_operator_pair(station_name,x.piece,x.sticker,pic);
      if pair->>'stage' is distinct from station_name then raise exception 'pair stage mismatch'; end if;
      rid := (public.qr_operator_reserve_video(station_name,x.piece,x.sticker,pic,'video/webm',100)->>'reservationId')::uuid;
      begin
        perform public.qr_operator_finalize(rid);
        raise exception 'Unattested finalize accepted';
      exception when raise_exception then if sqlerrm <> 'QR_ATTESTATION_REQUIRED' then raise; end if; end;
      reset role;
      set local role service_role;
      upload := public.qr_evidence_video_authorize_upload(x.actor,rid);
      perform public.qr_evidence_video_attest(x.actor,rid,upload->>'objectKey','video/webm',100,'fixture',repeat('a',64));
      reset role;
      set local role authenticated;
      receipt := public.qr_operator_finalize(rid);
      if receipt->>'stage' is distinct from station_name or receipt->>'quantity' is distinct from '1'
        or public.qr_operator_finalize(rid) is distinct from receipt then raise exception 'finalize retry'; end if;
      reset role;
      if not exists(select from public.qr_piece_stage_events e join public.qr_operator_video_reservations v using(reservation_id)
        where e.reservation_id=rid and e.stage=station_name and e.product_token=x.piece and v.approval_id=approval and v.attested_at<=e.recorded_at)
        or (station_name='sewing' and not exists(select from public.sewing_records where id='QR-'||rid and qty_selesai=1))
        or (station_name='finishing' and not exists(select from public.finishing_records where id='QR-'||rid and qty_finishing=1))
      then raise exception 'missing event or projection'; end if;
      set local role authenticated;
    end loop;
    reset role;
    begin
      insert into public.finishing_records(id,work_order_id,qty_finishing,tgl_import)
        select 'fixture-overflow',work_order_id,2147483647,current_date from public.qr_product_pieces where token=x.piece;
      raise exception 'capacity overflow accepted';
    exception when check_violation then if sqlerrm <> 'PRODUCTION_QTY_EXCEEDED' then raise; end if; end;
    set constraints all immediate;
  end loop;
  -- Undo even if a developer accidentally runs only this block in autocommit.
  raise exception using errcode='ZQ001', message='QR_REHEARSAL_COMPLETE';
exception when sqlstate 'ZQ001' then
  if sqlerrm <> 'QR_REHEARSAL_COMPLETE' then raise; end if;
end
$test$;