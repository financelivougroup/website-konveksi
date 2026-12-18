begin;
do $$
declare rid uuid:=gen_random_uuid();aid uuid:=gen_random_uuid();actor_id uuid; p text:=rid||'/'||aid||'/'||gen_random_uuid()||'.png'; data text:='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='; ref jsonb; payload jsonb;begin
 select id into strict actor_id from profiles where username='admin' and role='owner';perform set_config('request.jwt.claim.sub',actor_id::text,true);
 insert into sampling_requests(id,client_id,product,stage,sample_code,revision,created_by,active_attempt_id) values(rid,(select id from register_client limit 1),'Test upload','PROGRESS','SMPL_QA-98765_AT-1',1,actor_id,aid);
 insert into sampling_attempts(id,request_id,sequence,stage,sample_code,created_by) values(aid,rid,1,'PROGRESS','SMPL_QA-98765_AT-1',actor_id);
 ref:=jsonb_build_object('requestId',rid,'attemptId',aid,'path',p,'contentType','image/png','sizeBytes',length(decode(data,'base64')));
 perform sampling_local_put(ref,0,data);
 if sampling_local_get(p) is distinct from 'data:image/png;base64,'||data then raise exception 'file mismatch';end if;
 payload:=jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'attemptId',aid,'expectedRevision',1,'completionDate',current_date,'note','','mediaRefs',jsonb_build_array((ref-'requestId'-'attemptId')||jsonb_build_object('mediaType','PHOTO')));
 perform sampling_progress_save(payload);
 perform sampling_progress_submit(payload||jsonb_build_object('expectedRevision',2,'actionKey',gen_random_uuid()));
 if sampling_project(rid)->>'stage' is distinct from 'WAITING_CONFIRMATION' or sampling_local_get(p) is null then raise exception 'submit failed';end if;
end $$;
select 'PASS' result;
rollback;