-- Local Inhouse workbook conversion. One atomic statement; fail closed on a different import.
-- Receipts remain immutable. Internal ordering remains sampling_attempts.sequence;
-- sampling_code_seq is retained for legacy tooling, not used to allocate business numbers.
DO $migration$
DECLARE
  body text;
  fn regprocedure;
  anchor text;
  replacement text;
BEGIN
  IF current_database() <> 'konveksi_local' THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  LOCK TABLE public.sampling_requests, public.sampling_attempts IN ACCESS EXCLUSIVE MODE;
  IF to_regclass('public.sampling_product_numbers') IS NOT NULL THEN
    IF position('sampling_allocate_code' in pg_get_functiondef('public.sampling_mutate(text,jsonb)'::regprocedure))=0
      THEN RAISE EXCEPTION 'INCOMPLETE_CODE_MIGRATION'; END IF;
    RETURN;
  END IF;

  -- Fingerprint of the checked request, client, product, old code and first work-note token.
  IF (SELECT count(*) FROM public.sampling_requests) <> 148 OR
     (SELECT count(*) FROM public.sampling_attempts) <> 148 OR
     (SELECT md5(string_agg(r.id::text||r.sample_code||r.client_id::text||r.product||a.id::text||
        split_part(a.work_note,' · ',1), '|' ORDER BY r.id))
      FROM public.sampling_requests r JOIN public.sampling_attempts a
        ON r.active_attempt_id=a.id AND a.request_id=r.id WHERE a.sequence=1)
      IS DISTINCT FROM '55d7c4153b9589f4fbca609e52d4cffa' THEN
    RAISE EXCEPTION 'SAMPLING_IMPORT_DRIFT';
  END IF;

  CREATE FUNCTION public.sampling_product_key(p_name text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $key$
    SELECT lower(btrim(regexp_replace(p_name,'[[:space:]]+',' ','g')))
  $key$;
  REVOKE ALL ON FUNCTION public.sampling_product_key(text) FROM PUBLIC,anon,authenticated,service_role;

  -- Durable high-water marks survive deletion. Suffix ownership prevents cross-client collisions.
  CREATE TABLE public.sampling_client_numbers (
    client_id bigint PRIMARY KEY,
    suffix text NOT NULL UNIQUE CHECK (suffix ~ '^[A-Z0-9]+$'),
    last_product integer NOT NULL CHECK (last_product >= 0)
  );
  CREATE TABLE public.sampling_product_numbers (
    client_id bigint REFERENCES public.sampling_client_numbers(client_id),
    product_key text CHECK (product_key <> ''),
    product_number integer NOT NULL CHECK (product_number > 0),
    last_attempt integer NOT NULL CHECK (last_attempt > 0),
    PRIMARY KEY (client_id,product_key), UNIQUE (client_id,product_number)
  );
  ALTER TABLE public.sampling_client_numbers ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.sampling_product_numbers ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.sampling_client_numbers,public.sampling_product_numbers FROM PUBLIC,anon,authenticated,service_role;

  ALTER TABLE public.sampling_requests ADD COLUMN legacy_sample_code text UNIQUE;
  ALTER TABLE public.sampling_attempts ADD COLUMN sample_code text UNIQUE
    CHECK (sample_code ~ '^SMPL_[A-Z0-9]+-[0-9]+_AT-[1-9][0-9]*$');
  UPDATE public.sampling_attempts SET sample_code =
    replace(regexp_replace(split_part(work_note,' · ',1),'^AD_','SMPL_'),'LVU_21','LVU-21');
  ALTER TABLE public.sampling_attempts ALTER COLUMN sample_code SET NOT NULL;
  UPDATE public.sampling_requests r SET legacy_sample_code=r.sample_code,sample_code=a.sample_code
    FROM public.sampling_attempts a WHERE a.id=r.active_attempt_id;
  IF EXISTS (SELECT FROM public.sampling_requests r LEFT JOIN public.register_client c ON c.id=r.client_id
    WHERE split_part(split_part(r.sample_code,'_',2),'-',1) IS DISTINCT FROM
      substring(upper(btrim(c.kode_client)) from '([A-Z0-9]+)$')) THEN
    RAISE EXCEPTION 'SAMPLING_CLIENT_CODE_MISMATCH';
  END IF;
  INSERT INTO public.sampling_client_numbers
    SELECT client_id, split_part(split_part(sample_code,'_',2),'-',1),
           max(split_part(split_part(sample_code,'_',2),'-',2)::integer)
    FROM public.sampling_requests GROUP BY 1,2;
  INSERT INTO public.sampling_product_numbers
    SELECT client_id,public.sampling_product_key(product),split_part(split_part(sample_code,'_',2),'-',2)::integer,
           max(split_part(sample_code,'_AT-',2)::integer)
    FROM public.sampling_requests GROUP BY 1,2,3;

  -- Called only from the gated mutation after receipt replay and stage checks.
  CREATE FUNCTION public.sampling_allocate_code(p_client bigint,p_product text) RETURNS text
  LANGUAGE plpgsql SET search_path = pg_catalog AS $allocator$
  DECLARE
    k text := public.sampling_product_key(p_product);
    s text; locked_suffix text; pn integer; an integer;
  BEGIN
    IF nullif(k,'') IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT: product'; END IF;
    SELECT substring(upper(btrim(kode_client)) from '^(?:[A-Z0-9]+-)?([A-Z0-9]+)$') INTO s
      FROM public.register_client WHERE id=p_client FOR SHARE;
    IF s IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT: client code'; END IF;
    INSERT INTO public.sampling_client_numbers(client_id,suffix,last_product) VALUES(p_client,s,0)
      ON CONFLICT (client_id) DO NOTHING;
    SELECT suffix INTO STRICT locked_suffix FROM public.sampling_client_numbers WHERE client_id=p_client FOR UPDATE;
    IF locked_suffix <> s THEN RAISE EXCEPTION 'SAMPLING_CLIENT_SUFFIX_CHANGED'; END IF;
    UPDATE public.sampling_product_numbers SET last_attempt=last_attempt+1
      WHERE client_id=p_client AND product_key=k RETURNING product_number,last_attempt INTO pn,an;
    IF NOT FOUND THEN
      UPDATE public.sampling_client_numbers SET last_product=last_product+1 WHERE client_id=p_client
        RETURNING last_product INTO pn;
      an:=1;
      INSERT INTO public.sampling_product_numbers VALUES(p_client,k,pn,an);
    END IF;
    RETURN format('SMPL_%s-%s_AT-%s',s,CASE WHEN pn<10 THEN '0'||pn ELSE pn::text END,an);
  END $allocator$;
  REVOKE ALL ON FUNCTION public.sampling_allocate_code(bigint,text) FROM PUBLIC,anon,authenticated,service_role;

  -- Preserve all current validations, approval gates, receipt logic, function owners and ACLs.
  FOR fn,anchor,replacement IN SELECT * FROM (VALUES
    ('public.sampling_mutate(text,jsonb)'::regprocedure,
     $old$'SMP-'||nextval('public.sampling_code_seq')$old$,
     $new$public.sampling_allocate_code(cid,p_input->>'product')$new$),
    ('public.sampling_mutate(text,jsonb)'::regprocedure,
     $old$INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,created_by) VALUES(aid,rid,n,'PROGRESS',actor);$old$,
     $new$IF req.active_attempt_id IS NOT NULL THEN
   UPDATE public.sampling_requests SET sample_code=public.sampling_allocate_code(req.client_id,req.product)
     WHERE id=rid RETURNING sample_code INTO req.sample_code;
 END IF;
 INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,created_by,sample_code)
 VALUES(aid,rid,n,'PROGRESS',actor,req.sample_code);$new$),
    ('public.sampling_list(jsonb)'::regprocedure,
     $old$strpos(lower(r.sample_code),term)>0$old$,
     $new$strpos(lower(r.sample_code),term)>0 OR strpos(lower(r.legacy_sample_code),term)>0
    OR EXISTS (SELECT FROM public.sampling_attempts history WHERE history.request_id=r.id AND strpos(lower(history.sample_code),term)>0)$new$),
    ('public.sampling_project(uuid)'::regprocedure,$old$'sequence',a.sequence$old$,$new$'sequence',a.sequence,'sampleCode',a.sample_code$new$),
    ('public.sampling_billing_get(jsonb)'::regprocedure,$old$'sampleCode',r.sample_code$old$,$new$'sampleCode',a.sample_code$new$),
    ('public.sampling_invoice_project(uuid)'::regprocedure,$old$'sampleCode',r.sample_code$old$,$new$'sampleCode',a.sample_code$new$)
  ) AS edits(signature,old_text,new_text) LOOP
    body:=pg_get_functiondef(fn);
    IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'SAMPLING_RPC_DRIFT: %',fn; END IF;
    EXECUTE replace(body,anchor,replacement);
  END LOOP;
  NOTIFY pgrst, 'reload schema';
END $migration$;
