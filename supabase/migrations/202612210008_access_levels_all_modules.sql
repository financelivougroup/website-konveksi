-- Semua modul/page bisa diatur Full Access / Can Edit / View Only / No Access.
-- Sebelumnya live hanya mengizinkan ["full"] untuk production-monitoring,
-- sampling, qr-operator, pancake dan ["full","none"] untuk beberapa modul lain.

BEGIN;
SET LOCAL lock_timeout='4s';

CREATE OR REPLACE FUNCTION public.dashboard_access_levels()
RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog'
AS $function$
  select jsonb_object_agg(module, '["full","edit","view","none"]'::jsonb)
  from (values
    ('production-monitoring'),('delivery'),
    ('sampling'),
    ('planning-produksi'),
    ('target-jahit'),
    ('master-product'),
    ('register-material'),('material-inventory'),
    ('register-harga'),
    ('kategori-biaya'),
    ('contact'),
    ('invoicing'),
    ('expense'),
    ('complain-penalti'),
    ('laporan-kinerja-produksi'),
    ('pancake'),
    ('stock-monitoring'),
    ('profit-loss'),
    ('receive-barang'),
    ('qr-operator'),
    ('laporan-target-jahit')
  ) as choices(module)
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
