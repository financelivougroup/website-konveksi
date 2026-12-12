-- Follow-up: default Supabase function grants and readiness invalidation for editable drafts.
REVOKE ALL ON FUNCTION public.production_request_plan_complete(text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.sample_variation_integrity_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE oid text; sample jsonb; locked boolean;
BEGIN
 IF TG_OP='INSERT' THEN oid:=NEW.production_order_id; ELSE oid:=OLD.production_order_id; END IF;
 IF TG_OP='UPDATE' AND NEW.production_order_id IS DISTINCT FROM OLD.production_order_id THEN
  PERFORM id FROM public.production_orders WHERE id IN (OLD.production_order_id,NEW.production_order_id) ORDER BY id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.production_orders WHERE id IN (OLD.production_order_id,NEW.production_order_id) AND sampling_bom_snapshot IS NOT NULL) THEN RAISE EXCEPTION 'SAMPLE_VARIATIONS_IMMUTABLE'; END IF;
 END IF;
 SELECT sampling_bom_snapshot,status<>'DRAFT' OR EXISTS(SELECT 1 FROM public.work_orders WHERE source_order_id=oid) INTO sample,locked FROM public.production_orders WHERE id=oid FOR UPDATE;
 IF sample IS NOT NULL THEN
  IF locked AND TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'SAMPLE_VARIATIONS_IMMUTABLE'; END IF;
  IF TG_OP='UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR (locked AND (NEW.color IS DISTINCT FROM OLD.color OR NEW.size IS DISTINCT FROM OLD.size))) THEN RAISE EXCEPTION 'SAMPLE_VARIATIONS_IMMUTABLE'; END IF;
  IF TG_OP<>'UPDATE' OR NEW.color IS DISTINCT FROM OLD.color OR NEW.size IS DISTINCT FROM OLD.size OR NEW.planned_quantity IS DISTINCT FROM OLD.planned_quantity THEN
   IF EXISTS(SELECT 1 FROM public.cutting_records c JOIN public.work_orders w ON w.id=c.work_order_id WHERE w.source_order_id=oid) THEN RAISE EXCEPTION 'PLAN_LOCKED_BY_CUTTING'; END IF;
   UPDATE public.production_orders SET preparation_readiness=NULL,finalized_marker=NULL,preparation_revision=preparation_revision+1 WHERE id=oid;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
