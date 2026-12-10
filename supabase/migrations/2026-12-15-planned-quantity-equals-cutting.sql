-- Qty Planning harus persis sama dengan qty cutting untuk semua order lama.
-- Order hasil import (tanpa snapshot Sampling) tidak pernah punya nilai
-- planned_quantity dari Prepare, jadi sumber kebenarannya adalah cutting_records.
-- Baris tanpa catatan cutting sama sekali dibiarkan apa adanya (tidak ditebak).
BEGIN;

UPDATE public.production_order_variations v
   SET planned_quantity = s.total
  FROM (
    SELECT w.source_variation_id AS vid, SUM(c.total_cutting)::int AS total
      FROM public.cutting_records c
      JOIN public.work_orders w ON w.id = c.work_order_id
     WHERE c.total_cutting IS NOT NULL
     GROUP BY 1
  ) s
 WHERE v.id = s.vid
   AND s.total > 0
   AND v.planned_quantity IS DISTINCT FROM s.total;

-- Trigger diperbarui: setiap perubahan qty cutting langsung menyamakan
-- Qty Planning, termasuk bila sebelumnya sudah terisi angka lain.
CREATE OR REPLACE FUNCTION public.sync_planned_quantity_from_cutting()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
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
       AND v.planned_quantity IS DISTINCT FROM v_total;
  END IF;

  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS cutting_sets_planned_quantity ON public.cutting_records;
CREATE TRIGGER cutting_sets_planned_quantity
  AFTER INSERT OR UPDATE OF total_cutting ON public.cutting_records
  FOR EACH ROW EXECUTE FUNCTION public.sync_planned_quantity_from_cutting();

COMMIT;
