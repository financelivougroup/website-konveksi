-- Local Supabase MCP only. Entire fixture must be rolled back.
BEGIN;
DO $test$
DECLARE w text:='guard-'||gen_random_uuid(); u uuid; n integer;
BEGIN
  IF current_database()<>'konveksi_local' THEN RAISE EXCEPTION 'local only'; END IF;
  SELECT id INTO STRICT u FROM public.profiles WHERE role='owner' LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',u::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
  INSERT INTO public.work_orders(id,quantity,prod_status,invoice_status) VALUES(w,100,'PROGRESS','NONE');
  SET LOCAL ROLE authenticated;
  INSERT INTO public.cutting_records(id,work_order_id,total_cutting) VALUES(w,w,100);
  INSERT INTO public.sewing_records(id,work_order_id,qty_selesai) VALUES(w,w,80);
  INSERT INTO public.kancing_records(id,work_order_id,qty_kancing,pic_kancing,tgl_laporan) VALUES(w,w,65,'test',current_date);
  BEGIN
    INSERT INTO public.kancing_records(id,work_order_id,qty_kancing,pic_kancing,tgl_laporan) VALUES(w||'over',w,16,'test',current_date);
    RAISE EXCEPTION 'accepted 16 with 15 remaining';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'PRODUCTION_QTY_EXCEEDED' THEN RAISE; END IF; END;
  INSERT INTO public.kancing_records(id,work_order_id,qty_kancing,pic_kancing,tgl_laporan) VALUES(w||'rest',w,15,'test',current_date);
  INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) VALUES(w,w,80);
  BEGIN
    UPDATE public.finishing_records SET qty_finishing=81 WHERE id=w;
    RAISE EXCEPTION 'accepted finish over';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'PRODUCTION_QTY_EXCEEDED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.sewing_records SET qty_selesai=101 WHERE id=w;
    RAISE EXCEPTION 'accepted sewing over';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'PRODUCTION_QTY_EXCEEDED' THEN RAISE; END IF; END;
  BEGIN
    DELETE FROM public.sewing_records WHERE id=w;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'accepted orphaned next stage';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'PRODUCTION_QTY_EXCEEDED' THEN RAISE; END IF; END;
  SELECT sum(qty_kancing) INTO n FROM public.kancing_records WHERE work_order_id=w;
  IF n IS DISTINCT FROM 80 THEN RAISE EXCEPTION 'bad readback'; END IF;
  RESET ROLE;
  SET CONSTRAINTS ALL IMMEDIATE;
END $test$;
SELECT 'PASS' AS result;
ROLLBACK;