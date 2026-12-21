BEGIN;
SET LOCAL lock_timeout='3s';
DO $m$
DECLARE f regprocedure; body text; gate text;
BEGIN
 body:=pg_get_functiondef('public.dashboard_access_levels()'::regprocedure);
 IF strpos(body,$key$('register-material',true)$key$)=0 THEN RAISE EXCEPTION 'unrecognized access configuration';END IF;
 IF strpos(body,'material-inventory')=0 THEN EXECUTE replace(body,$key$('register-material',true)$key$,$key$('register-material',true),('material-inventory',true)$key$);END IF;
 FOREACH f IN ARRAY ARRAY['public.material_inventory_read(integer,integer)'::regprocedure,'public.material_inventory_move(jsonb)'::regprocedure,'public.material_count_stock(jsonb)'::regprocedure,'public.material_decide_count(jsonb)'::regprocedure] LOOP
  body:=pg_get_functiondef(f);
  gate:='PERFORM public.dashboard_access_require(''register-material'','||case when f='public.material_inventory_read(integer,integer)'::regprocedure then 'false' else 'true' end||');';
  IF strpos(body,gate)=0 THEN RAISE EXCEPTION 'missing existing guard';END IF;
  IF strpos(body,'material-inventory')=0 THEN EXECUTE replace(body,gate,gate||' '||replace(gate,'register-material','material-inventory')); END IF;
 END LOOP;
END $m$;
COMMIT;
