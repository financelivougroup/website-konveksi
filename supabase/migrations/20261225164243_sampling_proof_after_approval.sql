-- Sample impor yang sudah disetujui client belum punya foto pola, tetapi unggahannya ditolak
-- karena hanya dibuka sebelum ada keputusan. Sekarang fotonya bisa dilengkapi sampai BOM
-- dikonfirmasi. Keputusan client dan Pola Master tetap terkunci.
CREATE OR REPLACE FUNCTION public.sampling_pattern_upload(p_request uuid, p_attempt uuid, p_file uuid, p_mime text, p_count integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=public.sampling_require_role(true); key_path text:=p_request||'/'||p_attempt||'/pola/'||p_file; encoded text; n int; bytes bytea;
begin
  perform public.dashboard_access_require('sampling','t');
 if p_mime is null or p_mime not in ('image/jpeg','image/png','image/webp') or p_count is null or p_count not between 1 and 59 then raise exception 'INVALID_FILE';end if;
 perform 1 from public.sampling_requests r join public.sampling_attempts a on a.id=r.active_attempt_id and a.request_id=r.id where r.id=p_request and a.id=p_attempt and r.stage='WAITING_CONFIRMATION' and a.stage=r.stage and (a.decision is null or a.decision->>'value'='APPROVED') for update of r;
 if not found then raise exception 'INVALID_STATE';end if;
 select count(*),string_agg(part,'' order by idx) into n,encoded from public.design_chunks where actor=uid and media_id=p_file and idx<p_count;
 if n<>p_count then raise exception 'INVALID_FILE';end if;
 perform public.register_check_file('data:'||p_mime||';base64,'||encoded,20971520,false);
 bytes:=decode(encoded,'base64');
 insert into public.sampling_pattern_files(path,attempt_id,actor,mime,body) values(key_path,p_attempt,uid,p_mime,bytes) on conflict do nothing;
 if not exists(select from public.sampling_pattern_files where path=key_path and actor=uid and mime=p_mime and body=bytes) then raise exception 'MEDIA_CONFLICT';end if;
 delete from public.design_chunks where actor=uid and media_id=p_file;
 return key_path;
end $function$;

CREATE OR REPLACE FUNCTION public.sampling_waiting_details_save(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid; k uuid; rid uuid; aid uuid; req public.sampling_requests%ROWTYPE;
 rec public.sampling_action_receipts%ROWTYPE; result jsonb;
BEGIN
  perform public.dashboard_access_require('sampling','t');
 actor:=public.sampling_require_role(true);
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: payload too large'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','proofPola','polaMaster']);
 k:=public.sampling_uuid(p_input->'actionKey'); rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId');
 PERFORM public.sampling_int(p_input->'expectedRevision');
 IF p_input->'proofPola'<>'null'::jsonb AND (jsonb_typeof(p_input->'proofPola') IS DISTINCT FROM 'string' OR btrim(p_input->>'proofPola')='') THEN
  RAISE EXCEPTION 'INVALID_INPUT: proofPola' USING ERRCODE='22023'; END IF;
 IF p_input->'polaMaster'<>'null'::jsonb AND (jsonb_typeof(p_input->'polaMaster') IS DISTINCT FROM 'string' OR length(p_input->>'polaMaster')>20000) THEN
  RAISE EXCEPTION 'INVALID_INPUT: polaMaster' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||k::text,0));
 IF EXISTS(SELECT 1 FROM public.sampling_deletion_receipts WHERE actor_id=actor AND action_key=k) THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
 SELECT * INTO rec FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=k;
 IF FOUND THEN
  IF rec.result->>'deleted'='true' THEN RAISE EXCEPTION 'SAMPLE_DELETED'; END IF;
  IF rec.action_type<>'waiting-details' OR rec.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
  RETURN rec.result;
 END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.stage<>'WAITING_CONFIRMATION' OR req.active_attempt_id IS DISTINCT FROM aid
  OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts a WHERE a.id=aid AND a.request_id=rid AND a.stage='WAITING_CONFIRMATION' AND (a.decision IS NULL
   -- Sudah disetujui client: yang masih boleh dilengkapi hanya foto pola yang sudah terunggah.
   OR (a.decision->>'value'='APPROVED' AND a.pola_master IS NOT DISTINCT FROM p_input->>'polaMaster'
    AND EXISTS(SELECT 1 FROM public.sampling_pattern_files f WHERE f.attempt_id=a.id AND f.path=p_input->>'proofPola')))) THEN
  RAISE EXCEPTION 'INVALID_STATE'; END IF;
 UPDATE public.sampling_attempts SET proof_pola=CASE WHEN p_input->'proofPola'='null'::jsonb THEN NULL ELSE p_input->>'proofPola' END,
  pola_master=CASE WHEN p_input->'polaMaster'='null'::jsonb THEN NULL ELSE p_input->>'polaMaster' END WHERE id=aid;
 UPDATE public.sampling_requests SET revision=revision+1 WHERE id=rid;
 result:=jsonb_build_object('actionKey',k::text,'requestId',rid::text,'appliedRevision',req.revision+1,'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,k,'waiting-details',p_input,rid,result);
 RETURN result;
END $function$;
