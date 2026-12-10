-- Qty Planning untuk order lama kosong karena data hanya berisi hasil cutting.
-- Isi hanya baris yang masih NULL/0 supaya angka yang sudah diisi user tidak tertimpa.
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
   AND COALESCE(v.planned_quantity, 0) = 0
   AND s.total > 0;

COMMIT;
