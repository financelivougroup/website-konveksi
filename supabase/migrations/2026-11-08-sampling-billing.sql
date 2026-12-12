-- Sampling invoices are independent from production work-order invoices.
BEGIN;
CREATE SEQUENCE public.sampling_invoice_code_seq;
CREATE TABLE public.sampling_invoices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_code text NOT NULL UNIQUE,
 client_id bigint NOT NULL REFERENCES public.register_client(id) ON DELETE RESTRICT,
 total_rupiah bigint NOT NULL CHECK(total_rupiah>0 AND total_rupiah<=9007199254740991),
 issued_by uuid NOT NULL REFERENCES public.profiles(id), issued_at timestamptz NOT NULL DEFAULT now(),
 action_key uuid NOT NULL, input jsonb NOT NULL, UNIQUE(issued_by,action_key)
);
CREATE TABLE public.sampling_invoice_items (
 invoice_id uuid NOT NULL REFERENCES public.sampling_invoices(id) ON DELETE RESTRICT,
 attempt_id uuid PRIMARY KEY REFERENCES public.sampling_attempts(id) ON DELETE RESTRICT,
 amount_rupiah bigint NOT NULL CHECK(amount_rupiah>0 AND amount_rupiah<=9007199254740991)
);
ALTER TABLE public.sampling_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sampling_invoice_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sampling_invoices,public.sampling_invoice_items FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE public.sampling_invoice_code_seq FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.sampling_invoice_project(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',i.id::text,'invoiceCode',i.invoice_code,'clientId',i.client_id::text,'totalRupiah',i.total_rupiah,
 'issuedBy',i.issued_by::text,'issuedAt',i.issued_at,'items',(SELECT jsonb_agg(jsonb_build_object('attemptId',x.attempt_id::text,'requestId',r.id::text,'sampleCode',r.sample_code,'amountRupiah',x.amount_rupiah) ORDER BY x.attempt_id)
 FROM public.sampling_invoice_items x JOIN public.sampling_attempts a ON a.id=x.attempt_id JOIN public.sampling_requests r ON r.id=a.request_id WHERE x.invoice_id=i.id)) FROM public.sampling_invoices i WHERE i.id=p_id;
$$;
CREATE FUNCTION public.sampling_billing_get(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE rid uuid; items jsonb; invoices jsonb;
BEGIN
 PERFORM public.sampling_require_role(false); PERFORM public.sampling_check_keys(p_input,ARRAY['requestId']); rid:=public.sampling_uuid(p_input->'requestId');
 IF NOT EXISTS(SELECT 1 FROM public.sampling_requests WHERE id=rid) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('attemptId',a.id::text,'requestId',r.id::text,'sampleCode',r.sample_code,'clientId',r.client_id::text,
 'amountRupiah',COALESCE(x.amount_rupiah,0),'billed',x.attempt_id IS NOT NULL) ORDER BY a.sequence),'[]'::jsonb) INTO items
 FROM public.sampling_attempts a JOIN public.sampling_requests r ON r.id=a.request_id LEFT JOIN public.sampling_invoice_items x ON x.attempt_id=a.id WHERE a.request_id=rid;
 SELECT COALESCE(jsonb_agg(public.sampling_invoice_project(q.invoice_id) ORDER BY q.invoice_id),'[]'::jsonb) INTO invoices FROM
 (SELECT DISTINCT x.invoice_id FROM public.sampling_invoice_items x JOIN public.sampling_attempts a ON a.id=x.attempt_id WHERE a.request_id=rid) q;
 RETURN jsonb_build_object('candidates',items,'invoices',invoices);
END $$;
CREATE FUNCTION public.sampling_invoice_get(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v jsonb;
BEGIN PERFORM public.sampling_require_role(false); PERFORM public.sampling_check_keys(p_input,ARRAY['invoiceId']); v:=public.sampling_invoice_project(public.sampling_uuid(p_input->'invoiceId')); IF v IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF; RETURN v; END $$;
CREATE FUNCTION public.sampling_invoice_issue(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid; role_name text; key uuid; cid bigint; inv public.sampling_invoices%ROWTYPE; x jsonb; total numeric:=0; n integer; aid uuid; amount bigint;
BEGIN
 actor:=public.sampling_require_role(false); SELECT role INTO role_name FROM public.profiles WHERE id=actor;
 IF role_name NOT IN ('owner','finance') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','clientId','items']); key:=public.sampling_uuid(p_input->'actionKey');
 IF jsonb_typeof(p_input->'clientId') IS DISTINCT FROM 'string' OR (p_input->>'clientId') !~ '^(0|[1-9][0-9]*|-[1-9][0-9]*)$' THEN RAISE EXCEPTION 'INVALID_INPUT: client'; END IF;
 cid:=(p_input->>'clientId')::bigint;
 PERFORM pg_advisory_xact_lock(hashtextextended('sampling-invoice:'||actor::text||key::text,0));
 SELECT * INTO inv FROM public.sampling_invoices WHERE issued_by=actor AND action_key=key;
 IF FOUND THEN IF inv.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF; RETURN public.sampling_invoice_project(inv.id); END IF;
 IF jsonb_typeof(p_input->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'items')<1 OR jsonb_array_length(p_input->'items')>500 THEN RAISE EXCEPTION 'INVALID_INPUT: items'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p_input->'items') LOOP
 PERFORM public.sampling_check_keys(x,ARRAY['attemptId','amountRupiah']); aid:=public.sampling_uuid(x->'attemptId');
 IF jsonb_typeof(x->'amountRupiah') IS DISTINCT FROM 'number' OR (x->>'amountRupiah') !~ '^[1-9][0-9]*$' THEN RAISE EXCEPTION 'INVALID_INPUT: amount'; END IF;
 amount:=(x->>'amountRupiah')::bigint; total:=total+amount;
 IF amount>9007199254740991 OR total>9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT: unsafe amount'; END IF;
 END LOOP;
 SELECT count(DISTINCT value->>'attemptId') INTO n FROM jsonb_array_elements(p_input->'items');
 IF n<>jsonb_array_length(p_input->'items') THEN RAISE EXCEPTION 'INVALID_INPUT: duplicate attempts'; END IF;
 -- Deterministic row locks serialize overlapping invoices; unique attempt PK is final protection.
 PERFORM a.id FROM public.sampling_attempts a JOIN public.sampling_requests r ON r.id=a.request_id
 WHERE a.id IN (SELECT (value->>'attemptId')::uuid FROM jsonb_array_elements(p_input->'items')) ORDER BY a.id FOR UPDATE OF a;
 SELECT count(*) INTO n FROM public.sampling_attempts a JOIN public.sampling_requests r ON r.id=a.request_id
 WHERE r.client_id=cid AND a.id IN (SELECT (value->>'attemptId')::uuid FROM jsonb_array_elements(p_input->'items'));
 IF n<>jsonb_array_length(p_input->'items') THEN RAISE EXCEPTION 'INVALID_INPUT: missing or mixed-client attempts'; END IF;
 IF EXISTS(SELECT 1 FROM public.sampling_invoice_items WHERE attempt_id IN (SELECT (value->>'attemptId')::uuid FROM jsonb_array_elements(p_input->'items'))) THEN RAISE EXCEPTION 'ALREADY_BILLED'; END IF;
 INSERT INTO public.sampling_invoices(invoice_code,client_id,total_rupiah,issued_by,action_key,input)
 VALUES('SINV-'||nextval('public.sampling_invoice_code_seq'),cid,total::bigint,actor,key,p_input) RETURNING * INTO inv;
 INSERT INTO public.sampling_invoice_items(invoice_id,attempt_id,amount_rupiah)
 SELECT inv.id,(value->>'attemptId')::uuid,(value->>'amountRupiah')::bigint FROM jsonb_array_elements(p_input->'items');
 RETURN public.sampling_invoice_project(inv.id);
END $$;
REVOKE ALL ON FUNCTION public.sampling_invoice_project(uuid),public.sampling_billing_get(jsonb),public.sampling_invoice_get(jsonb),public.sampling_invoice_issue(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sampling_billing_get(jsonb),public.sampling_invoice_get(jsonb),public.sampling_invoice_issue(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
