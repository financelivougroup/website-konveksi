begin;
create temporary sequence test_bundle_master start 1900000;
alter table public.master_products alter column id set default nextval('pg_temp.test_bundle_master');
do $$
declare actor uuid; rid uuid:=gen_random_uuid(); aid uuid:=gen_random_uuid(); fid uuid:=gen_random_uuid(); photo text:='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='; path text; payload jsonb; bad jsonb; res jsonb;
begin
 select id into strict actor from profiles where username='admin' and role='owner';perform set_config('request.jwt.claim.sub',actor::text,true);
 insert into sampling_requests(id,client_id,product,stage,sample_code,revision,created_by,active_attempt_id) values(rid,(select id from register_client limit 1),'QA waiting','WAITING_CONFIRMATION','SMPL_QA-13579_AT-1',1,actor,aid);
 insert into sampling_attempts(id,request_id,sequence,stage,sample_code,created_by) values(aid,rid,1,'WAITING_CONFIRMATION','SMPL_QA-13579_AT-1',actor);
 perform design_media_chunk(fid,0,photo);
 path:=sampling_pattern_upload(rid,aid,fid,'image/png',1);
 if sampling_pattern_get(path) is distinct from 'data:image/png;base64,'||photo then raise exception 'proof';end if;
 payload:=jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'attemptId',aid,'expectedRevision',1,'proofPola',path,'polaMaster','QA','draft',jsonb_build_object('materialSource','CLIENT','expectedBomRevision',0,'lines',(select jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'category',cat,'materialId','xx','quantity',1,'unit',case when cat in ('LABEL BRAND','RESLETING') then 'pcs' else 'm' end)) from unnest(array['FABRIC','LABEL BRAND','RESLETING','BENANG JAHIT','BENANG OBRAS']) cat)),'verdict','{"decision":"APPROVED","audit":{"note":"","clientReportedDate":null,"evidenceRef":null}}'::jsonb);
 begin perform sampling_waiting_bundle(jsonb_set(payload,'{draft,lines,0,quantity}','0'));raise exception 'unexpected';exception when others then if sqlerrm not like 'INVALID_INPUT%' then raise;end if;end;
 if (select revision from sampling_requests where id=rid)<>1 then raise exception 'partial write';end if;
 res:=sampling_waiting_bundle(payload);
 if res is distinct from sampling_waiting_bundle(payload) or res#>>'{request,attempts,0,decision,value}' is distinct from 'APPROVED' or res#>>'{request,attempts,0,proofPola}' is distinct from path or res#>>'{request,attempts,0,polaMaster}' is distinct from 'QA' or jsonb_array_length(res#>'{request,attempts,0,bomRevisions,0,lines}') is distinct from 5 or res->>'appliedRevision' is distinct from '4' then raise exception 'bundle mismatch';end if;

 -- Sesudah disetujui, foto pola masih bisa dilengkapi. Pola Master dan foto yang tidak pernah diunggah ditolak.
 fid:=gen_random_uuid();perform design_media_chunk(fid,0,photo);path:=sampling_pattern_upload(rid,aid,fid,'image/png',1);
 payload:=jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'attemptId',aid,'expectedRevision',4,'proofPola',path,'polaMaster','QA');
 foreach bad in array array[payload||'{"polaMaster":"lain"}',payload||'{"proofPola":null}',payload||jsonb_build_object('proofPola',rid||'/'||aid||'/pola/'||gen_random_uuid())] loop
  begin perform sampling_waiting_details_save(bad);raise exception 'unexpected';exception when others then if sqlerrm<>'INVALID_STATE' then raise;end if;end;
 end loop;
 res:=sampling_waiting_details_save(payload);
 if res->>'appliedRevision' is distinct from '5' or res#>>'{request,attempts,0,proofPola}' is distinct from path or res#>>'{request,attempts,0,decision,value}' is distinct from 'APPROVED' or res#>>'{request,attempts,0,polaMaster}' is distinct from 'QA' or jsonb_array_length(res#>'{request,attempts,0,bomRevisions}') is distinct from 1 then raise exception 'proof after approval: %',res;end if;

 -- BOM dikonfirmasi: tertutup lagi.
 perform sampling_confirm_bom(jsonb_build_object('actionKey',gen_random_uuid(),'requestId',rid,'attemptId',aid,'expectedRevision',5,'bomRevision',1,'audit','{"note":"","clientReportedDate":"2026-12-25","evidenceRef":null}'::jsonb));
 fid:=gen_random_uuid();perform design_media_chunk(fid,0,photo);
 begin perform sampling_pattern_upload(rid,aid,fid,'image/png',1);raise exception 'unexpected';exception when others then if sqlerrm<>'INVALID_STATE' then raise;end if;end;
 begin perform sampling_waiting_details_save(payload||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',6));raise exception 'unexpected';exception when others then if sqlerrm<>'INVALID_STATE' then raise;end if;end;
end $$;
select 'PASS' result;
rollback;