-- Waiting: private proof and one transaction for details, draft and optional decision.
create table public.sampling_pattern_files (
 path text primary key, attempt_id uuid not null references public.sampling_attempts(id) on delete cascade,
 actor uuid not null references public.profiles(id), mime text not null, body bytea not null check(length(body) between 1 and 20971520),
 created_at timestamptz not null default now()
);
alter table public.sampling_pattern_files enable row level security;
revoke all on public.sampling_pattern_files from public,anon,authenticated;
create function public.sampling_pattern_upload(p_request uuid,p_attempt uuid,p_file uuid,p_mime text,p_count int) returns text language plpgsql security definer set search_path='' as $$
declare uid uuid:=public.sampling_require_role(true); key_path text:=p_request||'/'||p_attempt||'/pola/'||p_file; encoded text; n int; bytes bytea;
begin
 if p_mime is null or p_mime not in ('image/jpeg','image/png','image/webp') or p_count is null or p_count not between 1 and 59 then raise exception 'INVALID_FILE';end if;
 perform 1 from public.sampling_requests r join public.sampling_attempts a on a.id=r.active_attempt_id and a.request_id=r.id where r.id=p_request and a.id=p_attempt and r.stage='WAITING_CONFIRMATION' and a.stage=r.stage and a.decision is null for update of r;
 if not found then raise exception 'INVALID_STATE';end if;
 select count(*),string_agg(part,'' order by idx) into n,encoded from public.design_chunks where actor=uid and media_id=p_file and idx<p_count;
 if n<>p_count then raise exception 'INVALID_FILE';end if;
 perform public.register_check_file('data:'||p_mime||';base64,'||encoded,20971520,false);
 bytes:=decode(encoded,'base64');
 insert into public.sampling_pattern_files(path,attempt_id,actor,mime,body) values(key_path,p_attempt,uid,p_mime,bytes) on conflict do nothing;
 if not exists(select from public.sampling_pattern_files where path=key_path and actor=uid and mime=p_mime and body=bytes) then raise exception 'MEDIA_CONFLICT';end if;
 delete from public.design_chunks where actor=uid and media_id=p_file;
 return key_path;
end $$;
create function public.sampling_pattern_get(p_path text) returns text language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=public.sampling_require_role(false);
begin
 return (select 'data:'||f.mime||';base64,'||translate(encode(f.body,'base64'),E'\r\n','') from public.sampling_pattern_files f join public.sampling_attempts a on a.id=f.attempt_id where f.path=p_path and (f.actor=uid or a.proof_pola=f.path));
end $$;
create function public.sampling_waiting_bundle(p_input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=public.sampling_require_role(true); rid uuid; aid uuid; k uuid; rec public.sampling_action_receipts; req public.sampling_requests; a public.sampling_attempts; common jsonb; result jsonb; proof text; ver int;
begin
 perform public.sampling_check_keys(p_input,array['requestId','attemptId','actionKey','expectedRevision','proofPola','polaMaster','draft','verdict']);
 if octet_length(p_input::text)>262144 then raise exception 'INVALID_INPUT';end if;
 rid:=public.sampling_uuid(p_input->'requestId');aid:=public.sampling_uuid(p_input->'attemptId');k:=public.sampling_uuid(p_input->'actionKey');
 perform pg_advisory_xact_lock(hashtextextended(uid::text||k::text,0));
 if exists(select from public.sampling_deletion_receipts where actor_id=uid and action_key=k) then raise exception 'ACTION_KEY_REUSED';end if;
 select * into rec from public.sampling_action_receipts where actor_id=uid and action_key=k;
 if found then
  if rec.result->>'deleted'='true' then raise exception 'SAMPLE_DELETED';end if;
  if rec.action_type<>'waiting-bundle' or rec.input<>p_input then raise exception 'ACTION_KEY_REUSED';end if;
  return rec.result;
 end if;
 select * into req from public.sampling_requests where id=rid for update;
 if not found or req.active_attempt_id is distinct from aid or req.stage<>'WAITING_CONFIRMATION' then raise exception 'INVALID_STATE';end if;
 if req.revision is distinct from public.sampling_int(p_input->'expectedRevision') then raise exception 'STALE_REVISION';end if;
 select * into strict a from public.sampling_attempts where id=aid and request_id=rid and decision is null and stage='WAITING_CONFIRMATION';
 proof:=p_input->>'proofPola';
 if proof is not null and proof is distinct from a.proof_pola and not exists(select from public.sampling_pattern_files where attempt_id=aid and path=proof and actor=uid) then raise exception 'UNVERIFIED_MEDIA';end if;
 common:=jsonb_build_object('requestId',rid,'attemptId',aid);
 ver:=req.revision;
 perform public.sampling_waiting_details_save(common||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',ver,'proofPola',p_input->'proofPola','polaMaster',p_input->'polaMaster'));
 ver:=ver+1;
 if p_input->'draft'<>'null'::jsonb then
  perform public.sampling_check_keys(p_input->'draft',array['materialSource','lines','expectedBomRevision']);
  perform public.sampling_save_bom_draft(common||(p_input->'draft')||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',ver));
  ver:=ver+1;
 end if;
 if p_input->'verdict'<>'null'::jsonb then
  perform public.sampling_check_keys(p_input->'verdict',array['decision','audit']);
  perform public.sampling_record_decision(common||(p_input->'verdict')||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',ver));
  ver:=ver+1;
 end if;
 result:=jsonb_build_object('actionKey',k,'requestId',rid,'appliedRevision',ver,'request',public.sampling_project(rid));
 insert into public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) values(uid,k,'waiting-bundle',p_input,rid,result);
 return result;
end $$;
revoke all on function public.sampling_pattern_upload(uuid,uuid,uuid,text,int), public.sampling_pattern_get(text), public.sampling_waiting_bundle(jsonb) from public,anon,authenticated;
grant execute on function public.sampling_pattern_upload(uuid,uuid,uuid,text,int), public.sampling_pattern_get(text), public.sampling_waiting_bundle(jsonb) to authenticated;
notify pgrst,'reload schema';
