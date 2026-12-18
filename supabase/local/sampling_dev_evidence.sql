-- Development only. Never deploy this storage adapter to a hosted project.
do $$ begin if current_database()<>'konveksi_local' then raise exception 'LOCAL_ONLY';end if;end $$;
create table public.sampling_local_evidence(path text primary key references public.sampling_media_objects(path) on delete cascade, attempt_id uuid not null references public.sampling_attempts(id) on delete cascade, body bytea not null check(octet_length(body) between 1 and 20971520));
create table public.sampling_local_parts(actor uuid not null, path text not null, idx int not null check(idx between 0 and 58), part bytea not null, at_time timestamptz not null default now(), primary key(actor,path,idx));
alter table public.sampling_local_parts enable row level security;
alter table public.sampling_local_evidence enable row level security;
revoke all on public.sampling_local_parts,public.sampling_local_evidence from public,anon,authenticated;
create function public.sampling_local_put(p_input jsonb,p_index int,p_part text) returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=public.sampling_require_role(true); p text:=p_input->>'path'; ct text:=p_input->>'contentType'; sz int:=(p_input->>'sizeBytes')::int; b bytea; existing bytea; n int; digest text;
begin
 if current_database()<>'konveksi_local' or coalesce(length(p_part),0) not between 1 and 480000 then raise exception 'INVALID_PART';end if;
 perform public.sampling_media_reserve(p_input);
 n:=(sz+359999)/360000;
 b:=decode(p_part,'base64');
 if p_index is null or p_index<0 or p_index>=n or length(b)<>least(360000,sz-360000*p_index) then raise exception 'INVALID_PART';end if;
 if p_index=0 then delete from public.sampling_local_parts where at_time<now()-interval '1 day';end if;
 insert into public.sampling_local_parts(actor,path,idx,part) values(u,p,p_index,b) on conflict(actor,path,idx) do update set part=excluded.part,at_time=now();
 if p_index=n-1 then
  select string_agg(part,''::bytea order by idx) into b from public.sampling_local_parts where actor=u and path=p;
  if length(b)<>sz then raise exception 'INCOMPLETE_UPLOAD';end if;
  perform public.design_check_media('data:'||ct||';base64,'||translate(encode(b,'base64'),E'\r\n',''));
  digest:='local:'||encode(sha256(b),'hex');
  insert into public.sampling_local_evidence(path,attempt_id,body) values(p,(p_input->>'attemptId')::uuid,b) on conflict do nothing;
  select body into strict existing from public.sampling_local_evidence where path=p;
  if existing is distinct from b then raise exception 'MEDIA_CONFLICT';end if;
  perform public.sampling_media_verify(u,p,digest,sz,ct);
  delete from public.sampling_local_parts where actor=u and path=p;
 end if;
 return true;
end $$;
create function public.sampling_local_get(p_path text) returns text language plpgsql stable security definer set search_path='' as $$
begin
 perform public.sampling_require_role(false);
 if current_database()<>'konveksi_local' then raise exception 'LOCAL_ONLY';end if;
 return (select 'data:'||m.content_type||';base64,'||translate(encode(e.body,'base64'),E'\r\n','') from public.sampling_local_evidence e join public.sampling_media_objects m using(path) join public.sampling_attempts a on a.id=e.attempt_id where e.path=p_path and m.verified_at is not null and (m.actor_id=auth.uid() or a.media_refs @> jsonb_build_array(jsonb_build_object('path',p_path))));
end $$;
revoke all on function public.sampling_local_put(jsonb,int,text),public.sampling_local_get(text) from public,anon,authenticated;
grant execute on function public.sampling_local_put(jsonb,int,text),public.sampling_local_get(text) to authenticated;
notify pgrst,'reload schema';
