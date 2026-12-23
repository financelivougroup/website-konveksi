-- Per-variation client receipt ledger. Keep legacy completed slips intact.
DO $migration$
DECLARE d text;
BEGIN
 SET LOCAL search_path=public,pg_catalog;
 SET LOCAL lock_timeout='5s';
 ALTER TABLE public.delivery_items ADD COLUMN received_qty integer NOT NULL DEFAULT 0 CHECK(received_qty BETWEEN 0 AND qty);
 CREATE TABLE public.delivery_receipts(
   id uuid PRIMARY KEY, note_id uuid NOT NULL REFERENCES public.delivery_notes(id),
   received_date date NOT NULL, receiver text NOT NULL CHECK(length(trim(receiver)) BETWEEN 1 AND 160),
   actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
   lines jsonb NOT NULL CHECK(jsonb_array_length(lines)>0), photo text, signature text);
 CREATE INDEX delivery_receipts_note ON public.delivery_receipts(note_id,received_date DESC,created_at DESC);
 ALTER TABLE public.delivery_receipts ENABLE ROW LEVEL SECURITY;
 REVOKE ALL ON public.delivery_receipts FROM PUBLIC, anon, authenticated, service_role;
 CREATE TRIGGER control_lock BEFORE INSERT ON public.delivery_receipts FOR EACH ROW EXECUTE FUNCTION public.control_guard('received_date');
 CREATE TRIGGER control_log AFTER INSERT ON public.delivery_receipts FOR EACH ROW EXECUTE FUNCTION public.control_capture('note_id,received_date,receiver,lines','note_id');
 CREATE FUNCTION public.delivery_receive_partial(p_input jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $fn$
 DECLARE a uuid:=public.delivery_actor(true); n public.delivery_notes; prior public.delivery_receipts;
 rid uuid:=(p_input->>'id')::uuid; sid uuid:=(p_input->>'noteId')::uuid; dt date:=(p_input->>'date')::date;
 who text:=trim(p_input->>'receiver'); photo_url text:=p_input->>'photo'; sig text:=p_input->>'signature'; items jsonb:=p_input->'lines'; x jsonb; num integer;
 BEGIN
  IF rid IS NULL OR sid IS NULL OR dt IS NULL OR coalesce(length(who),0) NOT BETWEEN 1 AND 160 OR jsonb_typeof(p_input->'receiver') IS DISTINCT FROM 'string'
   OR p_input - ARRAY['id','noteId','date','receiver','lines','photo','signature'] <> '{}'::jsonb
   OR jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items)=0 THEN RAISE EXCEPTION 'DELIVERY_RECEIPT';END IF;
  SELECT * INTO n FROM public.delivery_notes WHERE id=sid FOR UPDATE;
  IF NOT FOUND OR n.dispatched_date IS NULL OR dt<n.dispatched_date OR dt>(now() AT TIME ZONE 'Asia/Jakarta')::date THEN RAISE EXCEPTION 'DELIVERY_RECEIPT';END IF;
  SELECT * INTO prior FROM public.delivery_receipts WHERE id=rid;
  IF FOUND THEN
   IF (prior.actor,prior.note_id,prior.received_date,prior.receiver,prior.lines,prior.photo,prior.signature) IS NOT DISTINCT FROM (a,sid,dt,who,items,photo_url,sig) THEN RETURN rid;END IF;
   RAISE EXCEPTION 'DELIVERY_CONFLICT';
  END IF;
  IF n.received_date IS NOT NULL THEN RAISE EXCEPTION 'DELIVERY_CONFLICT';END IF;
  IF jsonb_array_length(items)<>(SELECT count(DISTINCT v->>'woId') FROM jsonb_array_elements(items) v) THEN RAISE EXCEPTION 'DELIVERY_RECEIPT'; END IF;
  IF photo_url IS NOT NULL THEN PERFORM public.register_check_file(photo_url,3145728,false);END IF;
  IF sig IS NOT NULL THEN PERFORM public.register_check_file(sig,3145728,false);END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(items) LOOP
    IF x - ARRAY['woId','qty'] <> '{}'::jsonb OR jsonb_typeof(x->'woId') IS DISTINCT FROM 'string' OR jsonb_typeof(x->'qty') IS DISTINCT FROM 'number' OR (x->>'qty') !~ '^[1-9][0-9]{0,9}$' THEN RAISE EXCEPTION 'DELIVERY_RECEIPT'; END IF;
    num:=(x->>'qty')::int;
    UPDATE public.delivery_items SET received_qty=received_qty+num WHERE note_id=sid AND wo_id=x->>'woId' AND qty-received_qty>=num;
    IF NOT FOUND THEN RAISE EXCEPTION 'DELIVERY_CONFLICT';END IF;
  END LOOP;
  INSERT INTO public.delivery_receipts(id,note_id,received_date,receiver,actor,lines,photo,signature) VALUES(rid,sid,dt,who,a,items,photo_url,sig);
  IF NOT EXISTS(SELECT FROM public.delivery_items WHERE note_id=sid AND received_qty<qty) THEN
   UPDATE public.delivery_notes SET (receiver,received_date,confirmed_by,confirmed_at)=(SELECT r.receiver,r.received_date,r.actor,r.created_at FROM public.delivery_receipts r WHERE r.note_id=sid ORDER BY r.received_date DESC,r.created_at DESC LIMIT 1) WHERE id=sid;
  END IF;
  RETURN rid;
 END $fn$;
 CREATE FUNCTION public.delivery_receipt_evidence(p_id uuid,p_kind text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $fn$
 BEGIN PERFORM public.delivery_actor(false);RETURN (SELECT CASE p_kind WHEN 'photo' THEN photo WHEN 'signature' THEN signature END FROM public.delivery_receipts WHERE id=p_id);END $fn$;
 REVOKE ALL ON FUNCTION public.delivery_receive_partial(jsonb),public.delivery_receipt_evidence(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
 GRANT EXECUTE ON FUNCTION public.delivery_receive_partial(jsonb),public.delivery_receipt_evidence(uuid,text) TO authenticated;
 d:=pg_get_functiondef('public.delivery_receive(uuid,text,date,text,text)'::regprocedure);
 IF strpos(d,'IF n.received_date IS NOT NULL THEN')=0 THEN RAISE EXCEPTION 'Review legacy receipt';END IF;
 EXECUTE replace(d,'IF n.received_date IS NOT NULL THEN',$a$IF EXISTS(SELECT FROM public.delivery_receipts WHERE note_id=p_id) THEN RAISE EXCEPTION 'DELIVERY_CONFLICT';END IF;
 IF n.received_date IS NOT NULL THEN$a$);
 d:=pg_get_viewdef('public.delivery_balance'::regclass);
 IF strpos(d,'sum(i.qty) FILTER (WHERE (n.received_date IS NOT NULL))')=0 THEN RAISE EXCEPTION 'Review delivery balance'; END IF;
 EXECUTE 'CREATE OR REPLACE VIEW public.delivery_balance AS '||replace(d,'sum(i.qty) FILTER (WHERE (n.received_date IS NOT NULL))','sum(CASE WHEN n.received_date IS NOT NULL THEN i.qty ELSE i.received_qty END)');
 d:=pg_get_functiondef('public.delivery_read()'::regprocedure);
 d:=replace(d,$a$'plan',b.plan,$a$,$b$'plan',b.plan,'ordered',(SELECT v.quantity FROM public.work_orders w JOIN public.production_order_variations v ON v.id=w.source_variation_id AND v.production_order_id=w.source_order_id WHERE w.id=b.wo AND w.source_order_id=b.po),$b$);
 d:=replace(d,$a$'receivedDate',n.received_date,$a$,$b$'receivedDate',n.received_date,'receipts',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'date',r.received_date,'receiver',r.receiver,'lines',r.lines,'hasPhoto',r.photo IS NOT NULL,'hasSignature',r.signature IS NOT NULL) ORDER BY r.received_date DESC,r.created_at DESC),'[]'::jsonb) FROM public.delivery_receipts r WHERE r.note_id=n.id),$b$);
 d:=replace(d,$a$'qty',qty,'note',note$a$,$b$'qty',qty,'received',CASE WHEN n.received_date IS NOT NULL THEN qty ELSE received_qty END,'note',note$b$);
 IF strpos(d,'''ordered''')=0 OR strpos(d,'''receipts''')=0 OR strpos(d,'received_qty')=0 THEN RAISE EXCEPTION 'Review delivery_read';END IF;
 EXECUTE d;
 NOTIFY pgrst,'reload schema';
END $migration$;
