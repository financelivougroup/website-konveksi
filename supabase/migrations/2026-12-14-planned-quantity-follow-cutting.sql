-- Qty Planning mengikuti hasil cutting saat angkanya masih kosong.
-- Nilai yang sudah diisi manual tidak pernah ditimpa.
BEGIN;

CREATE OR REPLACE FUNCTION public.sync_planned_quantity_from_cutting()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_variation uuid;
  v_total integer;
BEGIN
  SELECT w.source_variation_id INTO v_variation
    FROM public.work_orders w
   WHERE w.id = NEW.work_order_id;

  IF v_variation IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT SUM(c.total_cutting)::int INTO v_total
    FROM public.cutting_records c
   WHERE c.work_order_id = NEW.work_order_id
     AND c.total_cutting IS NOT NULL;

  IF COALESCE(v_total, 0) > 0 THEN
    UPDATE public.production_order_variations v
       SET planned_quantity = v_total
     WHERE v.id = v_variation
       AND COALESCE(v.planned_quantity, 0) = 0;
  END IF;

  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS cutting_sets_planned_quantity ON public.cutting_records;
CREATE TRIGGER cutting_sets_planned_quantity
  AFTER INSERT OR UPDATE OF total_cutting ON public.cutting_records
  FOR EACH ROW EXECUTE FUNCTION public.sync_planned_quantity_from_cutting();

COMMIT;
