-- Design approval is independent of each month's PO assignments.
create table public.tailor_design_tests(
 id uuid primary key, tailor_id integer not null references public.register_penjahit(id),
 tailor text not null, design_key text not null, product text not null, brand text not null, version integer not null,
 test_date date not null, qty integer not null check(qty>0), note text not null check(length(note)<=1000),
 submitted_by uuid not null references public.profiles(id), submitted_at timestamptz not null default clock_timestamp(),
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 reviewed_by uuid references public.profiles(id),reviewed_at timestamptz,feedback text not null default '' check(length(feedback)<=1000),
 photos text[] not null check(cardinality(photos) between 2 and 6));
create unique index tailor_design_one_active on public.tailor_design_tests(tailor_id,design_key) where status<>'rejected';
alter table public.tailor_design_tests enable row level security;
revoke all on public.tailor_design_tests from public,anon,authenticated;
-- The PO link and employee id are frozen at approval. A plan cannot follow a recycled employee name.
alter table public.planning_produksi add column approved_tailor_id integer,add column approved_order_id text,add column approved_design_key text;
create index planning_sewing_lookup on public.planning_produksi(approved_tailor_id,approved_order_id,bulan_target) where status='approved';
create view public.tailor_design_catalog with (security_invoker=true) as
with source as (
 select o.id oid,o.product_note raw_code,case when o.client_production_code like 'PO/%' and o.product_note not like 'PO/%' then o.client_production_code else o.product_note end code,
 o.product,o.brand,case when a.id is not null then 'sample:'||a.request_id||':v'||coalesce(a.design_version,1)
 when o.sampling_bom_snapshot#>>'{source,attemptId}' is not null then 'external:'||(o.sampling_bom_snapshot#>>'{source,attemptId}')
 when nullif(trim(o.product_id),'') is not null then 'legacy:'||jsonb_build_array(o.brand,o.product_id,o.product)::text else 'order:'||o.id end design_key,
 coalesce(a.design_version,1) version,a.media_refs from public.production_orders o left join public.sampling_attempts a on a.id::text=o.sampling_bom_snapshot#>>'{source,attemptId}' and a.request_id::text=o.sampling_bom_snapshot#>>'{source,requestId}'
 union all select null,null,null,m.product,m.brand,'sample:'||a.request_id||':v'||coalesce(a.design_version,1),coalesce(a.design_version,1),a.media_refs from public.master_products m join public.sampling_attempts a on a.id=m.sampling_attempt_id where a.decision->>'value'='APPROVED')
select s.oid,s.code,s.raw_code,s.design_key,s.product,s.brand,s.version,(select x->>'path' from jsonb_array_elements(s.media_refs) x where x->>'mediaType'='PHOTO' limit 1) photo from source s;
revoke all on public.tailor_design_catalog from public,anon,authenticated;
create function public.tailor_design_list() returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare a jsonb:=public.dashboard_access_me();begin
 perform public.dashboard_access_require('planning-produksi',false);
 return jsonb_build_object('canReview',coalesce(a->>'role' in ('owner','supervisor') and coalesce(a#>>'{rules,planning-produksi}','full') in ('edit','full'),false),
 'tailors',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',pic_penjahit) order by pic_penjahit) from public.register_penjahit where status='Aktif' and posisi='Penjahit'),'[]'),
 'designs',coalesce((select jsonb_agg(jsonb_build_object('key',design_key,'product',product,'brand',brand,'version',version,'photo',photo,'orders',codes) order by product,version desc) from (
 select design_key,max(product) product,max(brand) brand,max(version) version,max(photo) photo,coalesce(jsonb_agg(distinct v) filter(where v is not null),'[]') codes from public.tailor_design_catalog cross join lateral unnest(array[code,raw_code]) v group by design_key) d),'[]'),
 'records',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'tailorId',t.tailor_id,'tailor',t.tailor,'designKey',t.design_key,'product',t.product,'brand',t.brand,'version',t.version,'testDate',t.test_date,'qty',t.qty,'note',t.note,'status',t.status,'feedback',t.feedback,'reviewer',coalesce(nullif(p.display_name,''),p.username),'reviewedAt',t.reviewed_at,'photoCount',cardinality(t.photos)) order by t.submitted_at desc) from public.tailor_design_tests t left join public.profiles p on p.id=t.reviewed_by),'[]'));
end $$;
create function public.tailor_design_photos(p_id uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin perform public.dashboard_access_require('planning-produksi',false);return (select to_jsonb(photos) from public.tailor_design_tests where id=p_id);end $$;
create function public.tailor_design_submit(p_input jsonb) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare x text; b bytea; pics text[]:='{}'; t public.register_penjahit; d record; uid uuid:=auth.uid(); test_id uuid:=(p_input->>'id')::uuid; day date:=(p_input->>'testDate')::date; oldrow public.tailor_design_tests;
begin
 perform public.dashboard_access_require('planning-produksi',true);
 select * into strict t from public.register_penjahit where id=(p_input->>'tailorId')::int and status='Aktif' and posisi='Penjahit' for share;
 select * into strict d from public.tailor_design_catalog where design_key=p_input->>'designKey' limit 1;
 if day is null or day>(now() at time zone 'Asia/Jakarta')::date or coalesce(jsonb_array_length(p_input->'photos'),0) not between 2 and 6 then raise exception 'INVALID_TEST';end if;
 for x in select jsonb_array_elements_text(p_input->'photos') loop
 if x is null or length(x)>478000 or x !~ '^data:image/jpeg;base64,[a-zA-Z0-9+/]+={0,2}$' then raise exception 'INVALID_PHOTO'; end if;
 b:=decode(split_part(x,',',2),'base64');
 if octet_length(b) not between 128 and 358400 or substring(b,1,3)<>decode('ffd8ff','hex') or right(encode(b,'hex'),4)<>'ffd9' or x=any(pics) then raise exception 'INVALID_PHOTO';end if;
 pics:=array_append(pics,x);end loop;
 select * into oldrow from public.tailor_design_tests where id=test_id;
 if found then if (oldrow.submitted_by,oldrow.tailor_id,oldrow.design_key,oldrow.test_date,oldrow.qty,oldrow.note,oldrow.photos) is distinct from (uid,t.id,d.design_key,day,(p_input->>'qty')::integer,coalesce(p_input->>'note',''),pics) then raise exception 'ACTION_KEY_REUSED'; end if;return test_id;end if;
 insert into public.tailor_design_tests(id,tailor_id,tailor,design_key,product,brand,version,test_date,qty,note,submitted_by,photos) values(test_id,t.id,t.pic_penjahit,d.design_key,d.product,d.brand,d.version,day,(p_input->>'qty')::int,coalesce(p_input->>'note',''),uid,pics);
 return test_id;
end $$;
create function public.tailor_design_review(p_input jsonb) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare test_id uuid:=(p_input->>'id')::uuid; begin
 perform public.dashboard_access_require('planning-produksi',true);
 if not exists(select from public.profiles where id=auth.uid() and role in ('owner','supervisor')) then raise exception 'REVIEW_FORBIDDEN' using errcode='42501'; end if;
 update public.tailor_design_tests t set status=p_input->>'status',reviewed_by=auth.uid(),reviewed_at=clock_timestamp(),feedback=coalesce(p_input->>'feedback','') where t.id=test_id and t.status='pending' and p_input->>'status' in ('approved','rejected') and exists(select from public.register_penjahit w where w.id=t.tailor_id and w.status='Aktif' and w.posisi='Penjahit');
 if not found then raise exception 'REVIEW_UNAVAILABLE';end if;return test_id;
end $$;
revoke all on function public.tailor_design_list(), public.tailor_design_photos(uuid), public.tailor_design_submit(jsonb), public.tailor_design_review(jsonb) from public,anon;
grant execute on function public.tailor_design_list(), public.tailor_design_photos(uuid), public.tailor_design_submit(jsonb), public.tailor_design_review(jsonb) to authenticated;

create function public.tailor_design_plan_check() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare tid integer; d record;begin
 new.approved_tailor_id:=null;new.approved_order_id:=null;new.approved_design_key:=null;
 if new.status<>'approved' then return new;end if;
 if tg_op='UPDATE' and old.status='approved' and (old.nama_penjahit,old.product_note,old.product,old.bulan_target,old.client_production_code) is distinct from (new.nama_penjahit,new.product_note,new.product,new.bulan_target,new.client_production_code) then raise exception 'TAILOR_REAPPROVAL_REQUIRED';end if;
 if new.bulan_target !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or new.qty<=0 then raise exception 'TAILOR_ORDER_INVALID';end if;
 select case when count(*)=1 then min(id) end into tid from public.register_penjahit where pic_penjahit=new.nama_penjahit and status='Aktif' and posisi='Penjahit';
 begin
 select c.* into strict d from public.tailor_design_catalog c join public.production_orders o on o.id=c.oid
 where new.product_note in(c.code,c.raw_code) and c.product=new.product and (new.client_production_code is null or new.client_production_code in(o.product_note,o.client_production_code));
 exception when no_data_found or too_many_rows then raise exception 'TAILOR_ORDER_INVALID';end;
 if not exists(select from public.tailor_design_tests where tailor_id=tid and design_key=d.design_key and status='approved') then raise exception 'TAILOR_DESIGN_REQUIRED';end if;
 new.approved_tailor_id:=tid;new.approved_order_id:=d.oid;new.approved_design_key:=d.design_key;return new;
end $$;
create trigger tailor_design_plan_check before insert or update on public.planning_produksi for each row execute function public.tailor_design_plan_check();
create function public.tailor_design_permitted(tid integer,oid_text text) returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 perform p.id from public.planning_produksi p join public.tailor_design_catalog d on d.oid=p.approved_order_id and d.design_key=p.approved_design_key
 join public.tailor_design_tests q on q.tailor_id=p.approved_tailor_id and q.design_key=d.design_key and q.status='approved'
 join public.register_penjahit t on t.id=p.approved_tailor_id and t.pic_penjahit=p.nama_penjahit and t.status='Aktif' and t.posisi='Penjahit'
 where p.approved_tailor_id=tid and p.approved_order_id=oid_text and p.status='approved' and p.bulan_target=to_char(clock_timestamp() at time zone 'Asia/Jakarta','YYYY-MM') limit 1 for share of p,t;
 return found;
end $$;
create function public.tailor_design_sewing_check() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare tid integer;oid_text text;begin
 if tg_op='UPDATE' and (old.work_order_id,old.work_code,old.pic_penjahit,old.tgl_laporan) is not distinct from (new.work_order_id,new.work_code,new.pic_penjahit,new.tgl_laporan) and new.qty_selesai<=old.qty_selesai then return new;end if;
 select case when count(*)=1 then min(id) end into tid from public.register_penjahit where pic_penjahit=new.pic_penjahit and status='Aktif' and posisi='Penjahit';
 select source_order_id into oid_text from public.work_orders where id=new.work_order_id and work_code=new.work_code;
 if tid is null or oid_text is null or to_char(new.tgl_laporan,'YYYY-MM') is distinct from to_char(clock_timestamp() at time zone 'Asia/Jakarta','YYYY-MM') or not public.tailor_design_permitted(tid,oid_text) then raise exception 'Penjahit belum lolos tes desain atau belum mendapat ACC planning PO bulan ini.' using errcode='42501';end if;return new;
end $$;
create trigger tailor_design_sewing_check before insert or update on public.sewing_records for each row execute function public.tailor_design_sewing_check();
revoke all on function public.tailor_design_plan_check(),public.tailor_design_permitted(integer,text),public.tailor_design_sewing_check() from public,anon,authenticated;
-- Pair, reservation and final attestation use the same target; no additional public data in denial.
do $gate$ declare fn text:=pg_get_functiondef('public.qr_operator_target(uuid,text,uuid,uuid,integer)'::regprocedure);begin
 if strpos(fn,'RETURN v_target;')=0 then raise exception 'Unexpected QR contract';end if;
 execute replace(fn,'RETURN v_target;', $guard$IF v_target IS NOT NULL AND p_station='sewing' AND NOT public.tailor_design_permitted((v_target->>'tailorId')::integer,v_target->>'orderId') THEN RETURN NULL;END IF;
 RETURN v_target;$guard$);end $gate$;
notify pgrst,'reload schema';
