-- Local restored fixture only. Simulated media attestation, no external uploads.
BEGIN;
DO $$ BEGIN IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'local only'; END IF; END $$;
do $test$ declare w text; gap int; actor uuid; p uuid;t uuid;pic int; BEGIN
select id into strict actor from profiles where username='admin'; perform set_config('request.jwt.claim.sub',actor::text,true);perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
select wo,s-f into strict w,gap from delivery_balance where s>f and c>=s and not closed and not exists(select from qr_operator_enrolled_orders where order_id=po) limit 1;
begin insert into finishing_records(id,work_order_id,qty_finishing,tgl_import) values('stage-guard-probe',w,gap+1,current_date); raise exception 'overage accepted';exception when check_violation then if sqlerrm<>'PRODUCTION_QTY_EXCEEDED' then raise;end if;end;
insert into finishing_records(id,work_order_id,qty_finishing,tgl_import) values('stage-guard-probe',w,gap,current_date);
if not exists(select from delivery_balance where wo=w and s=f) then raise exception 'balance';end if;
select token into strict p from qr_product_pieces join qr_operator_batch_approvals using(order_id) where not exists(select from qr_operator_enrolled_orders q where q.order_id=qr_product_pieces.order_id) limit 1;
select token into strict t from qr_tailor_identities join register_penjahit on id=tailor_id where issued_at is not null and lower(status)='aktif' and lower(posisi)='penjahit' limit 1;
select id into strict pic from register_penjahit where lower(posisi)='finishing' and lower(status)='aktif' limit 1;
if qr_operator_target(actor,'kancing',p,t,pic) is not null or qr_operator_target(actor,'finishing',p,t,pic) is not null then raise exception 'invalid station or missing sewing accepted'; end if;
if qr_operator_target(actor,'sewing',p,t,null) is null then raise exception 'sewing not available'; end if;
set local role authenticated;
if jsonb_array_length(delivery_read()->'lines')=0 or delivery_read()->'lines'->0 ? 'kancing' then raise exception 'delivery shape';end if;
reset role;end $test$;set constraints all immediate;select count(*) filter(where sane) sane,count(*) total from delivery_balance;
ROLLBACK;
BEGIN;
DO $$ BEGIN IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'local only'; END IF; END $$;
do $test$ declare w text; gap int; actor uuid; p uuid;t uuid;pic int; st text; res uuid; other uuid; BEGIN
select id into strict actor from profiles where username='admin'; perform set_config('request.jwt.claim.sub',actor::text,true);perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
select p1.token into strict p from qr_product_pieces p1 join qr_operator_batch_approvals a using(order_id) join delivery_balance b on b.wo=p1.work_order_id where b.c>b.s and b.f=b.s and not b.closed and not exists(select from qr_operator_enrolled_orders e where e.order_id=p1.order_id) limit 1;
select token into strict t from qr_tailor_identities join register_penjahit on id=tailor_id where issued_at is not null and lower(status)='aktif' and lower(posisi)='penjahit' limit 1;
select token into strict other from qr_tailor_identities join register_penjahit on id=tailor_id where issued_at is not null and lower(status)='aktif' and lower(posisi)='penjahit' and token<>t limit 1;
select id into strict pic from register_penjahit where lower(posisi)='finishing' and lower(status)='aktif' limit 1;
foreach st in array array['sewing','finishing'] loop
 if st='finishing' and qr_operator_target(actor,st,p,other,pic) is not null then raise exception 'tailor mismatch';end if;
 set local role authenticated;
 perform qr_operator_pair(st,p,t,case when st='finishing' then pic end);
 res:=(qr_operator_reserve_video(st,p,t,case when st='finishing' then pic end,'video/webm',1024)->>'reservationId')::uuid;
 reset role;
 perform qr_evidence_video_attest(actor,res,'qr-evidence-video/v1/'||res::text||'.webm','video/webm',1024,'rollbackTest',repeat('a',64));
 set local role authenticated; perform qr_operator_finalize(res);perform qr_operator_finalize(res);reset role;
end loop;
if (select count(*) from qr_piece_stage_events where product_token=p)<>2 then raise exception 'event mismatch';end if;
end $test$;set constraints all immediate;select stage,count(*) from qr_piece_stage_events group by stage;
ROLLBACK;
