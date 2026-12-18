begin;
create temp sequence qa_prod start 1800000;
alter table master_products alter column id set default nextval('pg_temp.qa_prod');
alter table design_intake alter column id restart with 1800000;
do $$
declare actor_id uuid; cid bigint; draft int; req uuid:=gen_random_uuid(); file_id uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); aid uuid:=gen_random_uuid(); pic text:='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='; m jsonb; wc text; promoted int; before_count int;
begin
 select id into strict actor_id from profiles where username='admin' and role='owner';select id into strict cid from register_client where kode_client='01-LVU';
 perform set_config('request.jwt.claim.sub',actor_id::text,true);
 before_count:=jsonb_array_length(design_register_list());
 perform design_media_chunk(file_id,0,left(pic,60));perform design_media_chunk(file_id,1,substr(pic,61));
 m:=jsonb_build_array(jsonb_build_object('id',file_id,'name','qa.png','chunkCount',2,'drawing','[]'::jsonb));
 draft:=design_register_create(req,'Test intake 18','AD_LVU-99991',m);
 if draft>=0 or design_register_create(req,'Test intake 18','AD_LVU-99991',m)<>draft or design_media_content(file_id) is distinct from pic or not exists(select from jsonb_array_elements(design_register_list()) x where x->>'id'=draft::text and x->>'kodeProduk' is null) then raise exception 'draft';end if;
 begin perform design_register_create(gen_random_uuid(),'Other test','SMPL_LVU-99991','[]');raise exception 'duplicate';exception when others then if sqlerrm<>'DUPLICATE_DESIGN' then raise;end if;end;
 wc:=sampling_allocate_code(cid,'Test intake 18');if wc<>'SMPL_LVU-99991_AT-1' then raise exception 'wrong attempt';end if;
 insert into sampling_requests(id,client_id,product,stage,sample_code,revision,created_by,active_attempt_id) values(rid,cid,'Test intake 18','WAITING_CONFIRMATION',wc,2,actor_id,aid);
 insert into sampling_attempts(id,request_id,sequence,stage,sample_code,created_by,decision) values(aid,rid,1,'WAITING_CONFIRMATION',wc,actor_id,jsonb_build_object('value','APPROVED','audit',jsonb_build_object('recordedAt',now(),'recordedBy',actor_id,'clientReportedDate',null,'note','','evidenceRef',null)));
 select master_id into promoted from design_intake where id=-draft;
 if promoted is null or jsonb_array_length(design_register_list())<>before_count+1 or design_media_list(promoted)#>>'{0,id}' is distinct from file_id::text or not exists(select from jsonb_array_elements(design_register_list()) x where x->>'id'=promoted::text and x->>'kodeProduk' like 'P%' and x->>'sampleCode'='AD_LVU-99991') then raise exception 'promote';end if;
end $$;
select 'PASS' result;
rollback;
