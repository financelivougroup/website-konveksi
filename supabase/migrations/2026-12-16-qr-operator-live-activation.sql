-- Aktifkan Stasiun QR/Barcode OPERATOR di database ini (live self-hosted).
-- Tanpa ini menu Stasiun QR tidak pernah bisa dipakai penjahit/finishing:
--   1. qr_operator_activation_ready() masih harfiah "SELECT false" (bawaan
--      file finalization) -> diganti membaca app_settings, pola yang sama
--      dengan qr_public_scan_ready().
--   2. app_settings.qr_operator_activation_ready = true (satu-satunya switch).
--   3. Grant stasiun untuk SEMUA akun yang ada di profiles (sewing+kancing+
--      finishing): qr_operator_target menolak aktor tanpa grant per-station.
--      Akun baru yang dibuat sesudah ini perlu grant manual yang sama
--      (satu baris per actor+station) ketika dibuat.
-- Rollback: set nilai false (atau hapus baris) -> activation_ready() false.

BEGIN;

CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.app_settings
    WHERE key = 'qr_operator_activation_ready' AND value = 'true'::jsonb
  )
$fn$;

INSERT INTO public.app_settings (key, value)
VALUES ('qr_operator_activation_ready', 'true'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

-- Grant hanya untuk actor yang benar-benar ada profilnya.
INSERT INTO public.qr_operator_station_grants (actor_id, station)
SELECT p.id, station
FROM public.profiles p
CROSS JOIN (VALUES ('sewing'), ('kancing'), ('finishing')) AS s(station)
ON CONFLICT DO NOTHING;

GRANT EXECUTE ON FUNCTION public.qr_operator_activation_ready() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Catatan: di database lokal (lean) constraint
-- qr_operator_station_grants_station_check awalnya hanya mengizinkan
-- sewing|finishing; sudah diperlebar ke ('sewing','kancing','finishing')
-- agar grant kancing bisa dibuat. Di live constraint sudah memuat kancing.
