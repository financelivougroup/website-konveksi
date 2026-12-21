BEGIN;
DO $$ DECLARE u uuid; a jsonb; BEGIN
SELECT id INTO STRICT u FROM public.profiles WHERE role='finance' LIMIT 1;
PERFORM set_config('request.jwt.claim.sub',u::text,true);
INSERT INTO public.control_events(actor_id,actor,role,entity,ref,action,prev,post) VALUES(u,'QA','finance','delivery_notes','CHECK-LOG-6','UPDATE','{"qty":1}','{"qty":2}'),(u,'QA','finance','expense_entries','CHECK-LOG-6','CREATE','{}','{}');
SET LOCAL ROLE authenticated;
a:=public.control_audit('{"query":"CHECK-LOG-6","entities":["delivery_notes"],"size":1,"page":1}');
IF a->>'total'<>'1' OR a#>>'{rows,0,entity}'<>'delivery_notes' OR public.control_audit('{"entities":[]}')->>'total'<>'0' OR public.control_audit('{"query":"CHECK-LOG-6"}')->>'total'<>'2' THEN RAISE EXCEPTION 'scope failure'; END IF;
RESET ROLE; END $$;
SELECT 'PASS' result; ROLLBACK;