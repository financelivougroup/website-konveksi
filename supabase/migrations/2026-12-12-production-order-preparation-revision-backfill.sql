-- Preparation revision kosong membuat `production_preparation_get` mengembalikan
-- `revision: null`, sehingga klien (zod: integer) menolak respons itu dan seluruh
-- rencana (Qty Planning) hilang dari dialog Cutting/Selisih.
--
-- Semua order hasil import dibuat tanpa kolom ini; isi 0 supaya revisi awal sah,
-- lalu jadikan default + NOT NULL agar order baru tidak mengulang bug yang sama.
BEGIN;

UPDATE public.production_orders
   SET preparation_revision = 0
 WHERE preparation_revision IS NULL;

ALTER TABLE public.production_orders
  ALTER COLUMN preparation_revision SET DEFAULT 0;

ALTER TABLE public.production_orders
  ALTER COLUMN preparation_revision SET NOT NULL;

COMMIT;
