BEGIN;
ALTER TABLE public.cutting_records ADD COLUMN execution_pic text;
CREATE OR REPLACE FUNCTION public.cutting_preparation_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE oid text; sample jsonb; plan integer;
BEGIN
 SELECT w.source_order_id INTO oid FROM public.work_orders w WHERE w.id=NEW.work_order_id;
 SELECT sampling_bom_snapshot INTO sample FROM public.production_orders WHERE id=oid FOR UPDATE;
 IF sample IS NOT NULL THEN
 NEW.input_by:=public.sampling_require_role(false)::text;
 SELECT v.planned_quantity INTO plan FROM public.work_orders w JOIN public.production_order_variations v ON v.id=w.source_variation_id AND v.production_order_id=w.source_order_id WHERE w.id=NEW.work_order_id;
 IF NOT public.production_preparation_ready(oid) THEN RAISE EXCEPTION 'PREPARATION_NOT_READY'; END IF;
 IF NEW.total_cutting<=0 OR COALESCE(btrim(NEW.evidence_path),'')='' OR NEW.execution_date IS NULL OR COALESCE(btrim(NEW.execution_pic),'')='' OR plan IS NULL THEN RAISE EXCEPTION 'CUTTING_EVIDENCE_AND_ACTUAL_REQUIRED'; END IF;
 NEW.planned_quantity:=plan;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.cutting_preparation_guard() FROM PUBLIC,anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
