BEGIN;
-- Minimal deletion receipts retain retry identity, not deleted BOM/attempt aggregates.
CREATE TABLE public.sampling_deletion_receipts (
 actor_id uuid NOT NULL REFERENCES public.profiles(id), action_key uuid NOT NULL,
 request_id uuid NOT NULL UNIQUE, input jsonb NOT NULL, result jsonb NOT NULL,
 deleted_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(actor_id,action_key)
);
ALTER TABLE public.sampling_deletion_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sampling_deletion_receipts FROM PUBLIC,anon,authenticated;
ALTER TABLE public.sampling_action_receipts DROP CONSTRAINT sampling_action_receipts_request_id_fkey;
ALTER TABLE public.sampling_action_receipts ALTER COLUMN request_id DROP NOT NULL;
ALTER TABLE public.sampling_action_receipts ADD CONSTRAINT sampling_action_receipts_request_id_fkey FOREIGN KEY(request_id) REFERENCES public.sampling_requests(id) ON DELETE SET NULL;
DO $$ DECLARE f text; BEGIN
 SELECT pg_get_functiondef('public.sampling_mutate(text,jsonb)'::regprocedure) INTO f;
 IF position('RETURN rec.result;' IN f)=0 THEN RAISE EXCEPTION 'Missing mutation receipt anchor'; END IF;
 f:=replace(f,'RETURN rec.result;','IF rec.result->>''deleted''=''true'' THEN RAISE EXCEPTION ''SAMPLE_DELETED''; END IF; RETURN rec.result;');
 IF position('SELECT * INTO rec FROM public.sampling_action_receipts' IN f)=0 THEN RAISE EXCEPTION 'Missing action lookup anchor'; END IF;
 f:=replace(f,'SELECT * INTO rec FROM public.sampling_action_receipts','IF EXISTS(SELECT 1 FROM public.sampling_deletion_receipts WHERE actor_id=actor AND action_key=key) THEN RAISE EXCEPTION ''ACTION_KEY_REUSED''; END IF; SELECT * INTO rec FROM public.sampling_action_receipts');
 EXECUTE f;
END $$;
CREATE FUNCTION public.sampling_request_delete(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE actor uuid; k uuid; rid uuid; req public.sampling_requests%ROWTYPE; rec public.sampling_deletion_receipts%ROWTYPE; result jsonb;
BEGIN
 actor:=public.sampling_require_role(false);
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN ('owner','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','confirmationCode']);
 k:=public.sampling_uuid(p_input->'actionKey'); rid:=public.sampling_uuid(p_input->'requestId');
 PERFORM public.sampling_int(p_input->'expectedRevision');
 IF jsonb_typeof(p_input->'confirmationCode') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||k::text,0));
 SELECT * INTO rec FROM public.sampling_deletion_receipts WHERE actor_id=actor AND action_key=k;
 IF FOUND THEN IF rec.input IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF; RETURN rec.result; END IF;
 IF EXISTS(SELECT 1 FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=k) THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.sample_code IS DISTINCT FROM p_input->>'confirmationCode' THEN RAISE EXCEPTION 'CONFIRMATION_MISMATCH'; END IF;
 -- Same parent lock as mutations/production selection, then attempt locks as billing.
 PERFORM id FROM public.sampling_attempts WHERE request_id=rid ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.sampling_invoice_items i JOIN public.sampling_attempts a ON a.id=i.attempt_id WHERE a.request_id=rid) THEN RAISE EXCEPTION 'SAMPLE_ALREADY_BILLED'; END IF;
 IF EXISTS(SELECT 1 FROM public.production_orders WHERE sampling_bom_snapshot->'source'->>'requestId'=rid::text) THEN RAISE EXCEPTION 'SAMPLE_USED_IN_PRODUCTION'; END IF;
 result:=jsonb_build_object('actionKey',k::text,'requestId',rid::text,'deleted',true);
 INSERT INTO public.sampling_deletion_receipts(actor_id,action_key,request_id,input,result) VALUES(actor,k,rid,p_input,result);
 -- Retain create keys so delayed create retries cannot recreate the deleted request.
 UPDATE public.sampling_action_receipts SET result=jsonb_build_object('actionKey',action_key::text,'requestId',rid::text,'deleted',true),input=CASE WHEN action_type='create' THEN input ELSE jsonb_build_object('deleted',true) END WHERE request_id=rid;
 UPDATE public.sampling_requests SET active_attempt_id=NULL WHERE id=rid;
 DELETE FROM public.sampling_bom_revisions WHERE request_id=rid;
 DELETE FROM public.sampling_attempts WHERE request_id=rid;
 DELETE FROM public.sampling_requests WHERE id=rid;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.sampling_request_delete(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sampling_request_delete(jsonb) TO authenticated;
COMMIT;
