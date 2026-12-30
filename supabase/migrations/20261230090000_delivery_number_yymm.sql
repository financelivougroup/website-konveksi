-- Change only the SJ date component. Preserve the original client snapshot and serial.
LOCK TABLE public.delivery_notes IN ACCESS EXCLUSIVE MODE;
DO $migration$
DECLARE src text := pg_get_functiondef('public.warehouse_doc_next(text,text,date)'::regprocedure);
BEGIN
 IF position($old$to_char(dt,'DDMMYY')$old$ in src)>0 THEN
   EXECUTE replace(src,$old$to_char(dt,'DDMMYY')$old$,$new$to_char(dt,CASE WHEN k='SJ' THEN 'YYMM' ELSE 'DDMMYY' END)$new$);
 ELSIF position($new$CASE WHEN k='SJ' THEN 'YYMM' ELSE 'DDMMYY' END$new$ in src)=0 THEN
   RAISE EXCEPTION 'Unexpected warehouse number definition';
 END IF;
END $migration$;
-- Only bypass the number immutability trigger under the exclusive migration lock.
-- Audit and accounting-period triggers remain active. The migration runs atomically.
ALTER TABLE public.delivery_notes DISABLE TRIGGER warehouse_doc_guard;
UPDATE public.delivery_notes
 SET number='SJ/'||split_part(number,'/',2)||'/'||to_char(ship_date,'YYMM')||'/'||split_part(number,'/',4)
 WHERE number ~ '^SJ/[^/]+/[0-9]{6}/[0-9]{3,}$' AND split_part(number,'/',3)=to_char(ship_date,'DDMMYY');
ALTER TABLE public.delivery_notes ENABLE TRIGGER warehouse_doc_guard;
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.delivery_notes WHERE number !~ '^SJ/[^/]+/[0-9]{4}/[0-9]{3,}$' OR split_part(number,'/',3)<>to_char(ship_date,'YYMM')) THEN
   RAISE EXCEPTION 'Unexpected SJ number';
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
