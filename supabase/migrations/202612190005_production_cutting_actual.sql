-- Local-only: the previous AFTER trigger overwrote every saved plan with actuals.
DO $$ BEGIN
  IF current_database() <> 'konveksi_local' THEN RAISE EXCEPTION 'wrong db'; END IF;
END $$;
DO $$
DECLARE d text := pg_get_functiondef('public.sync_planned_quantity_from_cutting()'::regprocedure);
BEGIN
  IF position('AND v.planned_quantity IS NULL' in d)=0 THEN
    IF position('AND v.planned_quantity IS DISTINCT FROM v_total' in d)=0 THEN RAISE EXCEPTION 'unexpected sync'; END IF;
    EXECUTE replace(d,'AND v.planned_quantity IS DISTINCT FROM v_total','AND v.planned_quantity IS NULL');
  END IF;
END $$;
ALTER TABLE public.production_lifecycle_events ADD COLUMN IF NOT EXISTS cutting_note text;

-- Reuse the existing pull (including its price and variation guards) only on save.
CREATE OR REPLACE FUNCTION public.production_cutting_save(
  p_order text, p_variation uuid, p_plan int, p_actual int, p_date date, p_pic text, p_previous timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor uuid; o production_orders; w work_orders; c cutting_records; proof text;
BEGIN
  PERFORM dashboard_access_require('production-monitoring',true);
  actor:=production_require_write();
  PERFORM pg_advisory_xact_lock(hashtextextended(p_order,0));
  SELECT * INTO o FROM production_orders WHERE id=p_order FOR UPDATE;
  IF o.lifecycle_stage IS DISTINCT FROM 'CUTTING' OR o.status NOT IN ('DRAFT','PULLED') THEN RAISE EXCEPTION 'STALE_STAGE'; END IF;
  IF coalesce(p_actual,0)<=0 OR p_date IS NULL OR nullif(trim(p_pic),'') IS NULL THEN RAISE EXCEPTION 'CUTTING_DETAILS_REQUIRED'; END IF;
  IF NOT EXISTS(SELECT FROM production_order_variations WHERE production_order_id=p_order AND id=p_variation
    AND planned_quantity=p_plan AND p_plan>0 FOR UPDATE) THEN RAISE EXCEPTION 'STALE_PLAN'; END IF;
  IF EXISTS(SELECT FROM qr_product_batches WHERE order_id=p_order) THEN RAISE EXCEPTION 'QR_CUTTING_CHANGED'; END IF;
  IF production_order_price_is_complete(p_order) IS NOT TRUE THEN RAISE EXCEPTION 'ORDER_PRICE_INCOMPLETE'; END IF;
  IF NOT EXISTS(SELECT FROM work_orders WHERE source_order_id=p_order AND source_variation_id=p_variation) THEN
    PERFORM pull_production_order_to_konveksi(p_order,actor::text);
  END IF;
  SELECT * INTO STRICT w FROM work_orders WHERE source_order_id=p_order AND source_variation_id=p_variation
    AND invoice_status='NONE' AND prod_status IN ('NEW','PROGRESS') FOR UPDATE;
  SELECT * INTO c FROM cutting_records WHERE work_order_id=w.id FOR UPDATE;
  IF (SELECT count(*) FROM cutting_records WHERE work_order_id=w.id)>1 THEN RAISE EXCEPTION 'DUPLICATE_CUTTING'; END IF;
  proof:=coalesce(nullif(trim(c.evidence_path),''),nullif(trim(o.cut_result_photo_path),''));
  IF proof IS NULL THEN RAISE EXCEPTION 'CUTTING_PHOTO_REQUIRED'; END IF;
  IF c.total_cutting=p_actual AND c.execution_date=p_date AND c.execution_pic=trim(p_pic)
    AND c.planned_quantity=p_plan AND c.evidence_path=proof THEN RETURN w.id; END IF;
  IF c.input_at IS DISTINCT FROM p_previous OR (c.id IS NOT NULL AND p_previous IS NULL) THEN RAISE EXCEPTION 'STALE_CUTTING'; END IF;
  IF c.id IS NULL THEN
    INSERT INTO cutting_records(id,work_order_id,total_cutting,sisa_cutting,planned_quantity,input_by,input_at,locked,execution_pic,execution_date,evidence_path)
    VALUES('CR-'||gen_random_uuid(),w.id,p_actual,greatest(0,p_plan-p_actual),p_plan,actor::text,clock_timestamp(),true,trim(p_pic),p_date,proof);
  ELSE
    UPDATE cutting_records SET total_cutting=p_actual,sisa_cutting=greatest(0,p_plan-p_actual),planned_quantity=p_plan,
      input_by=actor::text,input_at=clock_timestamp(),locked=true,execution_pic=trim(p_pic),execution_date=p_date,evidence_path=proof WHERE id=c.id;
  END IF;
  RETURN w.id;
END $$;
REVOKE ALL ON FUNCTION public.production_cutting_save(text,uuid,int,int,date,text,timestamptz) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.production_cutting_save(text,uuid,int,int,date,text,timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.production_cutting_submit(p_order text,p_key uuid,p_note text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a uuid; n text:=nullif(trim(p_note),'');
BEGIN
  PERFORM dashboard_access_require('production-monitoring',true);
  a:=production_require_write();
  PERFORM pg_advisory_xact_lock(hashtextextended(p_order,0));
  IF EXISTS(SELECT FROM production_lifecycle_events WHERE actor=a AND action_key=p_key AND order_id=p_order
    AND to_stage='PROGRESS' AND cutting_note IS NOT DISTINCT FROM n) THEN RETURN 'PROGRESS'; END IF;
  IF NOT EXISTS(SELECT FROM production_orders WHERE id=p_order AND lifecycle_stage='CUTTING' FOR UPDATE) THEN RAISE EXCEPTION 'STALE_STAGE'; END IF;
  IF production_order_price_is_complete(p_order) IS NOT TRUE THEN RAISE EXCEPTION 'ORDER_PRICE_INCOMPLETE'; END IF;
  IF NOT EXISTS(SELECT FROM production_order_variations WHERE production_order_id=p_order) OR EXISTS(
    SELECT FROM production_order_variations v
    LEFT JOIN work_orders w ON w.source_variation_id=v.id AND w.source_order_id=v.production_order_id
    LEFT JOIN cutting_records c ON c.work_order_id=w.id WHERE v.production_order_id=p_order
    GROUP BY v.id HAVING count(c.id)<>1 OR NOT bool_and((v.planned_quantity>0 AND w.invoice_status='NONE'
      AND w.prod_status IN ('NEW','PROGRESS') AND c.total_cutting>0 AND c.planned_quantity=v.planned_quantity AND c.locked
      AND c.execution_date IS NOT NULL AND c.input_at IS NOT NULL AND trim(c.execution_pic)<>'' AND trim(c.evidence_path)<>'') IS TRUE)
  ) THEN RAISE EXCEPTION 'CUTTING_INCOMPLETE'; END IF;
  IF n IS NULL AND EXISTS(SELECT FROM work_orders w JOIN cutting_records c ON c.work_order_id=w.id
    WHERE w.source_order_id=p_order AND c.total_cutting<c.planned_quantity) THEN RAISE EXCEPTION 'SHORTFALL_REASON_REQUIRED'; END IF;
  UPDATE work_orders SET prod_status='PROGRESS' WHERE source_order_id=p_order AND prod_status='NEW';
  UPDATE production_orders SET lifecycle_stage='PROGRESS' WHERE id=p_order;
  INSERT INTO production_lifecycle_events(order_id,action_key,from_stage,to_stage,actor,cutting_note)
    VALUES(p_order,p_key,'CUTTING','PROGRESS',a,n);
  RETURN 'PROGRESS';
END $$;
REVOKE ALL ON FUNCTION public.production_cutting_submit(text,uuid,text) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.production_cutting_submit(text,uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
