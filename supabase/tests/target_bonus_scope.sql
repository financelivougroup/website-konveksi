-- Local fixture only. Wrap migration and this file in BEGIN ... ROLLBACK.
DO $test$
DECLARE p record; result jsonb; n int; staff uuid; expected int; other int;
BEGIN
 SELECT id INTO staff FROM public.profiles WHERE username='suwati';
 SELECT id INTO expected FROM public.register_penjahit WHERE pic_penjahit='Suwati';
 SELECT id INTO other FROM public.register_penjahit WHERE pic_penjahit='Arief Budiman';
 IF staff IS NULL OR expected IS NULL OR other IS NULL THEN RAISE EXCEPTION 'missing fixture'; END IF;
 INSERT INTO public.expense_entries(id,staff_id,vendor_name,entry_date,main_category_name,sub_category_name,quantity,unit_price,total,total_payment,shipping_admin,discount_cashback) OVERRIDING SYSTEM VALUE VALUES
 (-901,expected,'Suwati',current_date,'MANPOWER','BONUS',1,11200,11200,11200,0,0),
 (-902,other,'Suwati',current_date,'MANPOWER','BONUS',1,9400,9400,9400,0,0),
 (-903,null,'Suwati',current_date,'MANPOWER','BONUS',1,12500,12500,12500,0,0);
 FOR p IN SELECT * FROM public.profiles LOOP
  PERFORM set_config('request.jwt.claim.sub',p.id::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',p.id,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  SELECT count(distinct nama) INTO n FROM public.target_jahit;
  IF p.role='inventory' THEN
    IF n<>0 THEN RAISE EXCEPTION 'inventory read'; END IF;
    BEGIN PERFORM public.target_bonus_scope(); RAISE EXCEPTION 'inventory rpc'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ELSE
    result:=public.target_bonus_scope();
    IF p.role='staff' THEN
      IF n>1 OR (result->>'team')::boolean OR EXISTS(SELECT FROM public.target_jahit WHERE nama IS DISTINCT FROM (result->>'name')) OR EXISTS(SELECT FROM jsonb_array_elements(result->'entries') e WHERE e->>'name' IS DISTINCT FROM result->>'name') THEN RAISE EXCEPTION 'staff leak'; END IF;
      IF p.id=staff THEN
        IF n<>1 OR result->>'name' IS DISTINCT FROM 'Suwati' OR (SELECT sum((j->>'amount')::numeric) FROM jsonb_array_elements(result->'payments') j WHERE j->>'ref' in ('EXP--901','EXP--902','EXP--903')) IS DISTINCT FROM 23700 THEN RAISE EXCEPTION 'Suwati mismatch %',result; END IF;
        BEGIN PERFORM public.staff_settlement_read(other);RAISE EXCEPTION 'settlement leak'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      END IF;
    ELSIF n<2 OR NOT (result->>'team')::boolean THEN RAISE EXCEPTION 'team denied %',p.role; END IF;
  END IF;
  RESET ROLE;
 END LOOP;
 INSERT INTO public.dashboard_access_members(user_id,role_id,base) SELECT staff,id,base FROM public.dashboard_access_roles WHERE builtin AND name='Leader';
 PERFORM set_config('request.jwt.claim.sub',staff::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',staff,'role','authenticated')::text,true);
 SET LOCAL ROLE authenticated;
 IF (SELECT count(distinct nama) FROM public.target_jahit)<2 OR NOT (public.target_bonus_scope()->>'team')::boolean THEN RAISE EXCEPTION 'leader denied'; END IF;
 IF has_function_privilege('authenticated','public.staff_settlement_person(integer,date)','execute') OR has_function_privilege('anon','public.target_bonus_scope()','execute') THEN RAISE EXCEPTION 'grant leak'; END IF;
 RESET ROLE;
END $test$;
SELECT 'PASS scope and bonus allocation inputs' as checks;
