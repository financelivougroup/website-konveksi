-- Assign one immutable number per transaction, independent counters across all dates and clients.
LOCK TABLE public.delivery_notes, public.receive_deliveries IN ACCESS EXCLUSIVE MODE;
CREATE TABLE IF NOT EXISTS public.document_sequences (
 kind text PRIMARY KEY CHECK (kind IN ('IN','SJ')), last_seq bigint NOT NULL CHECK(last_seq>0)
);
ALTER TABLE public.document_sequences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_sequences FROM PUBLIC,anon,authenticated;
ALTER TABLE public.receive_deliveries ADD COLUMN IF NOT EXISTS receipt_no text,
 ADD COLUMN IF NOT EXISTS original_receipt_no text;
CREATE OR REPLACE FUNCTION public.warehouse_doc_next(k text,client_name text,dt date) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE code text; n bigint;
BEGIN
 SELECT CASE WHEN count(*)=1 THEN upper(regexp_replace(max(kode_client),'[[:space:]]','','g')) END INTO code
 FROM public.register_client WHERE lower(btrim(nama_client))=lower(btrim(client_name));
 IF code IS NULL OR code !~ '^[A-Z0-9]+(-[A-Z0-9]+)*$' OR dt IS NULL OR NOT isfinite(dt) THEN
   RAISE EXCEPTION 'WAREHOUSE_CLIENT_OR_DATE_INVALID'; END IF;
 INSERT INTO public.document_sequences AS s VALUES(k,1) ON CONFLICT(kind) DO UPDATE SET last_seq=s.last_seq+1 RETURNING last_seq INTO n;
 RETURN k||'/'||code||'/'||to_char(dt,'DDMMYY')||'/'||lpad(n::text,greatest(3,length(n::text)),'0');
END $$;
REVOKE ALL ON FUNCTION public.warehouse_doc_next(text,text,date) FROM PUBLIC,anon,authenticated;
DO $$ DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM public.delivery_notes WHERE number !~ '^SJ/[^/]+/[0-9]{6}/[0-9]{3,}$' ORDER BY created_at,id LOOP
   UPDATE public.delivery_notes SET original_number=coalesce(original_number,number),number=public.warehouse_doc_next('SJ',r.client,r.ship_date) WHERE id=r.id;
 END LOOP;
 FOR r IN SELECT e.*,o.brand FROM public.receive_deliveries e LEFT JOIN public.production_orders o ON o.id=e.order_id
   WHERE receipt_no IS NULL AND jsonb_array_length(e.payload->'lines')>0 ORDER BY e.created_at,e.action_key LOOP
   UPDATE public.receive_deliveries SET original_receipt_no='IN/'||r.order_id||'/'||r.revision::text,
     receipt_no=public.warehouse_doc_next('IN',r.brand,(r.payload->>'date')::date) WHERE action_key=r.action_key;
 END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS warehouse_receipt_serial ON public.receive_deliveries ((split_part(receipt_no,'/',4)::bigint)) WHERE receipt_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS warehouse_delivery_serial ON public.delivery_notes ((nullif(split_part(number,'/',4),'')::bigint));
CREATE OR REPLACE FUNCTION public.warehouse_doc_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='delivery_notes' THEN
   IF NEW.number IS DISTINCT FROM OLD.number OR NEW.original_number IS DISTINCT FROM OLD.original_number THEN RAISE EXCEPTION 'DOCUMENT_NUMBER_LOCKED'; END IF;
 ELSIF TG_OP='INSERT' THEN
   NEW.original_receipt_no:=NULL; NEW.receipt_no:=NULL;
   IF jsonb_array_length(NEW.payload->'lines')>0 THEN
     NEW.receipt_no:=public.warehouse_doc_next('IN',(SELECT brand FROM public.production_orders WHERE id=NEW.order_id),(NEW.payload->>'date')::date);
   END IF;
 ELSIF NEW.receipt_no IS DISTINCT FROM OLD.receipt_no OR NEW.original_receipt_no IS DISTINCT FROM OLD.original_receipt_no THEN RAISE EXCEPTION 'DOCUMENT_NUMBER_LOCKED';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.warehouse_doc_guard() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE TRIGGER warehouse_doc_guard BEFORE UPDATE ON public.delivery_notes FOR EACH ROW EXECUTE FUNCTION public.warehouse_doc_guard();
CREATE OR REPLACE TRIGGER warehouse_doc_guard BEFORE INSERT OR UPDATE ON public.receive_deliveries FOR EACH ROW EXECUTE FUNCTION public.warehouse_doc_guard();
-- Preserve the installed validation, access, locking, inventory and replay contracts.
DO $$ DECLARE src text; old_block text:=$old$ INSERT INTO public.delivery_counter VALUES(period_id,1) ON CONFLICT(period) DO UPDATE SET n=public.delivery_counter.n+1 RETURNING n INTO seq;
 num:='SJ/'||period_id||'/'||lpad(seq::text,greatest(5,length(seq::text)),'0');$old$;
BEGIN
 src:=pg_get_functiondef('public.delivery_create(jsonb)'::regprocedure);
 IF position(old_block in src)>0 THEN
   src:=replace(src,old_block,$new$ num:=public.warehouse_doc_next('SJ',customer,dt);$new$);
   EXECUTE replace(src,$unused$period_id text:=to_char(today,'YYYYMM'); seq bigint;$unused$,'');
 ELSIF position('warehouse_doc_next' in src)=0 THEN RAISE EXCEPTION 'Unexpected delivery_create'; END IF;
 src:=pg_get_functiondef('public.receive_warehouse_history()'::regprocedure);
 src:=replace(src,$legacy$'IN/'||order_id||'/'||revision::text as receipt_no$legacy$,'receipt_no');
 src:=replace(src,'order by dt desc nulls last',$sort$order by split_part(e.receipt_no,'/',4)::bigint desc nulls last,dt desc nulls last$sort$);
 IF position('split_part(e.receipt_no' in src)=0 OR position('revision::text as receipt_no' in src)>0 THEN RAISE EXCEPTION 'Unexpected warehouse history'; END IF;
 EXECUTE src;
END $$;
NOTIFY pgrst,'reload schema';
