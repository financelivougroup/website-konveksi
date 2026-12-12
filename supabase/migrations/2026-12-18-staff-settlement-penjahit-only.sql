-- =============================================================================
-- Utang Staff: hanya posisi Penjahit yang masuk perhitungan utang
-- =============================================================================
-- Spec user (2026-12-12): "Utang Staff tab: ONLY people whose posisi is
-- Penjahit count toward debt calculation."
--
-- Sebelumnya `staff_settlement_read` mengembalikan register_penjahit bila
--   posisi = 'penjahit' OR ada baris target_jahit OR ada pembayaran benefit,
-- sehingga Leader/Finishing yang punya baris target ikut muncul di tab
-- Utang Staff dan ikut terhitung utangnya. Fungsi ini menggantinya dengan
-- saringan posisi-saja:
--
--   * TANPA argumen (p_staff IS NULL) — daftar yang dipakai tab Utang Staff:
--     hanya `lower(coalesce(posisi,'')) = 'penjahit'`.
--   * DENGAN p_staff (lookup satu orang, mis. dialog rincian / refresh
--     benefit saat membayar) — perilaku self-access lama dipertahankan
--     PERSIS: orang itu sendiri selalu bisa dibaca (owner/finance boleh
--     membaca siapa pun; akun lain hanya miliknya via profiles.orang_id).
--     Tanpa pengecualian ini, benefit yang sudah terlanjur dibayar ke
--     non-Penjahit sebelum aturan ini tidak bisa diverifikasi/dibatalkan
--     lagi lewat UI. Yang berubah hanyalah DAFTARnya, bukan lookup-nya.
--
-- Sumber definisi terbaru yang digantikan: tranche B
-- (2026-12-16-missing-rpc-tranche-b.sql, staff_settlement_read), yang
-- sendiri menimpa versi self-access 2026-10-22. Karena tranche B hanya
-- mengenal owner/finance, badan fungsi di bawah adalah gabungan: gerbang
-- akses self-access (2026-10-22) + saringan populasi Penjahit-saja. Gerbang
-- self-access dipertahankan karena tab Utang Staff/Benefit memang dibuka
-- untuk semua akun dengan barisnya sendiri — membuangnya di sini akan
-- mengunci lagi tab itu untuk penjahit biasa.
--
-- Yang TIDAK berubah: `staff_settlement_person`, rumus saldo/cutoff/
-- fingerprint, dan jalur gaji berbasis staff_id di dalam person. Fungsi ini
-- hanya menyempitkan populasi yang di-loop.
--
-- BELUM DITERAPKAN — file migrasi baru, dijalankan parent bersamaan deploy.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.staff_settlement_read(p_staff integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  result jsonb;
  v_scope integer;
  v_all boolean;
  v_listing boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'SETTLEMENT_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  v_all := public.is_owner() OR public.is_finance();

  IF v_all THEN
    -- owner/finance: `p_staff` hanya mempersempit, seperti versi sebelumnya.
    v_scope := p_staff;
  ELSE
    SELECT p.orang_id INTO v_scope
    FROM public.profiles p
    WHERE p.id = auth.uid();

    -- Akun tanpa data karyawan: tab tetap terbuka, isinya kosong.
    IF v_scope IS NULL THEN
      RETURN '[]'::jsonb;
    END IF;

    -- Meminta staf lain lewat parameter ditolak tegas, bukan diam-diam
    -- dikosongkan — supaya pemanggil yang salah tidak mengira datanya nol.
    IF p_staff IS NOT NULL AND p_staff <> v_scope THEN
      RAISE EXCEPTION 'SETTLEMENT_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Daftar tanpa argumen = Penjahit saja. Lookup satu orang (p_staff terisi,
  -- atau scope pribadi akun non-owner/finance) tetap membaca orang itu
  -- apa pun posisinya — lihat catatan di header file.
  v_listing := (p_staff IS NULL AND v_all);
  IF NOT v_all THEN
    v_listing := (p_staff IS NULL);
  END IF;

  SELECT coalesce(jsonb_agg(public.staff_settlement_person(r.id, current_date) ORDER BY r.id), '[]')
  INTO result
  FROM public.register_penjahit r
  WHERE (v_scope IS NULL OR r.id = v_scope)
    AND (
      NOT v_listing
      OR lower(coalesce(r.posisi, '')) = 'penjahit'
    );

  RETURN result;
END
$function$;

COMMENT ON FUNCTION public.staff_settlement_read(integer) IS
  'Saldo Utang Staff & Benefit. Daftar tanpa argumen hanya posisi Penjahit (spec 2026-12-12). Lookup dengan p_staff membaca satu orang itu sendiri (self-access lama via profiles.orang_id untuk akun non-owner/finance). Pembayaran tetap khusus owner/finance.';

REVOKE ALL ON FUNCTION public.staff_settlement_read(p_staff integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_settlement_read(p_staff integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
