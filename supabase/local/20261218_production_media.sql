-- Local lean stack only. Private evidence, never expose a bucket or raw table.
do $$ begin if current_database()<>'konveksi_local' then raise exception 'LOCAL_ONLY';end if;end $$;
create table if not exists public.production_local_media (
 path text primary key, order_id text not null references public.production_orders(id) on delete cascade,
 bytes bytea not null check(octet_length(bytes) between 12 and 1048576),
 created_at timestamptz not null default now(), actor uuid
);
alter table public.production_local_media enable row level security;
revoke all on public.production_local_media from public,anon,authenticated;
create or replace function public.production_local_photo(p_path text,p_token text,p_data text)
returns text language plpgsql security definer set search_path='' as $$
declare oid text; raw bytea; st text; receipt boolean;
begin
 if p_path is null or p_path !~ '^((marker|marker-remnants|accessory-photos)/)?[a-zA-Z0-9_-]{1,120}/local-[a-f0-9-]{32,36}[.](jpg|jpeg|png|webp)$' then raise exception 'INVALID_PATH';end if;
 receipt:=split_part(p_path,'/',3)='';
 oid:=split_part(p_path,'/',case when receipt then 1 else 2 end);
 if nullif(btrim(p_token),'') is not null then
   if not receipt or not exists(select from public.receive_form_links where order_id=oid and revoked_at is null and token_hash=encode(sha256(convert_to(btrim(p_token),'UTF8')),'hex')) then raise exception 'FORBIDDEN'; end if;
 else perform public.production_require_write(); end if;
 select lifecycle_stage into st from public.production_orders where id=oid for share;
 if not found then raise exception 'NOT_FOUND'; end if;
 if p_data is not null then
   if (receipt and st is distinct from 'RECEIVE') or (not receipt and st is distinct from 'PREPARE') then raise exception 'STAGE_CHANGED';end if;
   if length(p_data)>1398104 then raise exception 'TOO_LARGE';end if;
   raw:=decode(p_data,'base64');
   if not (substring(raw,1,3)=decode('ffd8ff','hex') or substring(raw,1,8)=decode('89504e470d0a1a0a','hex') or (substring(raw,1,4)=decode('52494646','hex') and substring(raw,9,4)=decode('57454250','hex'))) then raise exception 'INVALID_PHOTO';end if;
   perform pg_advisory_xact_lock(hashtext(oid));
   if (select count(*) from public.production_local_media where order_id=oid and created_at>now()-interval '1 hour')>=200 then raise exception 'UPLOAD_LIMIT';end if;
   insert into public.production_local_media(path,order_id,bytes,actor) values(p_path,oid,raw,auth.uid());
   return p_path;
 end if;
 select bytes into strict raw from public.production_local_media where path=p_path and order_id=oid;
 return replace(encode(raw,'base64'),E'\n','');
end $$;
revoke all on function public.production_local_photo(text,text,text) from public;
grant execute on function public.production_local_photo(text,text,text) to authenticated,anon;
notify pgrst,'reload schema';
