-- A registered design is not a production master until its first approval.
create table public.design_intake(
 id int generated always as identity primary key, request_id uuid unique not null, actor uuid not null references public.profiles(id),
 client_id bigint not null references public.register_client(id), product text not null, sample_code text unique not null,
 canonical_code text unique not null, pic text, revision int not null default 0, created_at timestamptz not null default now(),
 master_id integer unique references public.master_products(id)
);
create table public.design_chunks(actor uuid not null references public.profiles(id), media_id uuid not null, idx int not null check(idx between 0 and 63), part text not null, created_at timestamptz not null default now(),primary key(actor,media_id,idx));
alter table public.design_chunks enable row level security;
alter table public.design_intake enable row level security;
revoke all on public.design_intake,public.design_chunks from public,anon,authenticated;
alter table public.design_register_media alter column product_id drop not null,
 add column intake_id int references public.design_intake(id) on delete cascade,
 add constraint one_media_parent check(num_nonnulls(product_id,intake_id)=1);
alter table public.sampling_product_numbers drop constraint sampling_product_numbers_last_attempt_check,add constraint sampling_product_numbers_last_attempt_check check(last_attempt>=0);

create function public.design_media_chunk(p_id uuid,p_index int,p_content text) returns boolean language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=public.master_product_require_role(true);
begin
 if coalesce(octet_length(p_content),0) not between 1 and 480000 then raise exception 'INVALID_FILE';end if;
 if p_index=0 then delete from public.design_chunks where created_at<now()-interval '1 day';end if;
 insert into public.design_chunks(actor,media_id,idx,part) values(actor_id,p_id,p_index,p_content) on conflict(actor,media_id,idx) do update set part=excluded.part,created_at=now();return true;
end $$;
create function public.design_check_media(url text) returns void language plpgsql immutable set search_path='' as $$
declare b bytea; mime text:=split_part(url,',',1);
begin
 if url is null or length(url)>27962100 then raise exception 'INVALID_FILE';end if;
 if mime like 'data:image/%' then perform public.register_check_file(url,20971520,false);return;end if;
 b:=decode(substr(url,length(mime)+2),'base64');
 if length(b) not between 12 and 20971520 or not ((mime in ('data:video/mp4;base64','data:video/quicktime;base64') and substring(b from 5 for 4)=decode('66747970','hex')) or (mime='data:video/webm;base64' and substring(b from 1 for 4)=decode('1a45dfa3','hex'))) then raise exception 'INVALID_FILE';end if;
end $$;
create or replace function public.design_register_save(p_product_id int,p_revision int,p_pic text,p_media jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=public.master_product_require_role(true); rev int; item jsonb; k uuid; ids uuid[]:='{}'; url text; cnt int; n int; main int; draft int;
begin
 if p_product_id<0 then
  select revision,id into rev,draft from public.design_intake where id=-p_product_id and master_id is null for update;
 else
  select mp.design_revision,mp.id into rev,main from public.master_products mp join public.sampling_attempts a on mp.sampling_attempt_id=a.id where mp.id=p_product_id and a.decision->>'value'='APPROVED' for update of mp;
 end if;
 if rev is null or rev is distinct from p_revision then raise exception 'STALE_REVISION';end if;
 if jsonb_typeof(p_media) is distinct from 'array' or jsonb_array_length(p_media)>8 or length(p_pic)>160 then raise exception 'INVALID_INPUT'; end if;
 for item in select value from jsonb_array_elements(p_media) loop
  k:=(item->>'id')::uuid;
  if k is null or k=any(ids) or coalesce(length(trim(item->>'name')),0) not between 1 and 255 or octet_length((item->'drawing')::text)>512000 then raise exception 'INVALID_INPUT'; end if;
  ids:=array_append(ids,k);url:=item->>'dataUrl';cnt:=(item->>'chunkCount')::int;
  if cnt is not null then
    if cnt not between 1 and 64 or url is not null then raise exception 'INVALID_FILE';end if;
    select count(*),string_agg(part,'' order by idx) into n,url from public.design_chunks where actor=actor_id and media_id=k and idx<cnt;
    if n<>cnt then raise exception 'INVALID_FILE';end if;
    delete from public.design_chunks where actor=actor_id and media_id=k;
  end if;
  if url is not null then
    perform public.design_check_media(url);
    insert into public.design_register_media(id,product_id,intake_id,position,name,drawing,content,updated_by) values(k,main,draft,cardinality(ids),item->>'name',item->'drawing',url,actor_id);
  else
    update public.design_register_media set name=item->>'name',position=cardinality(ids),drawing=item->'drawing',updated_by=actor_id,updated_at=now() where id=k and (product_id=main or intake_id=draft);
    if not found then raise exception 'INVALID_MEDIA'; end if;
  end if;
 end loop;
 delete from public.design_register_media where (product_id=main or intake_id=draft) and not(id=any(ids));
 if main is not null then update public.master_products set pic=nullif(trim(p_pic),''),design_revision=design_revision+1 where id=main;
 else update public.design_intake set pic=nullif(trim(p_pic),''),revision=revision+1 where id=draft;end if;
 return true;
end $$;
create function public.design_register_create(p_request_id uuid,p_product text,p_code text,p_media jsonb) returns int language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=public.master_product_require_role(true); c text:=upper(trim(p_code)); k text:=public.sampling_product_key(p_product); s text; pn int; cid bigint; draft int; entry public.design_intake; by_name public.sampling_product_numbers; canonical text;
begin
 if coalesce(length(k),0) not between 1 and 180 or length(p_product)>180 or p_request_id is null then raise exception 'INVALID_INPUT';end if;
 if c is null or c !~ '^(AD|SMPL)_[A-Z0-9]+-(0[1-9]|[1-9][0-9]{0,6})$' then raise exception 'INVALID_CODE';end if;
 s:=split_part(split_part(c,'_',2),'-',1);pn:=split_part(c,'-',2)::int;
 canonical:='SMPL_'||s||'-'||case when pn<10 then '0'||pn else pn::text end;
 select id into cid from public.register_client where upper(trim(kode_client)) ~ ('^([A-Z0-9]+-)?'||s||'$') for share;
 if cid is null then raise exception 'UNKNOWN_BRAND';end if;
 insert into public.sampling_client_numbers(client_id,suffix,last_product) values(cid,s,0) on conflict(client_id) do nothing;
 perform 1 from public.sampling_client_numbers where client_id=cid and suffix=s for update;
 if not found then raise exception 'UNKNOWN_BRAND';end if;
 select * into entry from public.design_intake where request_id=p_request_id;
 if found then
  if entry.actor=actor_id and entry.sample_code=c and entry.product=trim(p_product) then return coalesce(entry.master_id,-entry.id);end if;
  raise exception 'DUPLICATE_DESIGN';
 end if;
 select * into by_name from public.sampling_product_numbers where client_id=cid and product_key=k;
 if by_name.product_number is distinct from pn and by_name.product_key is not null then raise exception 'DUPLICATE_DESIGN';end if;
 if exists(select from public.master_products m join public.sampling_attempts a on a.id=m.sampling_attempt_id where m.client_id=cid and (split_part(a.sample_code,'_AT-',1)=canonical or public.sampling_product_key(m.product)=k)) then raise exception 'DUPLICATE_DESIGN';end if;
 if by_name.product_key is null then
  insert into public.sampling_product_numbers(client_id,product_key,product_number,last_attempt) values(cid,k,pn,0);
  update public.sampling_client_numbers set last_product=greatest(last_product,pn) where client_id=cid;
 end if;
 insert into public.design_intake(request_id,actor,client_id,product,sample_code,canonical_code) values(p_request_id,actor_id,cid,trim(p_product),c,canonical) returning id into draft;
 perform public.design_register_save(-draft,0,null,p_media);
 return -draft;
exception when unique_violation then raise exception 'DUPLICATE_DESIGN';end $$;

create function public.design_promote() returns trigger language plpgsql security definer set search_path='' as $$
declare code text; d public.design_intake;
begin
 select split_part(a.sample_code,'_AT-',1) into code from public.sampling_attempts a where a.id=new.sampling_attempt_id and a.decision->>'value'='APPROVED';
 if code is null then return new;end if;
 update public.design_intake set master_id=new.id where canonical_code=code and client_id=new.client_id and master_id is null returning * into d;
 if found then
  update public.design_register_media set product_id=new.id,intake_id=null where intake_id=d.id;
  update public.master_products set pic=d.pic,design_revision=d.revision where id=new.id;
 end if;return new;
end $$;
create trigger design_promote after insert on public.master_products for each row execute function public.design_promote();
create or replace function public.design_media_list(p_product_id int) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.master_product_require_role(false);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'drawing',drawing) order by position),'[]') from public.design_register_media where product_id=p_product_id or intake_id=-p_product_id);
end $$;
create or replace function public.design_register_list() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.master_product_require_role(false);
 return (with items as (
 select m.id,m.brand,m.client_id,m.product,m.kode_produk,coalesce(d.sample_code,split_part(a.sample_code,'_AT-',1)) code,
 case when m.design_revision=0 then coalesce(m.pic,r.request_details->>'picClient') else m.pic end pic,
 coalesce(d.created_at,r.created_at) created,m.design_revision rev
 from public.master_products m join public.sampling_attempts a on a.id=m.sampling_attempt_id join public.sampling_requests r on r.id=a.request_id left join public.design_intake d on d.master_id=m.id where a.decision->>'value'='APPROVED'
 union all select -d.id,c.nama_client,d.client_id,d.product,null,d.sample_code,d.pic,d.created_at,d.revision from public.design_intake d join public.register_client c on c.id=d.client_id where d.master_id is null)
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'brand',i.brand,'clientId',i.client_id,'product',i.product,'kodeProduk',i.kode_produk,'sampleCode',i.code,'pic',i.pic,'createdAt',i.created,'revision',i.rev,'mediaCount',(select count(*) from public.design_register_media f where f.product_id=i.id or f.intake_id=-i.id),'coverId',(select f.id from public.design_register_media f where f.product_id=i.id or f.intake_id=-i.id order by f.position limit 1)) order by i.created desc,i.id desc),'[]') from items i);
end $$;
revoke all on function public.design_promote(),public.design_check_media(text),public.design_media_chunk(uuid,int,text),public.design_register_create(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.design_media_chunk(uuid,int,text),public.design_register_create(uuid,text,text,jsonb) to authenticated;
notify pgrst,'reload schema';
