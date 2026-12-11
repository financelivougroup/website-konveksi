-- Akun baru otomatis punya izin Stasiun QR (sewing + kancing + finishing).
--
-- Latar: 2026-12-16-qr-operator-live-activation.sql memberi grant ke semua
-- profile yang SUDAH ada saat itu (12 akun x 3 station). Akun yang dibuat
-- sesudahnya tidak otomatis dapat grant, jadi operator baru selalu ditolak
-- qr_operator_target/qr_operator_pair sampai grant dibuat manual per akun.
--
-- Perbaikan di migrasi ini:
--   1. Trigger AFTER INSERT pada public.profiles membuat 3 baris grant
--      (sewing, kancing, finishing) untuk setiap profile baru. Tabel grant
--      RLS-enabled tanpa policy untuk authenticated (REVOKE ALL di
--      2026-12-08-qr-operator-evidence.sql), jadi INSERT biasa dari role
--      aplikasi pasti ditolak RLS; trigger function SECURITY DEFINER
--      berjalan sebagai owner tabel yang bypass RLS (relforcerowsecurity
--      = false). Terapkan migrasi ini sebagai owner tabel/superuser,
--      sama seperti migrasi QR lain.
--   2. Backfill idempoten untuk profile existing yang belum punya grant
--      (ON CONFLICT DO NOTHING) — aman dijalankan ulang, tidak mengubah
--      grant_id/granted_at baris yang sudah ada.
--
-- Aman diulang penuh (apply dua kali = hasil sama, tanpa error):
--   CREATE OR REPLACE FUNCTION, DROP TRIGGER IF EXISTS lalu CREATE TRIGGER,
--   backfill ON CONFLICT DO NOTHING, REVOKE yang idempoten.
--
-- Revoke manual per akun tetap seperti sebelumnya: DELETE baris di
-- qr_operator_station_grants untuk actor_id tsb. Trigger hanya jalan saat
-- INSERT profiles, jadi grant yang dihapus manual TIDAK dibuat ulang.
-- Rollback migrasi ini: DROP TRIGGER qr_operator_grant_profile_stations
-- ON public.profiles; DROP FUNCTION
-- public.qr_operator_grant_profile_stations();
-- (baris grant yang sudah terbuat tetap ada — hapus manual bila perlu).
--
-- Prasyarat: constraint qr_operator_station_grants_station_check sudah
-- memuat 'kancing' (2026-12-09-qr-operator-kancing.sql; terverifikasi
-- read-only di live: sewing|kancing|finishing).

BEGIN;

CREATE OR REPLACE FUNCTION public.qr_operator_grant_profile_stations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  INSERT INTO public.qr_operator_station_grants (actor_id, station)
  VALUES (NEW.id, 'sewing'), (NEW.id, 'kancing'), (NEW.id, 'finishing')
  ON CONFLICT ON CONSTRAINT qr_operator_station_grants_pkey DO NOTHING;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS qr_operator_grant_profile_stations ON public.profiles;

CREATE TRIGGER qr_operator_grant_profile_stations
AFTER INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.qr_operator_grant_profile_stations();

-- Backfill untuk profile existing yang belum punya (sebagian) grant.
INSERT INTO public.qr_operator_station_grants (actor_id, station)
SELECT p.id, s.station
FROM public.profiles p
CROSS JOIN (VALUES ('sewing'), ('kancing'), ('finishing')) AS s(station)
ON CONFLICT ON CONSTRAINT qr_operator_station_grants_pkey DO NOTHING;

-- Trigger function hanya dipanggil trigger; tutup akses EXECUTE langsung
-- dari PostgREST (pola yang sama dengan helper internal lain).
REVOKE ALL ON FUNCTION public.qr_operator_grant_profile_stations()
FROM PUBLIC, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
