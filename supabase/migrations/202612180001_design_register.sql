-- Product identity is the Sampling design, not each individual approval.
-- Keep the existing per-client numbering and issued-label protection.
do $patch$
declare original text; marker text := 'INSERT INTO public.client_product_counters';
begin
 select pg_get_functiondef('public.master_product_register_attempt(uuid)'::regprocedure) into original;
 if position(marker in original)=0 then raise exception 'Unexpected product allocator'; end if;
 if position('same design' in original)=0 then
 execute replace(original,marker,$body$
  -- same design, even after a further approved attempt
  SELECT m.* INTO v_existing FROM public.master_products m
  JOIN public.sampling_attempts a ON a.id=m.sampling_attempt_id
  WHERE m.client_id=v_client_id AND v_attempt.sample_code ~ '^SMPL_.*_AT-[0-9]+$'
    AND split_part(a.sample_code,'_AT-',1)=split_part(v_attempt.sample_code,'_AT-',1)
  ORDER BY m.id LIMIT 1;
  IF FOUND THEN RETURN public.master_product_project(v_existing); END IF;
  INSERT INTO public.client_product_counters$body$);
 end if;
end $patch$;

create table public.design_register_media (
 id uuid primary key, product_id int not null references public.master_products(id) on delete cascade,
 position int not null check(position between 1 and 8), name text not null, drawing jsonb,
 content text not null, updated_by uuid not null references public.profiles(id), updated_at timestamptz not null default now()
);
create index design_register_media_order on public.design_register_media(product_id,position);
alter table public.design_register_media enable row level security;
revoke all on public.design_register_media from public,anon,authenticated;
alter table public.master_products add column design_revision int not null default 0;

create function public.register_check_file(p_url text,p_limit int,p_pdf boolean) returns void
language plpgsql immutable set search_path='' as $$
declare mime text:=split_part(p_url,',',1); b bytea;
begin
 if p_url is null or length(p_url)>p_limit*4/3+128 or p_url not like 'data:%,%' or strpos(split_part(p_url,',',2),',')>0 then raise exception 'INVALID_FILE'; end if;
 b:=decode(substr(p_url,length(mime)+2),'base64');
 if length(b)>p_limit or length(b)<12 or not (
  (mime='data:image/jpeg;base64' and substring(b from 1 for 3)=decode('ffd8ff','hex')) or
  (mime='data:image/png;base64' and substring(b from 1 for 8)=decode('89504e470d0a1a0a','hex')) or
  (mime='data:image/webp;base64' and substring(b from 1 for 4)=decode('52494646','hex') and substring(b from 9 for 4)=decode('57454250','hex')) or
  (p_pdf and mime='data:application/pdf;base64' and substring(b from 1 for 5)=decode('255044462d','hex'))
 ) then raise exception 'INVALID_FILE'; end if;
end $$;
revoke all on function public.register_check_file(text,int,boolean) from public,anon,authenticated;

create function public.design_register_list() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.master_product_require_role(false);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'brand',m.brand,'clientId',m.client_id,'product',m.product,
 'kodeProduk',m.kode_produk,'sampleCode',split_part(a.sample_code,'_AT-',1),'pic',coalesce(m.pic,r.request_details->>'picClient'),
 'createdAt',r.created_at,'revision',m.design_revision,'mediaCount',(select count(*) from public.design_register_media f where f.product_id=m.id),
 'coverId',(select f.id from public.design_register_media f where f.product_id=m.id order by f.position limit 1)) order by r.created_at desc,m.id desc),'[]')
 from public.master_products m join public.sampling_attempts a on a.id=m.sampling_attempt_id join public.sampling_requests r on r.id=a.request_id
 where a.decision->>'value'='APPROVED');
end $$;
create function public.design_media_list(p_product_id int) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.master_product_require_role(false);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'drawing',drawing) order by position),'[]') from public.design_register_media where product_id=p_product_id);
end $$;
create function public.design_media_content(p_id uuid) returns text language plpgsql stable security definer set search_path='' as $$
begin
 perform public.master_product_require_role(false);
 return (select content from public.design_register_media where id=p_id);
end $$;
create function public.design_register_save(p_product_id int,p_revision int,p_pic text,p_media jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.master_product_require_role(true); m public.master_products; item jsonb; k uuid; ids uuid[]:='{}';
begin
 select mp.* into strict m from public.master_products mp join public.sampling_attempts a on mp.sampling_attempt_id=a.id where mp.id=p_product_id and a.decision->>'value'='APPROVED' for update of mp;
 if p_revision is distinct from m.design_revision then raise exception 'STALE_REVISION'; end if;
 if jsonb_typeof(p_media) is distinct from 'array' or jsonb_array_length(p_media)>8 or octet_length(p_media::text)>9000000 or length(p_pic)>160 then raise exception 'INVALID_INPUT'; end if;
 for item in select value from jsonb_array_elements(p_media) loop
  k:=(item->>'id')::uuid;
  if k is null or k=any(ids) or coalesce(length(trim(item->>'name')),0) not between 1 and 255 or octet_length((item->'drawing')::text)>512000 then raise exception 'INVALID_INPUT'; end if;
  ids:=array_append(ids,k);
  if item->>'dataUrl' is not null then
    perform public.register_check_file(item->>'dataUrl',768000,false);
    insert into public.design_register_media(id,product_id,position,name,drawing,content,updated_by) values(k,m.id,cardinality(ids),item->>'name',item->'drawing',item->>'dataUrl',actor);
  else
    update public.design_register_media set name=item->>'name',position=cardinality(ids),drawing=item->'drawing',updated_by=actor,updated_at=now() where id=k and product_id=m.id;
    if not found then raise exception 'INVALID_MEDIA'; end if;
  end if;
 end loop;
 delete from public.design_register_media where product_id=m.id and not(id=any(ids));
 update public.master_products set pic=nullif(trim(p_pic),''),design_revision=design_revision+1 where id=m.id;
 return true;
end $$;
revoke all on function public.design_register_list(),public.design_media_list(int),public.design_media_content(uuid),public.design_register_save(int,int,text,jsonb) from public,anon,authenticated;
grant execute on function public.design_register_list(),public.design_media_list(int),public.design_media_content(uuid),public.design_register_save(int,int,text,jsonb) to authenticated;
notify pgrst,'reload schema';
