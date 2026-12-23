begin;
do $test$
declare x record; k text; v uuid:=gen_random_uuid(); a jsonb; m text:=to_char(now() at time zone 'Asia/Jakarta','YYYY-MM'); s uuid; planid bigint:=-101010;
begin
 if current_database()<>'konveksi_local' then raise exception 'Local only'; end if;
 select * into strict x from (select u.id actor,q.token token,t.token sticker,t.tailor_id tid,w.pic_penjahit who,o.id oid,o.product prod,o.product_note raw,o.client_production_code cc,q.work_order_id wo from public.profiles u cross join public.qr_tailor_identities t join public.register_penjahit w on w.id=t.tailor_id cross join lateral (select distinct on (p.order_id) p.* from public.qr_product_pieces p order by p.order_id,p.serial_no) q join public.production_orders o on o.id=q.order_id where u.role='owner' and w.status='Aktif' and w.posisi='Penjahit' and t.issued_at is not null and o.product_id is not null  and o.product='Lily Dress' and o.product_note like '%/B02/%' order by u.id,t.tailor_id limit 1) actor;
 select design_key into strict k from public.tailor_design_catalog where oid=x.oid;
 select id into strict s from public.profiles where role='staff' limit 1;
 perform set_config('request.jwt.claim.sub',x.actor::text,true);
 perform set_config('request.jwt.claims',json_build_object('sub',x.actor,'role','authenticated')::text,true);
 if public.qr_operator_target(x.actor,'sewing',x.token,x.sticker,null) is not null then raise exception 'no design accepted';end if;
 set local role authenticated;
 a:=jsonb_build_object('id',v,'tailorId',x.tid,'designKey',k,'testDate',(now() at time zone 'Asia/Jakarta')::date,'qty',2,'photos','["data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAUABQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxyiiiv3E8wKKKKACiiigAooooA//Z", "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAUABQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDi6KKK+ZP3EKKKKACiiigAooooA//Z"]'::jsonb);
 perform public.tailor_design_submit(a);
 if public.tailor_design_photos(v)<>a->'photos' or public.tailor_design_list()#>>'{records,0,status}' is distinct from 'pending' then raise exception 'evidence missing';end if;
 begin
 insert into public.planning_produksi(id,nama_penjahit,product,product_note,client_production_code,qty,bulan_target,status) values(planid,x.who,x.prod,x.raw,x.cc,10,m,'approved');raise exception 'pending approved';
 exception when others then if sqlerrm<>'TAILOR_DESIGN_REQUIRED' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',s::text,true);
 perform set_config('request.jwt.claims',json_build_object('sub',s,'role','authenticated')::text,true);
 begin perform public.tailor_design_review(jsonb_build_object('id',v,'status','approved')); raise exception 'staff could review';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',x.actor::text,true);
 perform set_config('request.jwt.claims',json_build_object('sub',x.actor,'role','authenticated')::text,true);
 perform public.tailor_design_review(jsonb_build_object('id',v,'status','rejected'));
 v:=gen_random_uuid();perform public.tailor_design_submit(a||jsonb_build_object('id',v));
 perform public.tailor_design_review(jsonb_build_object('id',v,'status','approved'));
 insert into public.planning_produksi(id,nama_penjahit,product,product_note,client_production_code,qty,bulan_target,status) values(planid,x.who,x.prod,x.raw,x.cc,10,m,'draft');
 begin perform public.qr_operator_pair('sewing',x.token,x.sticker,null);raise exception 'draft accepted';exception when insufficient_privilege then if sqlerrm<>'QR_PAIR_DENIED' then raise;end if;end;
 update public.planning_produksi set status='approved',bulan_target='2020-01' where id=planid;
 begin perform public.qr_operator_pair('sewing',x.token,x.sticker,null);raise exception 'other month';exception when insufficient_privilege then if sqlerrm<>'QR_PAIR_DENIED' then raise;end if;end;
 update public.planning_produksi set status='draft',bulan_target=m where id=planid;
 update public.planning_produksi set status='approved' where id=planid;
 if public.qr_operator_pair('sewing',x.token,x.sticker,null)->>'orderId' is distinct from x.oid then raise exception 'pair failed';end if;
 reset role;
 if exists(select from public.tailor_design_catalog c where design_key=k and oid<>x.oid and public.tailor_design_permitted(x.tid,c.oid)) then raise exception 'wrong PO';end if;
 if public.tailor_design_permitted(-1,x.oid) then raise exception 'wrong worker';end if;
 update public.planning_produksi set status='rejected' where id=planid;
 if public.qr_operator_target(x.actor,'sewing',x.token,x.sticker,null) is not null then raise exception 'withdrawn';end if;

 begin
 insert into public.sewing_records(id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan,input_by,input_at)
 select gen_random_uuid()::text,w.id,w.work_code,x.who,1,(now() at time zone 'Asia/Jakarta')::date,x.actor::text,now() from public.work_orders w where w.id=x.wo;
 raise exception 'manual accepted';exception when insufficient_privilege then if sqlerrm not like 'Penjahit belum%' then raise;end if;end;
end $test$;
select 'TAILOR_OK' result;
rollback;
