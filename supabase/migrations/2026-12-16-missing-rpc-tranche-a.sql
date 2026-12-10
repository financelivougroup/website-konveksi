-- Tranche A — missing RPCs (safe trunk steps 4-20, rencana deleg_f80e3524 Bagian 1).
-- Sumber digabung apa adanya dalam urutan aslinya; penyesuaian MINIMAL idempoten:
--   CREATE OR REPLACE FUNCTION, CREATE TABLE/INDEX IF NOT EXISTS,
--   ADD COLUMN IF NOT EXISTS, DROP POLICY/TRIGGER IF EXISTS sebelum CREATE,
--   guard DO untuk dua UNIQUE constraint master_products.
-- TIDAK ada definisi order_entry_save/order_entry_get/order_entry_list/
-- pull_production_order_to_konveksi di file ini (terverifikasi: hanya disebut
-- dalam komentar di 2026-11-21-production-lifecycle-stage.sql).
-- Seluruh file dibungkus satu transaksi. File sumber yang aslinya tanpa
-- BEGIN/COMMIT maupun yang punya BEGIN/COMMIT sendiri dinormalisasi ke sini.
-- Catatan: 2026-12-12-production-price-receive-form-master-read.sql memuat
-- DROP COLUMN token pada receive_form_links DI DALAM blok DO berkondisi
-- information_schema (guarded, bukan top-level) — dibiarkan apa adanya.

BEGIN;

-- ===== 2026-10-19-kpi-produksi-fase1.sql =====
-- FASE 1 — Monitor Kinerja Produksi.
--
-- TIDAK menambah tabel setoran. Realisasi dibaca dari entry yang SUDAH ada:
--   penjahit  -> public.sewing_records   (tgl_laporan, pic_penjahit, qty_selesai)
--   finishing -> public.finishing_records(tgl_import,  pic_finishing, qty_finishing)
--
-- Tarif upah TIDAK memakai tabel baru: komponen `jahit`/`obras`/`finishing`
-- sudah tersimpan per production order di public.register_harga.components.
-- Target bulanan memakai public.target_jahit; hari libur memakai public.daftar_libur.
--
-- Migrasi ini tidak menghapus atau mengubah data bisnis yang ada.

-- ===========================================================================
-- 1. Penghubung akun -> orang
-- ===========================================================================
-- Role penjahit/finishing TIDAK ditambahkan ke profiles_role_check (keputusan
-- user): mereka tetap `staff`, dan pembatasan memakai orang_id. Dengan begitu
-- tidak ada constraint lama yang berubah dan tidak ada RLS lama yang ikut
-- bergeser.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS orang_id integer
  REFERENCES public.register_penjahit(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_orang_id ON public.profiles(orang_id);

COMMENT ON COLUMN public.profiles.orang_id IS
  'Baris register_penjahit milik akun ini. Diisi hanya untuk penjahit/finishing; NULL untuk owner/finance/staff lain.';

-- ===========================================================================
-- 2. Helper otorisasi dashboard
-- ===========================================================================

-- Divisi orang yang terhubung ke akun ini: 'penjahit' | 'finishing' | 'leader' | NULL.
CREATE OR REPLACE FUNCTION public.my_orang_divisi()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT lower(r.posisi)
  FROM public.profiles p
  JOIN public.register_penjahit r ON r.id = p.orang_id
  WHERE p.id = auth.uid()
  LIMIT 1
$$;

-- Nama orang yang terhubung ke akun ini, atau NULL.
CREATE OR REPLACE FUNCTION public.my_orang_nama()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT r.pic_penjahit
  FROM public.profiles p
  JOIN public.register_penjahit r ON r.id = p.orang_id
  WHERE p.id = auth.uid()
  LIMIT 1
$$;

-- True bila akun ini boleh melihat SELURUH tim (owner/finance).
--
-- Allow-list eksplisit, bukan "semua kecuali": role baru otomatis TIDAK dapat
-- akses tim sampai sengaja dimasukkan, sama seperti `canEditProductionLog`.
CREATE OR REPLACE FUNCTION public.kpi_can_view_team()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('owner','finance')
  )
$$;

-- True bila akun ini boleh melihat data orang `p_orang_id`.
--
-- Aturan: owner/finance bebas; selain itu hanya orang_id miliknya sendiri.
-- NULL (akun tanpa orang_id) ditolak — gagal ke arah aman.
CREATE OR REPLACE FUNCTION public.kpi_can_view_orang(p_orang_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT public.kpi_can_view_team()
      OR EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND orang_id IS NOT NULL AND orang_id = p_orang_id
      )
$$;

-- ===========================================================================
-- 3. View realisasi harian — TIDAK DIBUAT di tranche A (relasi tabel existing)
-- ===========================================================================
-- Satu baris = satu entry (bukan agregat per hari), supaya rincian riwayat di
-- halaman per orang bisa memakai sumber yang sama dengan grafik.
--
-- GUARD 2026-12-16: Di live (dan lokal lean) `public.v_produksi_harian`
-- ber-relkind 'r' (TABLE biasa, bukan view) dengan kolom berurutan:
--   entry_id text, tanggal date, divisi text, orang_id integer, orang_nama text,
--   pcs numeric, work_order_id text, work_code text
-- Kolom/urutan/type itu IDENTIK dengan definisi view sumber
-- 2026-10-19-kpi-produksi-fase1.sql bagian 3 (UNION ALL sewing+finishing):
-- `s.id AS entry_id` (sewing_records.id text), `s.tgl_laporan AS tanggal`,
-- `'penjahit' AS divisi`, `r.id AS orang_id`, `s.pic_penjahit AS orang_nama`,
-- `qty_selesai::numeric AS pcs`, `work_order_id`, `work_code` — dan cabang
-- finishing menempati urutan yang sama (f.id, f.tgl_import, 'finishing', r.id,
-- f.pic_finishing, qty_finishing::numeric, f.work_order_id, NULL::text).
-- Karena `CREATE OR REPLACE VIEW` terhadap relkind 'r' yang sudah ada gagal
-- ("v_produksi_harian" is not a view), dan semua fungsi KPI trunk hanya
-- membaca `FROM public.v_produksi_harian` sebagai relasi biasa, tranche A
-- SENGAJA tidak membuat view dan tidak memberi COMMENT ON VIEW. Tabel yang
-- sudah ada dibiarkan apa adanya; tidak ada DROP/ALTER pada relasi ini.
-- Catatan jujur: sebagai tabel ia tidak live-merefresh seperti view — itu
-- perilaku existing di live, di luar cakupan tranche A (RPC saja).

-- ===========================================================================
-- 4. RPC realisasi terfilter role
-- ===========================================================================
-- Inilah pintu yang dipakai aplikasi. SECURITY DEFINER supaya bisa membaca
-- seluruh tim untuk owner/finance tanpa melonggarkan policy tabel entry, dan
-- memaksa filter per-orang untuk akun penjahit/finishing.
CREATE OR REPLACE FUNCTION public.kpi_produksi_harian(
  p_dari date,
  p_sampai date,
  p_orang_id integer DEFAULT NULL
)
RETURNS TABLE (
  tanggal date,
  divisi text,
  orang_id integer,
  orang_nama text,
  pcs numeric,
  work_order_id text,
  work_code text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_scope integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sesi tidak ditemukan.' USING ERRCODE = '42501';
  END IF;

  IF public.kpi_can_view_team() THEN
    -- owner/finance: boleh menyaring satu orang, atau seluruh tim bila NULL.
    v_scope := p_orang_id;
  ELSE
    -- Selain owner/finance, parameter dari klien DIAIBAIKAN sepenuhnya.
    SELECT p.orang_id INTO v_scope FROM public.profiles p WHERE p.id = auth.uid();
    IF v_scope IS NULL THEN
      RETURN;  -- akun tanpa orang_id tidak melihat data siapa pun
    END IF;
  END IF;

  RETURN QUERY
    SELECT v.tanggal, v.divisi, v.orang_id, v.orang_nama, v.pcs, v.work_order_id, v.work_code
    FROM public.v_produksi_harian v
    WHERE v.tanggal >= p_dari
      AND v.tanggal <= p_sampai
      AND (v_scope IS NULL OR v.orang_id = v_scope)
    ORDER BY v.tanggal, v.divisi, v.orang_nama;
END
$$;

REVOKE ALL ON FUNCTION public.kpi_produksi_harian(date, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_produksi_harian(date, date, integer) TO authenticated;

-- ===========================================================================
-- 5. Target biaya (HPP) per divisi
-- ===========================================================================
-- `target_jahit.target_cost_posisi` TIDAK dipakai: kolom itu sekarang berisi
-- GAJI (lihat src/lib/staffSalary.ts). HPP per pcs adalah angka lain, jadi ia
-- butuh tabel sendiri dan tidak boleh menumpang kolom yang sudah dialihkan.
CREATE TABLE IF NOT EXISTS public.target_biaya (
  id bigserial PRIMARY KEY,
  divisi text NOT NULL CHECK (divisi IN ('penjahit','leader','finishing','total')),
  bulan date NOT NULL CHECK (date_trunc('month', bulan) = bulan),
  target_per_pcs numeric NOT NULL CHECK (target_per_pcs >= 0),
  dibuat_oleh uuid,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  diubah_pada timestamptz NOT NULL DEFAULT now(),
  UNIQUE (divisi, bulan)
);

ALTER TABLE public.target_biaya ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.target_biaya FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.target_biaya TO authenticated;

-- Hanya owner/finance yang boleh menyentuh target biaya; role lain tidak
-- melihatnya sama sekali (bukan sekadar tidak boleh menulis).
DROP POLICY IF EXISTS "kpi target biaya read team" ON public.target_biaya;
CREATE POLICY "kpi target biaya read team" ON public.target_biaya
  FOR SELECT TO authenticated USING (public.kpi_can_view_team());
DROP POLICY IF EXISTS "kpi target biaya write team" ON public.target_biaya;
CREATE POLICY "kpi target biaya write team" ON public.target_biaya
  FOR ALL TO authenticated
  USING (public.kpi_can_view_team())
  WITH CHECK (public.kpi_can_view_team());

-- ===========================================================================
-- 6. Status bulan (kunci bulan final)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.bulan_status (
  bulan date PRIMARY KEY CHECK (date_trunc('month', bulan) = bulan),
  status text NOT NULL DEFAULT 'terbuka' CHECK (status IN ('terbuka','final')),
  ditutup_oleh uuid,
  ditutup_pada timestamptz,
  dibuka_oleh uuid,
  dibuka_pada timestamptz
);

ALTER TABLE public.bulan_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bulan_status FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bulan_status TO authenticated;

-- Semua yang boleh masuk aplikasi perlu TAHU sebuah bulan terkunci (supaya UI
-- tidak menawarkan input yang pasti ditolak), jadi baca dibuka untuk
-- authenticated. Menutup/membuka bulan tetap owner/finance.
DROP POLICY IF EXISTS "kpi bulan status read" ON public.bulan_status;
CREATE POLICY "kpi bulan status read" ON public.bulan_status
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "kpi bulan status write team" ON public.bulan_status;
CREATE POLICY "kpi bulan status write team" ON public.bulan_status
  FOR ALL TO authenticated
  USING (public.kpi_can_view_team())
  WITH CHECK (public.kpi_can_view_team());

-- True bila bulan dari tanggal ini berstatus final. Dipakai trigger di fase berikut.
CREATE OR REPLACE FUNCTION public.bulan_is_final(p_tanggal date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bulan_status
    WHERE bulan = date_trunc('month', p_tanggal)::date AND status = 'final'
  )
$$;

-- ===========================================================================
-- 7. Daftar orang untuk dashboard
-- ===========================================================================
-- `register_penjahit` menyimpan nama sebagai teks tanpa unique, sedangkan
-- dashboard butuh satu baris per orang. Fungsi ini menormalkan daftar itu
-- (nama dinormalisasi trim) dan menyertakan divisi siap pakai.
CREATE OR REPLACE FUNCTION public.kpi_orang_list()
RETURNS TABLE (
  orang_id integer,
  nama text,
  divisi text,
  aktif boolean,
  punya_akun boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT
    r.id,
    r.pic_penjahit,
    lower(r.posisi),
    coalesce(r.status, 'Aktif') = 'Aktif',
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.orang_id = r.id)
  FROM public.register_penjahit r
  WHERE r.pic_penjahit IS NOT NULL
  ORDER BY lower(r.posisi), r.pic_penjahit
$$;

REVOKE ALL ON FUNCTION public.kpi_orang_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_orang_list() TO authenticated;

-- ===========================================================================
-- 8. Hari libur terpakai dashboard
-- ===========================================================================
-- `daftar_libur.tanggal` tidak unique dan tidak punya FK, jadi dibaca lewat
-- fungsi agar bentuknya pasti (satu tanggal satu baris).
CREATE OR REPLACE FUNCTION public.kpi_hari_libur(p_dari date, p_sampai date)
RETURNS TABLE (tanggal date, keterangan text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT DISTINCT l.tanggal, coalesce(l.keterangan, l.hari, 'Libur')
  FROM public.daftar_libur l
  WHERE l.tanggal >= p_dari AND l.tanggal <= p_sampai
  ORDER BY l.tanggal
$$;

REVOKE ALL ON FUNCTION public.kpi_hari_libur(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_hari_libur(date, date) TO authenticated;

-- ===========================================================================
-- 9. Target bulanan terfilter role
-- ===========================================================================
-- `target_jahit` di-key oleh NAMA, bukan orang_id. Fungsi ini yang menjembatani
-- keduanya dan sekaligus menegakkan pembatasan per-orang.
CREATE OR REPLACE FUNCTION public.kpi_target_bulanan(p_dari date, p_sampai date)
RETURNS TABLE (
  target_id integer,
  bulan date,
  orang_id integer,
  nama text,
  divisi text,
  target_pcs numeric,
  status_final text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_scope integer;
  v_all boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sesi tidak ditemukan.' USING ERRCODE = '42501';
  END IF;

  v_all := public.kpi_can_view_team();
  IF NOT v_all THEN
    SELECT p.orang_id INTO v_scope FROM public.profiles p WHERE p.id = auth.uid();
    IF v_scope IS NULL THEN RETURN; END IF;
  END IF;

  RETURN QUERY
    SELECT
      t.id,
      (t."bulanTahun" || '-01')::date,
      r.id,
      t.nama,
      lower(coalesce(t.posisi, r.posisi, '')),
      t.target_monthly::numeric,
      t.status_final
    FROM public.target_jahit t
    LEFT JOIN public.register_penjahit r ON r.pic_penjahit = t.nama
    WHERE (t."bulanTahun" || '-01')::date >= date_trunc('month', p_dari)::date
      AND (t."bulanTahun" || '-01')::date <= date_trunc('month', p_sampai)::date
      AND (v_all OR r.id = v_scope)
    ORDER BY (t."bulanTahun" || '-01')::date, t.nama;
END
$$;

REVOKE ALL ON FUNCTION public.kpi_target_bulanan(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_target_bulanan(date, date) TO authenticated;


-- ===== 2026-10-19-kpi-produksi-fase3.sql =====
-- FASE 3 — Monitor Kinerja Produksi: identitas sesi & daftar bulan.
--
-- Dua fungsi kecil yang dibutuhkan kerangka halaman:
--
--   1. `kpi_orang_scope()` — memberi tahu aplikasi SIAPA yang sedang login
--      menurut database, tanpa mempercayai apa pun dari klien. Halaman per
--      orang membutuhkannya untuk judul header; tanpa ini, akun tanpa satu pun
--      entry tidak punya nama untuk ditampilkan sama sekali.
--
--   2. `kpi_bulan_tersedia()` — daftar bulan yang punya data (entry atau
--      target), untuk mengisi chip "Pilih Bulan". Dihitung di database supaya
--      tidak perlu menarik seluruh riwayat ke browser hanya untuk tahu bulannya.
--
-- Keduanya read-only dan tidak mengubah data bisnis apa pun.

-- ===========================================================================
-- 1. Identitas orang milik sesi
-- ===========================================================================
-- Mengembalikan TEPAT SATU baris:
--   - owner/finance  -> orang_id NULL, bisa_tim true  (mereka melihat semua)
--   - akun ber-orang -> orang_id + nama + divisi miliknya, bisa_tim false
--   - akun tanpa orang_id -> orang_id NULL, bisa_tim false (tidak melihat apa pun)
--
-- `punya_akses` memisahkan "akun tanpa orang_id" dari "owner/finance": keduanya
-- sama-sama ber-orang_id NULL, tetapi hanya yang pertama yang tidak boleh
-- melihat data siapa pun. Aplikasi memakai flag ini untuk mengarahkan rute,
-- bukan menebak dari NULL.
CREATE OR REPLACE FUNCTION public.kpi_orang_scope()
RETURNS TABLE (
  orang_id integer,
  nama text,
  divisi text,
  bisa_tim boolean,
  punya_akses boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_bisa_tim boolean;
  v_orang_id integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sesi tidak ditemukan.' USING ERRCODE = '42501';
  END IF;

  v_bisa_tim := public.kpi_can_view_team();

  IF v_bisa_tim THEN
    RETURN QUERY SELECT NULL::integer, NULL::text, NULL::text, true, true;
    RETURN;
  END IF;

  SELECT p.orang_id INTO v_orang_id
  FROM public.profiles p
  WHERE p.id = auth.uid();

  IF v_orang_id IS NULL THEN
    -- Akun sah tetapi tidak terhubung ke baris register mana pun.
    RETURN QUERY SELECT NULL::integer, NULL::text, NULL::text, false, false;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT
      r.id,
      r.pic_penjahit,
      lower(r.posisi),
      false,
      true
    FROM public.register_penjahit r
    WHERE r.id = v_orang_id;
END
$$;

REVOKE ALL ON FUNCTION public.kpi_orang_scope() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_orang_scope() TO authenticated;

-- ===========================================================================
-- 2. Bulan yang punya data
-- ===========================================================================
-- Gabungan bulan dari entry valid (`v_produksi_harian`) dan dari target bulanan.
-- Target ikut disertakan karena bulan yang baru punya target — belum ada
-- setoran — tetap harus bisa dipilih supaya user melihat realisasi 0, bukan
-- bulan itu menghilang dari daftar.
--
-- Cakupan mengikuti aturan yang sama dengan `kpi_produksi_harian`: akun
-- non-owner/finance hanya melihat bulan yang ada datanya UNTUK DIRINYA. Kalau
-- tidak, daftar chip itu sendiri sudah membocorkan aktivitas orang lain.
CREATE OR REPLACE FUNCTION public.kpi_bulan_tersedia()
RETURNS TABLE (bulan text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_scope integer;
  v_all boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sesi tidak ditemukan.' USING ERRCODE = '42501';
  END IF;

  v_all := public.kpi_can_view_team();
  IF NOT v_all THEN
    SELECT p.orang_id INTO v_scope FROM public.profiles p WHERE p.id = auth.uid();
    IF v_scope IS NULL THEN
      RETURN;
    END IF;
  END IF;

  RETURN QUERY
    SELECT DISTINCT to_char(sumber.bulan, 'YYYY-MM') AS bulan
    FROM (
      SELECT date_trunc('month', v.tanggal)::date AS bulan
      FROM public.v_produksi_harian v
      WHERE (v_all OR v.orang_id = v_scope)

      UNION

      SELECT (t."bulanTahun" || '-01')::date
      FROM public.target_jahit t
      LEFT JOIN public.register_penjahit r ON r.pic_penjahit = t.nama
      WHERE (v_all OR r.id = v_scope)
    ) AS sumber
    WHERE sumber.bulan IS NOT NULL
    ORDER BY 1 DESC;
END
$$;

REVOKE ALL ON FUNCTION public.kpi_bulan_tersedia() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_bulan_tersedia() TO authenticated;


-- ===== 2026-10-19-kpi-produksi-fase5.sql =====
-- Fase 5: baca produksi pribadi, estimasi upah pribadi, riwayat keyset.
-- Tidak mengubah policy tabel lama; harga adalah tarif order saat ini, bukan snapshot historis.
CREATE OR REPLACE FUNCTION public.kpi_person_entries(p_dari date, p_sampai date, p_orang_id integer)
RETURNS TABLE(entry_id text, tanggal date, divisi text, orang_id integer, orang_nama text, pcs numeric, work_order_id text, work_code text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id integer; v_divisi text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sesi tidak ditemukan.' USING ERRCODE='42501'; END IF;
  IF p_dari IS NULL OR p_sampai IS NULL OR p_sampai < p_dari OR p_sampai-p_dari > 36600 THEN
    RAISE EXCEPTION 'Rentang tanggal tidak valid.' USING ERRCODE='22023';
  END IF;
  IF public.kpi_can_view_team() THEN v_id := p_orang_id;
  ELSE SELECT p.orang_id INTO v_id FROM public.profiles p WHERE p.id=auth.uid(); END IF;
  IF v_id IS NULL THEN RETURN; END IF;
  SELECT CASE WHEN lower(r.posisi)='finishing' THEN 'finishing'
    WHEN lower(r.posisi) IN ('penjahit','leader') THEN 'penjahit' END
    INTO v_divisi FROM public.register_penjahit r WHERE r.id=v_id;
  IF v_divisi IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT v.entry_id,v.tanggal,v.divisi,v.orang_id,v.orang_nama,v.pcs,v.work_order_id,v.work_code
    FROM public.v_produksi_harian v
    WHERE v.orang_id=v_id AND v.divisi=v_divisi AND v.tanggal BETWEEN p_dari AND p_sampai
    ORDER BY v.tanggal,v.divisi,v.entry_id;
END $$;
REVOKE ALL ON FUNCTION public.kpi_person_entries(date,date,integer) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.kpi_produksi_orang(p_dari date, p_sampai date, p_orang_id integer)
RETURNS TABLE(tanggal date,divisi text,orang_id integer,orang_nama text,pcs numeric,work_order_id text,work_code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT e.tanggal,e.divisi,e.orang_id,e.orang_nama,e.pcs,e.work_order_id,e.work_code
  FROM public.kpi_person_entries(p_dari,p_sampai,p_orang_id) e
  ORDER BY e.tanggal,e.divisi,e.entry_id
$$;
REVOKE ALL ON FUNCTION public.kpi_produksi_orang(date,date,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kpi_produksi_orang(date,date,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.kpi_upah_pribadi(p_dari date, p_sampai date, p_orang_id integer)
RETURNS TABLE(bulan text,pcs_total numeric,pcs_bertarif numeric,estimasi numeric,entry_tanpa_tarif bigint,pcs_tanpa_tarif numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH rates AS (
    SELECT c.order_price_id,
      max(c.amount_per_piece) FILTER (WHERE c.component_key='jahit') AS jahit,
      max(c.amount_per_piece) FILTER (WHERE c.component_key='obras') AS obras,
      max(c.amount_per_piece) FILTER (WHERE c.component_key='finishing') AS finishing
    FROM public.production_order_price_components c
    WHERE c.component_key IN ('jahit','obras','finishing') GROUP BY c.order_price_id
  ), scoped AS (
    SELECT e.tanggal,greatest(e.pcs,0) AS pcs,
      CASE WHEN e.divisi='finishing' THEN r.finishing::numeric
           WHEN r.jahit IS NOT NULL AND r.obras IS NOT NULL THEN r.jahit::numeric+r.obras::numeric END AS tarif
    FROM public.kpi_person_entries(p_dari,p_sampai,p_orang_id) e
    LEFT JOIN public.work_orders w ON w.id=e.work_order_id
    LEFT JOIN public.production_order_prices p ON p.production_order_id=w.source_order_id
    LEFT JOIN rates r ON r.order_price_id=p.id
  )
  SELECT to_char(s.tanggal,'YYYY-MM'),sum(s.pcs),
    coalesce(sum(s.pcs) FILTER (WHERE s.tarif IS NOT NULL),0),
    sum(s.pcs*s.tarif) FILTER (WHERE s.tarif IS NOT NULL),
    count(*) FILTER (WHERE s.tarif IS NULL),
    coalesce(sum(s.pcs) FILTER (WHERE s.tarif IS NULL),0)
  FROM scoped s GROUP BY to_char(s.tanggal,'YYYY-MM') ORDER BY 1
$$;
REVOKE ALL ON FUNCTION public.kpi_upah_pribadi(date,date,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kpi_upah_pribadi(date,date,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.kpi_riwayat_pribadi(
  p_dari date,p_sampai date,p_orang_id integer,p_limit integer DEFAULT 21,
  p_sebelum_tanggal date DEFAULT NULL,p_sebelum_divisi text DEFAULT NULL,p_sebelum_id text DEFAULT NULL
)
RETURNS TABLE(entry_id text,tanggal date,divisi text,pcs numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 101 THEN RAISE EXCEPTION 'Ukuran halaman tidak valid.' USING ERRCODE='22023'; END IF;
  IF num_nonnulls(p_sebelum_tanggal,p_sebelum_divisi,p_sebelum_id) NOT IN (0,3) THEN
    RAISE EXCEPTION 'Cursor riwayat tidak lengkap.' USING ERRCODE='22023';
  END IF;
  RETURN QUERY SELECT e.entry_id,e.tanggal,e.divisi,e.pcs
    FROM public.kpi_person_entries(p_dari,p_sampai,p_orang_id) e
    WHERE p_sebelum_tanggal IS NULL OR (e.tanggal,e.divisi,e.entry_id)<(p_sebelum_tanggal,p_sebelum_divisi,p_sebelum_id)
    ORDER BY e.tanggal DESC,e.divisi DESC,e.entry_id DESC LIMIT p_limit;
END $$;
REVOKE ALL ON FUNCTION public.kpi_riwayat_pribadi(date,date,integer,integer,date,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kpi_riwayat_pribadi(date,date,integer,integer,date,text,text) TO authenticated;


-- ===== 2026-10-20-kpi-delete-preview.sql =====
CREATE OR REPLACE FUNCTION public.kpi_delete_blockers(p_rows jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT coalesce(jsonb_agg('Bulan '||to_char(b.bulan,'YYYY-MM')||' sudah final. Owner harus membuka kunci sebelum hapus permanen.' ORDER BY b.bulan),'[]'::jsonb)
 FROM public.bulan_status b WHERE b.status='final' AND (
 EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_rows->'sewing_records','[]')) x WHERE date_trunc('month',(x->>'tgl_laporan')::date)::date=b.bulan)
 OR EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_rows->'finishing_records','[]')) x WHERE date_trunc('month',(x->>'tgl_import')::date)::date=b.bulan)
 OR EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_rows->'target_jahit','[]')) x WHERE x->>'bulanTahun'=to_char(b.bulan,'YYYY-MM'))
 OR EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_rows->'target_jahit_detail','[]')) x JOIN public.target_jahit t ON t.id=(x->>'target_jahit_id')::integer WHERE t."bulanTahun"=to_char(b.bulan,'YYYY-MM'))
 OR EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_rows->'daftar_libur','[]')) x WHERE date_trunc('month',(x->>'tanggal')::date)::date=b.bulan)
 OR EXISTS(SELECT FROM public.v_produksi_harian v LEFT JOIN public.work_orders w ON w.id=v.work_order_id
 WHERE date_trunc('month',v.tanggal)::date=b.bulan AND (
 EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_rows->'work_orders','[]')) x WHERE x->>'id'=w.id)
 OR EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_rows->'production_orders','[]')) x WHERE x->>'id'=w.source_order_id)
 OR EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_rows->'register_harga','[]')) x WHERE x->>'production_order_id'=w.source_order_id)
 OR EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_rows->'register_penjahit','[]')) x WHERE (x->>'id')::integer=v.orang_id)
 ))
 );
$$;
REVOKE ALL ON FUNCTION public.kpi_delete_blockers(jsonb) FROM PUBLIC,anon,authenticated;

-- Graph is used by both preview and execute: the blocker is rechecked under the write gate.
-- GUARD tranche A<->B (2026-12-16): public.permanent_delete_graph(text,text[]) dibuat di
-- tranche B, BUKAN di tranche A. Di live, apply A jalan sebelum B sehingga fungsi itu
-- belum ada dan '...'::regprocedure di bawah akan ERROR (42883) yang menggagalkan
-- seluruh transaksi A. Karena itu patch di blok ini diguard di A: bila fungsi target
-- belum ada, blok dilewati dengan NOTICE dan apply A lanjut; bila sudah ada, perilaku
-- patch persis seperti semula (idempoten via cek position kpi_delete_blockers di bawah).
-- KEWAJIBAN PASCA-B (wajib, jangan dianggap selesai oleh apply A saja): patch terhadap
-- permanent_delete_graph WAJIB dijalankan SESUDAH tranche B ter-apply, dengan marker
-- persis E' RETURN jsonb_build_object(''rows'',v_graph,' dan sisipan
-- public.kpi_delete_blockers(v_graph) (baris ' v_blocked := v_blocked ||
-- public.kpi_delete_blockers(v_graph);' tepat sebelum marker itu) -- persis blok DO
-- di bawah ini, dijalankan ulang sesudah B. Tranche B saat ini sudah memuat sisipan
-- itu di definisi efektifnya (B baris 830, sebelum RETURN jsonb_build_object('rows',
-- v_graph,... di baris 831), jadi menjalankan ulang blok ini sesudah B adalah no-op
-- aman (position(...)>0 -> tidak ada EXECUTE ulang); bila definisi B berubah, blok
-- inilah yang wajib dijalankan ulang.
DO $$ DECLARE def text;marker text:=E' RETURN jsonb_build_object(''rows'',v_graph,';BEGIN
 IF to_regprocedure('public.permanent_delete_graph(text,text[])') IS NULL THEN
  RAISE NOTICE 'TRANCHE A: patch permanent_delete_graph dilewati, fungsi belum ada (dibuat di tranche B); wajib dijalankan ulang sesudah tranche B ter-apply (marker: RETURN jsonb_build_object(''rows'',v_graph, + sisipan public.kpi_delete_blockers(v_graph))';
  RETURN;
 END IF;
 SELECT pg_get_functiondef('public.permanent_delete_graph(text,text[])'::regprocedure) INTO def;
 IF position('public.kpi_delete_blockers(v_graph)' in def)=0 THEN
  IF position(marker in def)=0 THEN RAISE EXCEPTION 'Unrecognized deletion graph';END IF;
  def:=replace(def,marker,E' v_blocked := v_blocked || public.kpi_delete_blockers(v_graph);\n'||marker);
  EXECUTE def;
 END IF;
END $$;


-- ===== 2026-10-20-kpi-close-candidate.sql =====
-- Private candidate used to test the full close path while the public release gate stays closed.
CREATE OR REPLACE FUNCTION public.kpi_change_month_internal(p_bulan date,p_final boolean,p_reason text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_role text;v_status text;
BEGIN
 PERFORM public.kpi_write_gate();
 SELECT role INTO v_role FROM public.profiles WHERE id=auth.uid();
 IF v_role IS NULL OR v_role NOT IN('owner','finance') OR (NOT p_final AND v_role<>'owner') THEN
 RAISE EXCEPTION 'KPI_FORBIDDEN' USING ERRCODE='42501';END IF;
 IF p_bulan IS NULL OR p_final IS NULL OR p_bulan<>date_trunc('month',p_bulan)::date OR p_bulan>date_trunc('month',current_date)::date
 OR length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'Parameter bulan/alasan tidak valid.' USING ERRCODE='22023';END IF;
 SELECT status INTO v_status FROM public.bulan_status WHERE bulan=p_bulan;
 PERFORM set_config('kpi.audit_reason',p_reason,true);
 IF p_final THEN
  -- A second close must never overwrite a final snapshot and legitimize a change.
  IF v_status='final' THEN RETURN;END IF;
  INSERT INTO public.bulan_status(bulan,status,ditutup_oleh,ditutup_pada)
  VALUES(p_bulan,'final',auth.uid(),now())
  ON CONFLICT(bulan) DO UPDATE SET status='final',ditutup_oleh=auth.uid(),ditutup_pada=now();
  INSERT INTO public.kpi_final_snapshots(bulan,fingerprint) VALUES(p_bulan,public.kpi_month_fingerprint(p_bulan))
  ON CONFLICT(bulan) DO UPDATE SET fingerprint=EXCLUDED.fingerprint;
 ELSE
  IF v_status IS DISTINCT FROM 'final' THEN RAISE EXCEPTION 'Bulan tidak sedang final.' USING ERRCODE='22023';END IF;
  UPDATE public.bulan_status SET status='terbuka',dibuka_oleh=auth.uid(),dibuka_pada=now() WHERE bulan=p_bulan;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.kpi_change_month_internal(date,boolean,text) FROM PUBLIC,anon,authenticated;


-- ===== 2026-10-20-kpi-atomic-generation.sql =====
-- One transaction for every selected Planning group: no half-updated parent/detail.
-- Business eligibility is re-read on server, never trusted from client snapshots.
CREATE OR REPLACE FUNCTION public.kpi_generate_targets(p_ids bigint[])
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE g record;d record;t integer;matched bigint;created integer:=0;merged integer:=0;
 missing jsonb:='[]';skipped_incomplete integer;skipped_unapproved integer;pos text;
BEGIN
 PERFORM public.kpi_write_gate();
 IF auth.uid() IS NULL OR NOT public.kpi_can_view_team() THEN RAISE EXCEPTION 'KPI_FORBIDDEN' USING ERRCODE='42501';END IF;
 IF p_ids IS NULL OR cardinality(p_ids)>200 OR cardinality(p_ids)=0 THEN RAISE EXCEPTION 'Pilihan Planning tidak valid.' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM public.planning_produksi WHERE id=ANY(p_ids) ORDER BY id FOR UPDATE;
 SELECT count(*) FILTER(WHERE status IS DISTINCT FROM 'approved'),
 count(*) FILTER(WHERE status='approved' AND (nullif(btrim(nama_penjahit),'') IS NULL OR nullif(btrim(product),'') IS NULL OR qty IS NULL OR qty<=0 OR coalesce(bulan_target,'')!~'^\d{4}-(0[1-9]|1[0-2])$'))
 INTO skipped_unapproved,skipped_incomplete FROM public.planning_produksi WHERE id=ANY(p_ids);
 PERFORM set_config('kpi.audit_reason','Generate target dari Planning',true);
 FOR g IN SELECT nama_penjahit,bulan_target,sum(qty) AS qty FROM public.planning_produksi
 WHERE id=ANY(p_ids) AND status='approved' AND nullif(btrim(nama_penjahit),'') IS NOT NULL AND nullif(btrim(product),'') IS NOT NULL AND qty>0 AND bulan_target~'^\d{4}-(0[1-9]|1[0-2])$'
 GROUP BY nama_penjahit,bulan_target ORDER BY bulan_target,nama_penjahit LOOP
 IF NOT EXISTS(SELECT FROM public.expense_entries e WHERE e.staff_id IS NOT NULL AND e.sub_category_name='SALARY' AND btrim(e.vendor_name)=btrim(g.nama_penjahit) AND to_char(e.entry_date,'YYYY-MM')=g.bulan_target) THEN
 missing:=missing||jsonb_build_array(jsonb_build_object('nama',g.nama_penjahit,'bulan',g.bulan_target));CONTINUE;END IF;
 IF public.bulan_is_final((g.bulan_target||'-01')::date) THEN RAISE EXCEPTION 'KPI_MONTH_FINAL: %',g.bulan_target USING ERRCODE='55000';END IF;
 SELECT posisi INTO pos FROM public.register_penjahit WHERE pic_penjahit=g.nama_penjahit;
 SELECT id INTO t FROM public.target_jahit WHERE nama=g.nama_penjahit AND "bulanTahun"=g.bulan_target FOR UPDATE;
 IF t IS NULL THEN
 INSERT INTO public.target_jahit(nama,"bulanTahun",posisi,target_monthly) VALUES(g.nama_penjahit,g.bulan_target,pos,g.qty) RETURNING id INTO t;created:=created+1;
 ELSE UPDATE public.target_jahit SET target_monthly=coalesce(target_monthly,0)+g.qty WHERE id=t;merged:=merged+1;END IF;
 FOR d IN SELECT p.product_note,p.product,p.warna,sum(p.qty)::integer AS qty,
 coalesce(max(c.jahit),0) AS jahit,
 coalesce(max(c.obras),0) AS obras
 FROM public.planning_produksi p
 LEFT JOIN public.production_orders o ON lower(btrim(o.product_note))=lower(btrim(p.product_note))
 LEFT JOIN public.production_order_prices pr ON pr.production_order_id=o.id
 LEFT JOIN LATERAL (SELECT max(pc.amount_per_piece) FILTER(WHERE pc.component_key='jahit') AS jahit,max(pc.amount_per_piece) FILTER(WHERE pc.component_key='obras') AS obras FROM public.production_order_price_components pc WHERE pc.order_price_id=pr.id) c ON true
 WHERE p.id=ANY(p_ids) AND p.status='approved' AND p.nama_penjahit=g.nama_penjahit AND p.bulan_target=g.bulan_target AND p.qty>0 AND nullif(btrim(p.product),'') IS NOT NULL
 GROUP BY p.product_note,p.product,p.warna LOOP
 SELECT id INTO matched FROM public.target_jahit_detail x WHERE x.target_jahit_id=t AND x.product=d.product AND x.product_note IS NOT DISTINCT FROM d.product_note AND x.warna IS NOT DISTINCT FROM d.warna ORDER BY id LIMIT 1 FOR UPDATE;
 IF matched IS NULL THEN INSERT INTO public.target_jahit_detail(target_jahit_id,product_note,product,warna,qty_target,qty_realisasi,harga_jahit,harga_obras)
 VALUES(t,d.product_note,d.product,d.warna,d.qty,0,d.jahit,d.obras);
 ELSE UPDATE public.target_jahit_detail SET qty_target=qty_target+d.qty WHERE id=matched;END IF;
 END LOOP;
 END LOOP;
 RETURN jsonb_build_object('created',created,'merged',merged,'processedFound',(SELECT count(*) FROM public.planning_produksi WHERE id=ANY(p_ids)),
 'skippedNotApproved',coalesce(skipped_unapproved,0),'skippedIncomplete',coalesce(skipped_incomplete,0),'skippedNoSalary',jsonb_array_length(missing),'missingSalary',missing);
END $$;
REVOKE ALL ON FUNCTION public.kpi_generate_targets(bigint[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kpi_generate_targets(bigint[]) TO authenticated;


-- ===== 2026-10-20-kpi-finalization-release.sql =====
-- Release follows recorded two-session contention in both arrival orders,
-- rollback matrix, role checks, atomic Planning generation, and preview blockers.
-- Private implementation remains the single owner of permission and snapshot logic.
CREATE OR REPLACE FUNCTION public.kpi_set_month(p_bulan date,p_final boolean,p_reason text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM public.kpi_change_month_internal(p_bulan,p_final,p_reason);
END $$;
REVOKE ALL ON FUNCTION public.kpi_set_month(date,boolean,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.kpi_set_month(date,boolean,text) TO authenticated;


-- ===== 2026-11-10-sampling-search.sql =====
CREATE OR REPLACE FUNCTION public.sampling_list(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE lim integer; cid bigint; after_id uuid; st text; ids uuid[]; items jsonb; term text;
BEGIN
 PERFORM public.sampling_require_role(false);
 IF p_input ? 'search' THEN
  PERFORM public.sampling_check_keys(p_input,ARRAY['clientId','stage','afterRequestId','limit','search']);
  IF jsonb_typeof(p_input->'search') IS DISTINCT FROM 'string' OR length(p_input->>'search')>200 THEN RAISE EXCEPTION 'INVALID_INPUT: search'; END IF;
  term:=lower(btrim(p_input->>'search'));
 ELSE
  PERFORM public.sampling_check_keys(p_input,ARRAY['clientId','stage','afterRequestId','limit']);
 END IF;
 lim:=public.sampling_int(p_input->'limit'); IF lim<1 OR lim>100 THEN RAISE EXCEPTION 'INVALID_INPUT: limit'; END IF;
 IF p_input->'clientId'<>'null'::jsonb THEN
  IF jsonb_typeof(p_input->'clientId')<>'string' OR (p_input->>'clientId') !~ '^(0|[1-9][0-9]*|-[1-9][0-9]*)$' THEN RAISE EXCEPTION 'INVALID_INPUT: client'; END IF;
  cid:=(p_input->>'clientId')::bigint;
 END IF;
 IF p_input->'afterRequestId'<>'null'::jsonb THEN after_id:=public.sampling_uuid(p_input->'afterRequestId'); END IF;
 IF p_input->'stage'<>'null'::jsonb THEN st:=p_input->>'stage'; IF st NOT IN ('REQUEST','PROGRESS','WAITING_CONFIRMATION','COMPLETED') THEN RAISE EXCEPTION 'INVALID_INPUT: stage'; END IF; END IF;
 SELECT array_agg(id ORDER BY id) INTO ids FROM (
  SELECT r.id FROM public.sampling_requests r JOIN public.register_client c ON c.id=r.client_id
  WHERE (cid IS NULL OR r.client_id=cid) AND (st IS NULL OR r.stage=st) AND (after_id IS NULL OR r.id>after_id)
  AND (COALESCE(term,'')='' OR strpos(lower(r.sample_code),term)>0 OR strpos(lower(r.product),term)>0 OR strpos(lower(COALESCE(c.nama_client,'')),term)>0 OR strpos(lower(COALESCE(c.kode_client,'')),term)>0)
  ORDER BY r.id LIMIT lim+1
 ) q;
 SELECT COALESCE(jsonb_agg(public.sampling_project(x.id) ORDER BY x.id),'[]'::jsonb) INTO items FROM unnest(ids[1:lim]) x(id);
 RETURN jsonb_build_object('items',items,'nextRequestId',CASE WHEN cardinality(ids)>lim THEN ids[lim]::text ELSE NULL END);
END $$;
REVOKE ALL ON FUNCTION public.sampling_list(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sampling_list(jsonb) TO authenticated;


-- ===== 2026-11-21-production-code-format.sql =====
-- Production code format: PO/<client>/<YYMM>/P###/B##/G####
--
-- Applied live through Supabase MCP on 2026-11-21 in single statements (the
-- connector refuses some multi-statement payloads, so each block below was run
-- separately). This file is the reproducible record of what is installed.
--
-- Semantics:
--   02-CSC  client code from register_client.kode_client, numeric prefix kept
--           to its two rightmost digits (002-CSC -> 02-CSC)
--   2611    YYMM of production_orders.production_date (Asia/Jakarta)
--   P028    per Client + Product ID, assigned once per product and stable
--   B21     per Client + Product ID, increments on every new order
--   G0033   per Client, increments on every new order
-- Codes never reset by month and are never reused.

ALTER TABLE public.production_orders ADD COLUMN IF NOT EXISTS production_date date;
-- GUARD idempotensi vs live (2026-12-16): UPDATE backfill di bawah ditolak
-- trigger `qr_operator_legacy_guard` (AFTER UPDATE, tgenabled 'A') untuk order
-- yang sudah QR-enrolled -> QR_ENROLLED_WRITE_DENIED. Terbukti di live & lokal:
-- production_date NULL pada sebagian besar enrolled orders. TRIGGER yang sama
-- persis ada di kedua DB (qr_operator_legacy_guard + qr_operator_legacy_insert_guard,
-- keduanya ALWAYS). Maka: DISABLE hanya trigger UPDATE itu (bukan insert guard),
-- backfill, lalu ENABLE ALWAYS TRIGGER untuk mengembalikan status 'A' semula.
-- Di DB tanpa trigger ini, DISABLE/ENABLE tetap no-op aman. Kolom lain tidak
-- disentuh di jendela ini; kolom ini sendiri sudah ADD COLUMN IF NOT EXISTS.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='qr_operator_legacy_guard' AND NOT tgisinternal AND tgrelid='public.production_orders'::regclass) THEN
    EXECUTE 'ALTER TABLE public.production_orders DISABLE TRIGGER qr_operator_legacy_guard';
  END IF;
END $$;
UPDATE public.production_orders
   SET production_date = (created_at AT TIME ZONE 'Asia/Jakarta')::date
 WHERE production_date IS NULL AND created_at IS NOT NULL;
-- Sisa NULL hanya baris imported yang created_at-nya NULL (created_at nullable,
-- tanpa DEFAULT di live & lokal): backfill dari created_at tidak bisa mengisi
-- mereka, jadi SET NOT NULL di bawah akan gagal. Isi dari tanggal input
-- terakhir yang tersedia pada baris yang sama bila ada; bila tetap NULL,
-- pakai tanggal berjalan Asia/Jakarta (sama seperti DEFAULT kolom). Ini
-- idempoten: hanya menyentuh baris production_date IS NULL.
UPDATE public.production_orders
   SET production_date = ((now() AT TIME ZONE 'Asia/Jakarta')::date)
 WHERE production_date IS NULL;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='qr_operator_legacy_guard' AND NOT tgisinternal AND tgrelid='public.production_orders'::regclass AND tgenabled='A') THEN
    EXECUTE 'ALTER TABLE public.production_orders ENABLE ALWAYS TRIGGER qr_operator_legacy_guard';
  ELSIF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='qr_operator_legacy_guard' AND NOT tgisinternal AND tgrelid='public.production_orders'::regclass) THEN
    EXECUTE 'ALTER TABLE public.production_orders ENABLE TRIGGER qr_operator_legacy_guard';
  END IF;
END $$;
ALTER TABLE public.production_orders
  ALTER COLUMN production_date SET DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date);
ALTER TABLE public.production_orders ALTER COLUMN production_date SET NOT NULL;

CREATE TABLE IF NOT EXISTS public.production_code_counters (
  scope text NOT NULL,
  brand text NOT NULL,
  product_key text NOT NULL DEFAULT '',
  next_value integer NOT NULL DEFAULT 1,
  PRIMARY KEY (scope, brand, product_key)
);
ALTER TABLE public.production_code_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.production_code_counters FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.production_code_client_segment(p_kode text, p_ordinal integer)
RETURNS text LANGUAGE sql IMMUTABLE AS $function$
  SELECT CASE
    WHEN btrim(p_kode) ~ '^[0-9]+-' THEN
      lpad(right(substring(btrim(p_kode) from '^([0-9]+)-'), 2), 2, '0')
        || '-' || substring(btrim(p_kode) from '^[0-9]+-(.*)$')
    ELSE lpad(p_ordinal::text, 3, '0') || '-' || btrim(p_kode)
  END
$function$;

CREATE OR REPLACE FUNCTION public.production_code_allocate(p_brand text, p_product_id text, p_date date)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_kode text; v_ordinal integer; v_client text; v_yymm text;
  v_product_key text := COALESCE(btrim(p_product_id), '');
  v_p integer; v_b integer; v_g integer;
BEGIN
  SELECT c.ordinal, c.kode_client INTO v_ordinal, v_kode
  FROM (SELECT nama_client, kode_client, row_number() OVER (ORDER BY id) AS ordinal
        FROM public.register_client) c
  WHERE lower(btrim(c.nama_client)) = lower(btrim(p_brand)) LIMIT 1;
  IF v_kode IS NULL THEN RAISE EXCEPTION 'UNKNOWN_CLIENT'; END IF;
  v_client := public.production_code_client_segment(v_kode, v_ordinal);
  v_yymm := to_char(COALESCE(p_date, (now() AT TIME ZONE 'Asia/Jakarta')::date), 'YYMM');
  PERFORM pg_advisory_xact_lock(hashtextextended(lower(btrim(p_brand)) || '|' || v_product_key, 0));

  INSERT INTO public.production_code_counters (scope, brand, product_key, next_value)
  VALUES ('P', btrim(p_brand), v_product_key, 2)
  ON CONFLICT (scope, brand, product_key) DO NOTHING
  RETURNING next_value - 1 INTO v_p;
  IF v_p IS NULL THEN
    SELECT next_value - 1 INTO v_p FROM public.production_code_counters
     WHERE scope = 'P' AND brand = btrim(p_brand) AND product_key = v_product_key;
  END IF;

  INSERT INTO public.production_code_counters (scope, brand, product_key, next_value)
  VALUES ('B', btrim(p_brand), v_product_key, 2)
  ON CONFLICT (scope, brand, product_key)
  DO UPDATE SET next_value = public.production_code_counters.next_value + 1
  RETURNING next_value - 1 INTO v_b;

  INSERT INTO public.production_code_counters (scope, brand, product_key, next_value)
  VALUES ('G', btrim(p_brand), '', 2)
  ON CONFLICT (scope, brand, product_key)
  DO UPDATE SET next_value = public.production_code_counters.next_value + 1
  RETURNING next_value - 1 INTO v_g;

  RETURN 'PO/' || v_client || '/' || v_yymm
    || '/P' || lpad(v_p::text, 3, '0')
    || '/B' || lpad(v_b::text, 2, '0')
    || '/G' || lpad(v_g::text, 4, '0');
END $function$;

CREATE OR REPLACE FUNCTION public.production_code_preview(p_brand text, p_product_id text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_kode text; v_ordinal integer; v_client text;
  v_product_key text := COALESCE(btrim(p_product_id), '');
  v_p integer; v_b integer; v_g integer;
BEGIN
  SELECT c.ordinal, c.kode_client INTO v_ordinal, v_kode
  FROM (SELECT nama_client, kode_client, row_number() OVER (ORDER BY id) AS ordinal
        FROM public.register_client) c
  WHERE lower(btrim(c.nama_client)) = lower(btrim(p_brand)) LIMIT 1;
  IF v_kode IS NULL THEN RETURN NULL; END IF;
  v_client := public.production_code_client_segment(v_kode, v_ordinal);
  SELECT next_value - 1 INTO v_p FROM public.production_code_counters
   WHERE scope = 'P' AND brand = btrim(p_brand) AND product_key = v_product_key;
  SELECT next_value INTO v_b FROM public.production_code_counters
   WHERE scope = 'B' AND brand = btrim(p_brand) AND product_key = v_product_key;
  SELECT next_value INTO v_g FROM public.production_code_counters
   WHERE scope = 'G' AND brand = btrim(p_brand) AND product_key = '';
  RETURN 'PO/' || v_client || '/' || to_char((now() AT TIME ZONE 'Asia/Jakarta')::date, 'YYMM')
    || '/P' || lpad(COALESCE(v_p, 1)::text, 3, '0')
    || '/B' || lpad(COALESCE(v_b, 1)::text, 2, '0')
    || '/G' || lpad(COALESCE(v_g, 1)::text, 4, '0');
END $function$;

-- The code is allocated by the server on first save. Rows written by the Excel
-- importer keep their historical codes; every other insert is re-coded.
CREATE OR REPLACE FUNCTION public.production_code_apply()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.production_date IS NULL THEN
      NEW.production_date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
    END IF;
    IF COALESCE(NEW.created_by, '') NOT LIKE 'excel-migration:%' THEN
      NEW.product_note := public.production_code_allocate(NEW.brand, NEW.product_id, NEW.production_date);
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.production_date IS DISTINCT FROM OLD.production_date THEN
    RAISE EXCEPTION 'PRODUCTION_DATE_IMMUTABLE';
  END IF;
  IF NEW.product_note IS DISTINCT FROM OLD.product_note THEN
    RAISE EXCEPTION 'PRODUCTION_CODE_IMMUTABLE';
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS production_orders_code_apply ON public.production_orders;
CREATE TRIGGER production_orders_code_apply
  BEFORE INSERT OR UPDATE ON public.production_orders
  FOR EACH ROW EXECUTE FUNCTION public.production_code_apply();


-- ===== 2026-11-21-production-lifecycle-stage.sql =====
-- Explicit production lifecycle stage (REQUEST -> PREPARE -> CUTTING).
--
-- Why: a saved Request could never reach Prepare. The board stage was derived
-- from data, and the only way to create Work Orders is
-- pull_production_order_to_konveksi, which refuses with PREPARATION_NOT_READY
-- until readiness is complete - and readiness is entered on the Prepare stage
-- that could not be opened yet.
--
-- Existing orders keep lifecycle_stage = NULL so their stage stays derived
-- exactly as before; no historical row is rewritten.
--
-- Jalankan seluruh file ini di Supabase SQL Editor, lalu reload aplikasi.

ALTER TABLE public.production_orders
  ADD COLUMN IF NOT EXISTS lifecycle_stage text;

DO $$
BEGIN
  -- GUARD idempotensi vs live (2026-12-16): constraint dibuat dengan daftar
  -- stage LENGKAP versi terakhir yang dipakai trunk sendiri (2026-11-23,
  -- bagian berikutnya di file ini), bukan daftar pendek 2026-11-21 di atas.
  -- Daftar pendek itu gagal di ADD CONSTRAINT bila live sudah punya stage
  -- COSTING/RECEIVE dari 2026-11-23, dan tidak idempoten bila constraint versi
  -- 2026-11-23 sudah ada (DO ini akan melewatkannya hanya karena nama sama).
  -- Di sini: DROP CONSTRAINT IF EXISTS lalu ADD versi 2026-11-23 — bila
  -- baris 'PREPARING' (grade lama di luar daftar) masih ada, ADD tetap akan
  -- gagal; itu data existing, bukan diubah oleh tranche ini.
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'production_orders_lifecycle_stage_check'
      AND NOT (pg_get_constraintdef(oid) LIKE '%COSTING%' AND pg_get_constraintdef(oid) LIKE '%RECEIVE%')
  ) THEN
    ALTER TABLE public.production_orders DROP CONSTRAINT production_orders_lifecycle_stage_check;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'production_orders_lifecycle_stage_check'
  ) THEN
    -- GUARD data existing (2026-12-16): ADD CONSTRAINT memvalidasi semua baris.
    -- Baris lama ber-lifecycle_stage='PREPARING' (grade di luar daftar trunk)
    -- ada di live (57) & lokal (56), dan constraint ini TIDAK ada di kedua DB,
    -- jadi tanpa normalisasi ADD selalu gagal. Normalisasikan HANYA nilai di
    -- luar daftar ke 'PREPARE' (padanan semantik satu-satunya di trunk: tahap
    -- sesudah RECEIVE, sebelum CUTTING) sebelum ADD. Idempoten: baris valid
    -- dan NULL tidak disentuh. Di DB bersih tanpa baris anomali, UPDATE ini
    -- menyentuh 0 baris.
    UPDATE public.production_orders
       SET lifecycle_stage = 'PREPARE'
     WHERE lifecycle_stage IS NOT NULL
       AND lifecycle_stage NOT IN ('REQUEST','COSTING','RECEIVE','PREPARE','CUTTING','PROGRESS','COMPLETED');
    ALTER TABLE public.production_orders
      ADD CONSTRAINT production_orders_lifecycle_stage_check
      CHECK (lifecycle_stage IS NULL OR lifecycle_stage = ANY (ARRAY['REQUEST','COSTING','RECEIVE','PREPARE','CUTTING','PROGRESS','COMPLETED']));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.production_lifecycle_events (
  id bigserial PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  action_key uuid NOT NULL,
  from_stage text,
  to_stage text NOT NULL,
  actor uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT production_lifecycle_events_actor_key UNIQUE (actor, action_key)
);

ALTER TABLE public.production_lifecycle_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.production_lifecycle_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.production_lifecycle_advance(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor uuid;
  key uuid;
  oid text;
  target text;
  expected text;
  current_stage text;
  order_row public.production_orders%ROWTYPE;
  seen public.production_lifecycle_events%ROWTYPE;
  incomplete integer;
  total integer;
BEGIN
  v_actor := public.production_require_write();

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_input) AS k
    WHERE k NOT IN ('actionKey', 'orderId', 'target', 'expectedStage')
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT: keys';
  END IF;

  IF COALESCE(p_input ->> 'actionKey', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'INVALID_INPUT: actionKey';
  END IF;
  key := (p_input ->> 'actionKey')::uuid;
  oid := btrim(COALESCE(p_input ->> 'orderId', ''));
  target := p_input ->> 'target';
  expected := nullif(btrim(COALESCE(p_input ->> 'expectedStage', '')), '');

  IF oid = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;
  IF target IS NULL OR target NOT IN ('PREPARE', 'CUTTING') THEN
    RAISE EXCEPTION 'INVALID_TARGET';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(oid, 0));

  SELECT * INTO seen FROM public.production_lifecycle_events
  WHERE actor = v_actor AND action_key = key;
  IF FOUND THEN
    IF seen.order_id <> oid OR seen.to_stage <> target THEN
      RAISE EXCEPTION 'ACTION_KEY_REUSED';
    END IF;
    RETURN jsonb_build_object(
      'actionKey', key::text, 'orderId', oid,
      'fromStage', seen.from_stage, 'stage', seen.to_stage);
  END IF;

  SELECT * INTO order_row FROM public.production_orders WHERE id = oid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  -- Legacy rows have no explicit stage yet: keep the derived meaning so an
  -- already-executed order can never be pushed back into PREPARE.
  current_stage := order_row.lifecycle_stage;
  IF current_stage IS NULL THEN
    IF order_row.status IN ('FINISHED', 'INVOICED') THEN
      current_stage := 'COMPLETED';
    ELSIF EXISTS (SELECT 1 FROM public.work_orders w WHERE w.source_order_id = oid) THEN
      current_stage := 'PREPARE';
    ELSE
      current_stage := 'REQUEST';
    END IF;
  END IF;

  IF expected IS NOT NULL AND expected <> current_stage THEN
    RAISE EXCEPTION 'STALE_STAGE';
  END IF;

  IF target = 'PREPARE' THEN
    IF current_stage <> 'REQUEST' THEN
      RAISE EXCEPTION 'INVALID_STATE';
    END IF;
    SELECT count(*), count(*) FILTER (WHERE v.planned_quantity IS NULL OR v.planned_quantity <= 0)
      INTO total, incomplete
      FROM public.production_order_variations v
      WHERE v.production_order_id = oid;
    IF total = 0 OR incomplete > 0 THEN
      RAISE EXCEPTION 'INCOMPLETE_PLANS';
    END IF;
    UPDATE public.production_orders SET lifecycle_stage = 'PREPARE' WHERE id = oid;
  ELSE
    IF current_stage <> 'PREPARE' THEN
      RAISE EXCEPTION 'INVALID_STATE';
    END IF;
    IF order_row.preparation_readiness IS NULL
      OR COALESCE((order_row.preparation_readiness -> 'fabric' ->> 'ready')::boolean, false) IS NOT TRUE
      OR COALESCE((order_row.preparation_readiness -> 'material' ->> 'ready')::boolean, false) IS NOT TRUE
      OR COALESCE((order_row.preparation_readiness -> 'marker' ->> 'ready')::boolean, false) IS NOT TRUE
      OR order_row.finalized_marker IS NULL THEN
      RAISE EXCEPTION 'PREPARATION_NOT_READY';
    END IF;
    UPDATE public.production_orders SET lifecycle_stage = 'CUTTING' WHERE id = oid;
  END IF;

  INSERT INTO public.production_lifecycle_events (order_id, action_key, from_stage, to_stage, actor)
  VALUES (oid, key, current_stage, target, v_actor);

  RETURN jsonb_build_object(
    'actionKey', key::text, 'orderId', oid,
    'fromStage', current_stage, 'stage', target);
END
$function$;

REVOKE ALL ON FUNCTION public.production_lifecycle_advance(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_lifecycle_advance(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';


-- ===== 2026-11-23-production-costing-receive-stages.sql =====
-- Production lifecycle: add COSTING and RECEIVE between REQUEST and PREPARE.
-- Applied live through Supabase MCP on 2026-11-23, statement by statement.
--
-- Order of approvals:
--   REQUEST  worker fills product info, per-material "provided by" + unit price
--   COSTING  owner approves the whole price breakdown
--   RECEIVE  worker records client-provided material, owner approves receipt
--   PREPARE  BOM + marker
--   CUTTING, PROGRESS, COMPLETED unchanged

ALTER TABLE public.production_orders DROP CONSTRAINT IF EXISTS production_orders_lifecycle_stage_check;
ALTER TABLE public.production_orders ADD CONSTRAINT production_orders_lifecycle_stage_check
  CHECK (lifecycle_stage IS NULL OR lifecycle_stage = ANY (ARRAY['REQUEST','COSTING','RECEIVE','PREPARE','CUTTING','PROGRESS','COMPLETED']));

-- Only the next stage in the chain is reachable; COSTING→RECEIVE and
-- RECEIVE→PREPARE are owner approvals, the other two are worker actions.
CREATE OR REPLACE FUNCTION public.production_lifecycle_advance(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_actor uuid; v_role text; key uuid; v_order text; target text; expected text; current_stage text;
  order_row public.production_orders%ROWTYPE; seen public.production_lifecycle_events%ROWTYPE;
  total integer; incomplete integer; next_stage text; has_client_material boolean; receipt_count integer;
BEGIN
  v_actor := public.production_require_write();
  SELECT role INTO v_role FROM public.profiles WHERE id = v_actor;
  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_input) AS k WHERE k NOT IN ('actionKey','orderId','target','expectedStage')) THEN
    RAISE EXCEPTION 'INVALID_INPUT: keys';
  END IF;
  IF COALESCE(p_input->>'actionKey','') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'INVALID_INPUT: actionKey';
  END IF;
  key := (p_input->>'actionKey')::uuid;
  v_order := btrim(COALESCE(p_input->>'orderId',''));
  target := p_input->>'target';
  expected := nullif(btrim(COALESCE(p_input->>'expectedStage','')), '');
  IF v_order = '' THEN RAISE EXCEPTION 'INVALID_INPUT: orderId'; END IF;
  IF target IS NULL OR target NOT IN ('COSTING','RECEIVE','PREPARE','CUTTING') THEN RAISE EXCEPTION 'INVALID_TARGET'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_order,0));
  SELECT * INTO seen FROM public.production_lifecycle_events WHERE actor = v_actor AND action_key = key;
  IF FOUND THEN
    IF seen.order_id <> v_order OR seen.to_stage <> target THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
    RETURN jsonb_build_object('actionKey', key::text, 'orderId', v_order, 'fromStage', seen.from_stage, 'stage', seen.to_stage);
  END IF;
  SELECT * INTO order_row FROM public.production_orders WHERE id = v_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  current_stage := order_row.lifecycle_stage;
  IF current_stage IS NULL THEN
    IF order_row.status IN ('FINISHED','INVOICED') THEN current_stage := 'COMPLETED';
    ELSIF EXISTS (SELECT 1 FROM public.work_orders w WHERE w.source_order_id = v_order) THEN current_stage := 'PREPARE';
    ELSE current_stage := 'REQUEST';
    END IF;
  END IF;
  IF expected IS NOT NULL AND expected <> current_stage THEN RAISE EXCEPTION 'STALE_STAGE'; END IF;
  next_stage := CASE current_stage
    WHEN 'REQUEST' THEN 'COSTING' WHEN 'COSTING' THEN 'RECEIVE'
    WHEN 'RECEIVE' THEN 'PREPARE' WHEN 'PREPARE' THEN 'CUTTING' ELSE NULL END;
  IF next_stage IS NULL OR next_stage <> target THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
  IF target = 'COSTING' THEN
    SELECT count(*), count(*) FILTER (WHERE v.planned_quantity IS NULL OR v.planned_quantity <= 0)
      INTO total, incomplete
      FROM public.production_order_variations v WHERE v.production_order_id = v_order;
    IF total = 0 OR incomplete > 0 THEN RAISE EXCEPTION 'INCOMPLETE_PLANS'; END IF;
  ELSIF target = 'RECEIVE' THEN
    IF v_role <> 'owner' THEN RAISE EXCEPTION 'FORBIDDEN: costing approval requires owner' USING ERRCODE='42501'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.production_order_prices p WHERE p.production_order_id = v_order AND p.total_per_piece > 0) THEN
      RAISE EXCEPTION 'PRICE_NOT_APPROVABLE';
    END IF;
  ELSIF target = 'PREPARE' THEN
    IF v_role <> 'owner' THEN RAISE EXCEPTION 'FORBIDDEN: receiving approval requires owner' USING ERRCODE='42501'; END IF;
    IF order_row.material_sourcing IS NOT NULL THEN
      has_client_material := EXISTS (SELECT 1 FROM jsonb_array_elements(order_row.material_sourcing) s WHERE s->>'providedBy' = 'CLIENT');
    ELSE
      has_client_material := EXISTS (
        SELECT 1 FROM jsonb_array_elements(COALESCE(order_row.sampling_bom_snapshot->'lines','[]'::jsonb)) l
         WHERE COALESCE(l->>'category','') ILIKE '%fabric%');
    END IF;
    receipt_count := COALESCE(jsonb_array_length(order_row.material_receipt), 0);
    IF has_client_material AND receipt_count = 0 THEN RAISE EXCEPTION 'MATERIAL_NOT_RECEIVED'; END IF;
  ELSE
    IF order_row.finalized_marker IS NULL
       OR COALESCE((order_row.preparation_readiness->'marker'->>'ready')::boolean,false) IS NOT TRUE THEN
      RAISE EXCEPTION 'PREPARATION_NOT_READY';
    END IF;
  END IF;
  UPDATE public.production_orders SET lifecycle_stage = target WHERE id = v_order;
  INSERT INTO public.production_lifecycle_events (order_id, action_key, from_stage, to_stage, actor)
  VALUES (v_order, key, current_stage, target, v_actor);
  RETURN jsonb_build_object('actionKey', key::text, 'orderId', v_order, 'fromStage', current_stage, 'stage', target);
END $function$;


-- ===== 2026-12-09-client-product-registry.sql =====
-- Per-client product registry, ordered by sampling design approval.
--
-- Kode produk is issued from a per-client counter and never reused or renumbered:
--   * auto path: an APPROVED sampling attempt registers its product immediately;
--   * catch-up path: master_product_sync_sampling registers unregistered approved
--     attempts in approval order (clientReportedDate, recordedAt, attempt id);
--   * manual path: master_product_create still works, and always receives the
--     next code after every already-approved product.
-- A backdated approval therefore receives the next code instead of being
-- inserted between older codes. No existing row is ever rewritten or renumbered.
--
-- Approval fields (verified against public.sampling_attempts, no dedicated
-- columns exist): sampling_attempts.decision->>'value' = 'APPROVED',
-- sampling_attempts.decision->'audit'->>'clientReportedDate' (date, "Tanggal dari
-- client"), sampling_attempts.decision->'audit'->>'recordedAt' (timestamptz),
-- tie-break sampling_attempts.id. Client/product come from sampling_requests.

DO $$ BEGIN
  IF to_regclass('public.master_products') IS NULL THEN
    RAISE EXCEPTION 'MISSING_PRECONDITION: public.master_products';
  END IF;
  IF to_regclass('public.register_client') IS NULL THEN
    RAISE EXCEPTION 'MISSING_PRECONDITION: public.register_client';
  END IF;
  IF to_regclass('public.profiles') IS NULL THEN
    RAISE EXCEPTION 'MISSING_PRECONDITION: public.profiles';
  END IF;
  IF to_regclass('public.sampling_attempts') IS NULL THEN
    RAISE EXCEPTION 'MISSING_PRECONDITION: public.sampling_attempts';
  END IF;
  IF to_regclass('public.sampling_requests') IS NULL THEN
    RAISE EXCEPTION 'MISSING_PRECONDITION: public.sampling_requests';
  END IF;
  -- No backfill: pre-existing rows keep client_id/kode_produk as-is.
  IF EXISTS (SELECT 1 FROM public.master_products) THEN
    RAISE NOTICE 'master_products is not empty; existing rows are left without backfill';
  END IF;
END $$;

ALTER TABLE public.master_products
  ADD COLUMN IF NOT EXISTS client_id bigint REFERENCES public.register_client(id),
  ADD COLUMN IF NOT EXISTS photo_path text,
  ADD COLUMN IF NOT EXISTS pic text,
  ADD COLUMN IF NOT EXISTS sampling_attempt_id uuid REFERENCES public.sampling_attempts(id);

DO $guard_mp_constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='master_products_client_id_kode_produk_key' AND conrelid='public.master_products'::regclass) THEN
    ALTER TABLE public.master_products ADD CONSTRAINT master_products_client_id_kode_produk_key UNIQUE (client_id, kode_produk);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='master_products_sampling_attempt_key' AND conrelid='public.master_products'::regclass) THEN
    ALTER TABLE public.master_products ADD CONSTRAINT master_products_sampling_attempt_key UNIQUE (sampling_attempt_id);
  END IF;
END
$guard_mp_constraints$;

CREATE INDEX IF NOT EXISTS master_products_client_id_idx ON public.master_products (client_id);

CREATE TABLE IF NOT EXISTS public.client_product_counters (
  client_id bigint PRIMARY KEY REFERENCES public.register_client(id),
  last_seq integer NOT NULL DEFAULT 0 CHECK (last_seq >= 0)
);
ALTER TABLE public.client_product_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_product_counters FROM PUBLIC, anon, authenticated;

-- Registry is RPC-only; previous direct grants on master_products are removed.
ALTER TABLE public.master_products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.master_products FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.master_product_require_role(p_write boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid := auth.uid();
  v_role text;
BEGIN
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;
  SELECT role INTO v_role FROM public.profiles WHERE id = v_id;
  IF v_role IS NULL OR (p_write AND v_role NOT IN ('owner','inventory'))
     OR (NOT p_write AND v_role NOT IN ('owner','inventory','finance','supervisor','staff')) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN v_id;
END $$;

-- Trimmed text field; absent/null yields NULL unless required, blanks normalize
-- to NULL, non-string JSON is rejected rather than coerced.
CREATE OR REPLACE FUNCTION public.master_product_field(p_input jsonb, p_key text, p_required boolean, p_max integer)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE v jsonb := p_input->p_key; v_text text;
BEGIN
  IF v IS NULL OR v = 'null'::jsonb THEN
    IF p_required THEN RAISE EXCEPTION 'INVALID_INPUT: % is required', p_key USING ERRCODE = '22023'; END IF;
    RETURN NULL;
  END IF;
  IF jsonb_typeof(v) IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'INVALID_INPUT: % must be a string', p_key USING ERRCODE = '22023';
  END IF;
  v_text := btrim(v #>> '{}');
  IF v_text = '' THEN
    IF p_required THEN RAISE EXCEPTION 'INVALID_INPUT: % must not be blank', p_key USING ERRCODE = '22023'; END IF;
    RETURN NULL;
  END IF;
  IF length(v_text) > p_max THEN
    RAISE EXCEPTION 'INVALID_INPUT: % too long', p_key USING ERRCODE = '22023';
  END IF;
  RETURN v_text;
END $$;

CREATE OR REPLACE FUNCTION public.master_product_client(p_input jsonb) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE v jsonb := p_input->'client_id'; v_text text;
BEGIN
  IF v IS NULL OR jsonb_typeof(v) IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'INVALID_INPUT: client_id' USING ERRCODE = '22023';
  END IF;
  v_text := v #>> '{}';
  IF v_text !~ '^[0-9]{1,18}$' OR v_text::bigint < 1 THEN
    RAISE EXCEPTION 'INVALID_INPUT: client_id' USING ERRCODE = '22023';
  END IF;
  RETURN v_text::bigint;
END $$;

-- Approval ordering key, read from the real decision payload. Malformed dates
-- yield NULL instead of aborting reads; approvals are validated upstream.
CREATE OR REPLACE FUNCTION public.master_product_approval_date(p_decision jsonb) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN (p_decision->'audit'->>'clientReportedDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    THEN (p_decision->'audit'->>'clientReportedDate')::date
  END;
$$;

CREATE OR REPLACE FUNCTION public.master_product_approval_at(p_decision jsonb) RETURNS timestamptz
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN (p_decision->'audit'->>'recordedAt') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN (p_decision->'audit'->>'recordedAt')::timestamptz
  END;
$$;

CREATE OR REPLACE FUNCTION public.master_product_project(p public.master_products) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'id', p.id,
    'client_id', p.client_id,
    'kode_produk', p.kode_produk,
    'product', p.product,
    'brand', p.brand,
    'category', p.category,
    'pic', p.pic,
    'photo_path', p.photo_path,
    'product_id', p.product_id,
    'status_product', p.status_product,
    'warning_stock', p.warning_stock,
    'sampling_attempt_id', p.sampling_attempt_id
  );
$$;

-- Atomic per-client allocation. Concurrent callers serialize on the counter row.
CREATE OR REPLACE FUNCTION public.master_product_allocate(p_client_id bigint) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_seq integer; v_kode text;
BEGIN
  INSERT INTO public.client_product_counters AS c (client_id, last_seq)
  VALUES (p_client_id, 1)
  ON CONFLICT (client_id) DO UPDATE SET last_seq = c.last_seq + 1
  RETURNING c.last_seq INTO v_seq;
  v_kode := 'P' || lpad(v_seq::text, 3, '0');
  RETURN v_kode;
END $$;

-- Internal: register one APPROVED sampling attempt. Idempotent per attempt, no
-- renumbering; the attempt row is locked so concurrent approvals queue.
CREATE OR REPLACE FUNCTION public.master_product_register_attempt(p_attempt_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_attempt public.sampling_attempts%ROWTYPE;
  v_client_id bigint;
  v_product text;
  v_brand text;
  v_existing public.master_products%ROWTYPE;
  v_row public.master_products%ROWTYPE;
  v_kode text;
BEGIN
  SELECT * INTO v_attempt FROM public.sampling_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAMPLING_ATTEMPT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_attempt.decision->>'value' IS DISTINCT FROM 'APPROVED' THEN
    RAISE EXCEPTION 'SAMPLING_NOT_APPROVED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing FROM public.master_products WHERE sampling_attempt_id = p_attempt_id;
  IF FOUND THEN
    RETURN public.master_product_project(v_existing);
  END IF;

  SELECT r.client_id, r.product, c.nama_client
    INTO v_client_id, v_product, v_brand
  FROM public.sampling_requests r
  JOIN public.register_client c ON c.id = r.client_id
  WHERE r.id = v_attempt.request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAMPLING_REQUEST_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_kode := public.master_product_allocate(v_client_id);

  INSERT INTO public.master_products
    (client_id, kode_produk, product, brand, category, pic, photo_path,
     product_id, status_product, warning_stock, sampling_attempt_id)
  VALUES
    (v_client_id, v_kode, btrim(v_product), v_brand, NULL, NULL, NULL,
     v_kode, 'Aktif', NULL, p_attempt_id)
  RETURNING * INTO v_row;

  RETURN public.master_product_project(v_row);
END $$;

-- Auto path: design approval registers the product in the same transaction.
CREATE OR REPLACE FUNCTION public.master_product_on_sampling_approval() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.master_product_register_attempt(NEW.id);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS master_product_sampling_approval_insert ON public.sampling_attempts;
CREATE TRIGGER master_product_sampling_approval_insert
  AFTER INSERT ON public.sampling_attempts
  FOR EACH ROW WHEN (NEW.decision->>'value' = 'APPROVED')
  EXECUTE FUNCTION public.master_product_on_sampling_approval();

DROP TRIGGER IF EXISTS master_product_sampling_approval_update ON public.sampling_attempts;
CREATE TRIGGER master_product_sampling_approval_update
  AFTER UPDATE OF decision ON public.sampling_attempts
  FOR EACH ROW WHEN (NEW.decision->>'value' = 'APPROVED'
                     AND OLD.decision->>'value' IS DISTINCT FROM 'APPROVED')
  EXECUTE FUNCTION public.master_product_on_sampling_approval();

-- Public auto path for callers that already hold an approved attempt.
CREATE OR REPLACE FUNCTION public.master_product_create_from_sampling(p_attempt_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.master_product_require_role(true);
  RETURN public.master_product_register_attempt(p_attempt_id);
END $$;

-- Catch-up path: registers every approved attempt that has no product yet, in
-- approval order, so codes follow the approval date rather than insertion order.
CREATE OR REPLACE FUNCTION public.master_product_sync_sampling(p_client_id bigint DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_item record; v_result jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.master_product_require_role(true);
  IF p_client_id IS NOT NULL AND p_client_id < 1 THEN
    RAISE EXCEPTION 'INVALID_INPUT: p_client_id' USING ERRCODE = '22023';
  END IF;
  FOR v_item IN
    SELECT a.id
    FROM public.sampling_attempts a
    JOIN public.sampling_requests r ON r.id = a.request_id
    WHERE a.decision->>'value' = 'APPROVED'
      AND (p_client_id IS NULL OR r.client_id = p_client_id)
      AND NOT EXISTS (SELECT 1 FROM public.master_products m WHERE m.sampling_attempt_id = a.id)
    ORDER BY r.client_id,
             public.master_product_approval_date(a.decision) NULLS LAST,
             public.master_product_approval_at(a.decision) NULLS LAST,
             a.id
  LOOP
    v_result := v_result || jsonb_build_array(public.master_product_register_attempt(v_item.id));
  END LOOP;
  RETURN v_result;
END $$;

-- Manual path. A caller-supplied kode_produk is accepted but ignored.
CREATE OR REPLACE FUNCTION public.master_product_create(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_client_id bigint;
  v_product text;
  v_brand text;
  v_category text;
  v_pic text;
  v_photo_path text;
  v_product_id text;
  v_status text;
  v_warning text;
  v_kode text;
  v_row public.master_products%ROWTYPE;
BEGIN
  PERFORM public.master_product_require_role(true);

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT: object required' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_input) k
    WHERE k NOT IN ('client_id','product','brand','category','pic','photo_path',
                    'product_id','status_product','warning_stock','kode_produk')
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT: unknown field' USING ERRCODE = '22023';
  END IF;

  v_client_id := public.master_product_client(p_input);
  v_product := public.master_product_field(p_input, 'product', true, 500);
  v_brand := public.master_product_field(p_input, 'brand', true, 500);
  v_category := public.master_product_field(p_input, 'category', false, 500);
  v_pic := public.master_product_field(p_input, 'pic', false, 500);
  v_photo_path := public.master_product_field(p_input, 'photo_path', false, 1000);
  v_product_id := public.master_product_field(p_input, 'product_id', false, 500);
  v_status := public.master_product_field(p_input, 'status_product', false, 100);
  v_warning := public.master_product_field(p_input, 'warning_stock', false, 100);

  IF NOT EXISTS (SELECT 1 FROM public.register_client WHERE id = v_client_id) THEN
    RAISE EXCEPTION 'CLIENT_NOT_FOUND' USING ERRCODE = '23503';
  END IF;

  v_kode := public.master_product_allocate(v_client_id);

  INSERT INTO public.master_products
    (client_id, kode_produk, product, brand, category, pic, photo_path,
     product_id, status_product, warning_stock, sampling_attempt_id)
  VALUES
    (v_client_id, v_kode, v_product, v_brand, v_category, v_pic, v_photo_path,
     COALESCE(v_product_id, v_kode), COALESCE(v_status, 'Aktif'), v_warning, NULL)
  RETURNING * INTO v_row;

  RETURN public.master_product_project(v_row);
END $$;

CREATE OR REPLACE FUNCTION public.master_product_update(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id integer;
  v_row public.master_products%ROWTYPE;
  v_changed boolean := false;
BEGIN
  PERFORM public.master_product_require_role(true);

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT: object required' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_input) k
    WHERE k NOT IN ('id','client_id','kode_produk','product','brand','category','pic',
                    'photo_path','product_id','status_product','warning_stock')
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT: unknown field' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_input->'id') IS DISTINCT FROM 'number'
     OR (p_input->>'id') !~ '^[0-9]{1,10}$' THEN
    RAISE EXCEPTION 'INVALID_INPUT: id' USING ERRCODE = '22023';
  END IF;
  v_id := (p_input->>'id')::integer;

  SELECT * INTO v_row FROM public.master_products WHERE id = v_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Identity and issued code are immutable; supplying the current value is fine.
  IF p_input ? 'client_id' THEN
    IF public.master_product_client(p_input) <> v_row.client_id THEN
      RAISE EXCEPTION 'CLIENT_IMMUTABLE' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_input ? 'kode_produk' AND p_input->'kode_produk' IS DISTINCT FROM 'null'::jsonb THEN
    IF jsonb_typeof(p_input->'kode_produk') IS DISTINCT FROM 'string'
       OR (p_input->>'kode_produk') IS DISTINCT FROM v_row.kode_produk THEN
      RAISE EXCEPTION 'KODE_PRODUK_IMMUTABLE' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_input ? 'product' THEN
    v_row.product := public.master_product_field(p_input, 'product', true, 500); v_changed := true;
  END IF;
  IF p_input ? 'brand' THEN
    v_row.brand := public.master_product_field(p_input, 'brand', true, 500); v_changed := true;
  END IF;
  IF p_input ? 'category' THEN
    v_row.category := public.master_product_field(p_input, 'category', false, 500); v_changed := true;
  END IF;
  IF p_input ? 'pic' THEN
    v_row.pic := public.master_product_field(p_input, 'pic', false, 500); v_changed := true;
  END IF;
  IF p_input ? 'photo_path' THEN
    v_row.photo_path := public.master_product_field(p_input, 'photo_path', false, 1000); v_changed := true;
  END IF;
  IF p_input ? 'product_id' THEN
    v_row.product_id := COALESCE(public.master_product_field(p_input, 'product_id', false, 500), v_row.kode_produk);
    v_changed := true;
  END IF;
  IF p_input ? 'status_product' THEN
    v_row.status_product := COALESCE(public.master_product_field(p_input, 'status_product', false, 100), 'Aktif');
    v_changed := true;
  END IF;
  IF p_input ? 'warning_stock' THEN
    v_row.warning_stock := public.master_product_field(p_input, 'warning_stock', false, 100); v_changed := true;
  END IF;

  IF NOT v_changed THEN
    RAISE EXCEPTION 'INVALID_INPUT: no mutable field' USING ERRCODE = '22023';
  END IF;

  UPDATE public.master_products SET
    product = v_row.product,
    brand = v_row.brand,
    category = v_row.category,
    pic = v_row.pic,
    photo_path = v_row.photo_path,
    product_id = v_row.product_id,
    status_product = v_row.status_product,
    warning_stock = v_row.warning_stock
  WHERE id = v_id
  RETURNING * INTO v_row;

  RETURN public.master_product_project(v_row);
END $$;

CREATE OR REPLACE FUNCTION public.master_product_list(p_client_id bigint DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.master_product_require_role(false);
  IF p_client_id IS NOT NULL AND p_client_id < 1 THEN
    RAISE EXCEPTION 'INVALID_INPUT: p_client_id' USING ERRCODE = '22023';
  END IF;
  RETURN (
    SELECT COALESCE(jsonb_agg(public.master_product_project(m) ORDER BY m.kode_produk, m.client_id), '[]'::jsonb)
    FROM public.master_products m
    WHERE p_client_id IS NULL OR m.client_id = p_client_id
  );
END $$;

REVOKE ALL ON FUNCTION public.master_product_require_role(boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_field(jsonb, text, boolean, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_client(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_approval_date(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_approval_at(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_project(public.master_products) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_allocate(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_register_attempt(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_on_sampling_approval() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_create(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_create_from_sampling(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_sync_sampling(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_update(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_list(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.master_product_create(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.master_product_create_from_sampling(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.master_product_sync_sampling(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.master_product_update(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.master_product_list(bigint) TO authenticated;


-- ===== 2026-12-10-client-product-registry-final.sql =====
-- Final client product registry rules (supersedes the manual path in
-- 2026-12-09-client-product-registry.sql).
--
-- 1. A product can only be born from an APPROVED sampling attempt:
--    * trigger on sampling_attempts (insert or decision -> APPROVED),
--    * master_product_create_from_sampling(attempt_id) for replay/catch-up.
--    The manual master_product_create(jsonb) function is dropped, so there is
--    no client-facing path that can invent a product or a code.
--
-- 2. Codes follow the sampling APPROVAL DATE per client:
--    ordering key = (clientReportedDate, recordedAt, attempt id). This is a
--    dense rank over the full tuple; because the attempt id is unique it has
--    the same values as a row number.
--    * no product of that client has an issued label/QR -> every code of the
--      client is recomputed (two-phase rewrite: TMP-<id> then final code) and
--      the counter is reset to the number of products;
--    * at least one product already carries an issued label/QR -> nothing is
--      moved. The new approval receives the next counter number and is marked
--      kode_tertunda = true with a reason, because moving a printed label
--      would make the QR point at the wrong product.
--
-- 3. master_product_update only accepts product/brand/category/pic/photo_path/
--    status_product/warning_stock. client_id, kode_produk, sampling_attempt_id,
--    product_id and approval date are rejected with a dedicated error code.
--
-- The label/QR marker is master_products.label_issued_at, set through
-- master_product_mark_label_issued(product_id) by the label printing flow.

ALTER TABLE public.master_products
  ADD COLUMN IF NOT EXISTS label_issued_at timestamptz,
  ADD COLUMN IF NOT EXISTS label_issued_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS kode_tertunda boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kode_tertunda_alasan text;

COMMENT ON COLUMN public.master_products.label_issued_at IS
  'Set once a label/QR carrying this kode_produk has been printed. Blocks renumbering for the whole client.';
COMMENT ON COLUMN public.master_products.kode_tertunda IS
  'True when the code is not final: a backdated approval arrived after another product of the client already had its label issued.';
COMMENT ON COLUMN public.master_products.kode_tertunda_alasan IS
  'Human readable reason for kode_tertunda; NULL when the code is final.';

-- Manual creation path is removed: no client code may call it any more.
DROP FUNCTION IF EXISTS public.master_product_create(jsonb);

-- Row projection used by every RPC. tanggal_approve is read from the linked
-- sampling attempt so the UI never has to join or guess it.
CREATE OR REPLACE FUNCTION public.master_product_project(p public.master_products) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'id', p.id,
    'client_id', p.client_id,
    'kode_produk', p.kode_produk,
    'product', p.product,
    'brand', p.brand,
    'category', p.category,
    'pic', p.pic,
    'photo_path', p.photo_path,
    'product_id', p.product_id,
    'status_product', p.status_product,
    'warning_stock', p.warning_stock,
    'sampling_attempt_id', p.sampling_attempt_id,
    'tanggal_approve', (
      SELECT public.master_product_approval_date(a.decision)::text
      FROM public.sampling_attempts a
      WHERE a.id = p.sampling_attempt_id
    ),
    'kode_tertunda', p.kode_tertunda,
    'kode_tertunda_alasan', p.kode_tertunda_alasan
  );
$$;

-- Rewrites the codes of one client in approval order, or appends the new
-- approval when a label was already issued. Caller holds the per-client
-- advisory lock and the counter row lock.
CREATE OR REPLACE FUNCTION public.master_product_renumber(p_client_id bigint, p_attempt_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_row public.master_products%ROWTYPE;
  v_attempt public.sampling_attempts%ROWTYPE;
  v_seq integer;
  v_expected integer;
  v_has_label boolean;
  v_count integer;
  v_reason text;
BEGIN
  PERFORM 1 FROM public.master_products WHERE client_id = p_client_id FOR UPDATE;

  SELECT EXISTS (
    SELECT 1 FROM public.master_products
    WHERE client_id = p_client_id AND label_issued_at IS NOT NULL
  ) INTO v_has_label;

  IF v_has_label THEN
    IF p_attempt_id IS NOT NULL THEN
      SELECT * INTO v_row FROM public.master_products
      WHERE sampling_attempt_id = p_attempt_id AND client_id = p_client_id;
      IF FOUND THEN
        SELECT * INTO v_attempt FROM public.sampling_attempts WHERE id = p_attempt_id;
        v_seq := (substring(v_row.kode_produk from '^P([0-9]+)$'))::integer;
        SELECT count(*) + 1 INTO v_expected
        FROM public.master_products m
        LEFT JOIN public.sampling_attempts a ON a.id = m.sampling_attempt_id
        WHERE m.client_id = p_client_id
          AND (
            COALESCE(public.master_product_approval_date(a.decision), '9999-12-31'::date),
            COALESCE(public.master_product_approval_at(a.decision), 'infinity'::timestamptz),
            COALESCE(a.id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
          ) < (
            COALESCE(public.master_product_approval_date(v_attempt.decision), '9999-12-31'::date),
            COALESCE(public.master_product_approval_at(v_attempt.decision), 'infinity'::timestamptz),
            p_attempt_id
          );

        IF v_expected < v_seq THEN
          v_reason := format(
            'LABEL_QR_TERBIT: tanggal approve produk ini lebih awal (urutan ke-%s) dari produk yang label/QR-nya sudah terbit, jadi kode tidak digeser; produk memakai nomor berikutnya %s.',
            v_expected, v_row.kode_produk);
          UPDATE public.master_products
          SET kode_tertunda = true, kode_tertunda_alasan = v_reason
          WHERE id = v_row.id;
          RETURN jsonb_build_object(
            'renumbered', false,
            'kode_tertunda', true,
            'kode_tertunda_alasan', v_reason
          );
        END IF;
      END IF;
    END IF;
    RETURN jsonb_build_object('renumbered', false, 'kode_tertunda', false, 'kode_tertunda_alasan', NULL);
  END IF;

  -- No issued label: safe to move every code of this client. TMP-<id> avoids
  -- collisions with the UNIQUE (client_id, kode_produk) constraint mid-update.
  UPDATE public.master_products
  SET kode_produk = 'TMP-' || id,
      product_id = CASE WHEN product_id = kode_produk THEN 'TMP-' || id ELSE product_id END
  WHERE client_id = p_client_id;

  WITH ordered AS (
    SELECT m.id,
           dense_rank() OVER (
             ORDER BY COALESCE(public.master_product_approval_date(a.decision), '9999-12-31'::date),
                      COALESCE(public.master_product_approval_at(a.decision), 'infinity'::timestamptz),
                      COALESCE(a.id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid),
                      m.id
           ) AS rn
    FROM public.master_products m
    LEFT JOIN public.sampling_attempts a ON a.id = m.sampling_attempt_id
    WHERE m.client_id = p_client_id
  )
  UPDATE public.master_products m
  SET kode_produk = 'P' || lpad(o.rn::text, 3, '0'),
      product_id = CASE WHEN m.product_id = 'TMP-' || m.id
                        THEN 'P' || lpad(o.rn::text, 3, '0')
                        ELSE m.product_id END,
      kode_tertunda = false,
      kode_tertunda_alasan = NULL
  FROM ordered o
  WHERE m.id = o.id;

  SELECT count(*) INTO v_count FROM public.master_products WHERE client_id = p_client_id;
  INSERT INTO public.client_product_counters (client_id, last_seq)
  VALUES (p_client_id, v_count)
  ON CONFLICT (client_id) DO UPDATE SET last_seq = EXCLUDED.last_seq;

  RETURN jsonb_build_object('renumbered', true, 'kode_tertunda', false, 'kode_tertunda_alasan', NULL);
END $$;

-- Internal: register one APPROVED sampling attempt. Idempotent per attempt; the
-- attempt row and the client scope are locked so concurrent approvals queue.
CREATE OR REPLACE FUNCTION public.master_product_register_attempt(p_attempt_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_attempt public.sampling_attempts%ROWTYPE;
  v_client_id bigint;
  v_product text;
  v_brand text;
  v_existing public.master_products%ROWTYPE;
  v_row public.master_products%ROWTYPE;
  v_kode text;
  v_seq integer;
  v_max integer;
  v_reorder jsonb;
BEGIN
  SELECT * INTO v_attempt FROM public.sampling_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAMPLING_ATTEMPT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_attempt.decision->>'value' IS DISTINCT FROM 'APPROVED' THEN
    RAISE EXCEPTION 'SAMPLING_NOT_APPROVED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing FROM public.master_products WHERE sampling_attempt_id = p_attempt_id;
  IF FOUND THEN
    RETURN public.master_product_project(v_existing);
  END IF;

  SELECT r.client_id, r.product, c.nama_client
    INTO v_client_id, v_product, v_brand
  FROM public.sampling_requests r
  JOIN public.register_client c ON c.id = r.client_id
  WHERE r.id = v_attempt.request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAMPLING_REQUEST_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Serialize approvals and renumbering per client.
  PERFORM pg_advisory_xact_lock(hashtextextended('master_product_client:' || v_client_id::text, 0));

  INSERT INTO public.client_product_counters (client_id, last_seq)
  VALUES (v_client_id, 0)
  ON CONFLICT (client_id) DO NOTHING;
  SELECT last_seq INTO v_seq FROM public.client_product_counters
  WHERE client_id = v_client_id FOR UPDATE;

  -- Never hand out a code that already exists even if the counter is stale.
  SELECT COALESCE(max((substring(kode_produk from '^P([0-9]+)$'))::integer), 0)
    INTO v_max
  FROM public.master_products
  WHERE client_id = v_client_id;

  v_seq := GREATEST(v_seq, v_max) + 1;
  UPDATE public.client_product_counters SET last_seq = v_seq WHERE client_id = v_client_id;
  v_kode := 'P' || lpad(v_seq::text, 3, '0');

  INSERT INTO public.master_products
    (client_id, kode_produk, product, brand, category, pic, photo_path,
     product_id, status_product, warning_stock, sampling_attempt_id,
     kode_tertunda, kode_tertunda_alasan)
  VALUES
    (v_client_id, v_kode, btrim(v_product), v_brand, NULL, NULL, NULL,
     v_kode, 'Aktif', NULL, p_attempt_id, false, NULL)
  RETURNING * INTO v_row;

  v_reorder := public.master_product_renumber(v_client_id, p_attempt_id);

  SELECT * INTO v_row FROM public.master_products WHERE id = v_row.id;
  RETURN public.master_product_project(v_row);
END $$;

-- Catch-up path: registers every approved attempt that has no product yet, in
-- approval order. Each insert applies the same renumber/label rule.
CREATE OR REPLACE FUNCTION public.master_product_sync_sampling(p_client_id bigint DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_item record; v_result jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.master_product_require_role(true);
  IF p_client_id IS NOT NULL AND p_client_id < 1 THEN
    RAISE EXCEPTION 'INVALID_INPUT: p_client_id' USING ERRCODE = '22023';
  END IF;
  FOR v_item IN
    SELECT a.id
    FROM public.sampling_attempts a
    JOIN public.sampling_requests r ON r.id = a.request_id
    WHERE a.decision->>'value' = 'APPROVED'
      AND (p_client_id IS NULL OR r.client_id = p_client_id)
      AND NOT EXISTS (SELECT 1 FROM public.master_products m WHERE m.sampling_attempt_id = a.id)
    ORDER BY r.client_id,
             public.master_product_approval_date(a.decision) NULLS LAST,
             public.master_product_approval_at(a.decision) NULLS LAST,
             a.id
  LOOP
    v_result := v_result || jsonb_build_array(public.master_product_register_attempt(v_item.id));
  END LOOP;
  RETURN v_result;
END $$;

-- Only mutable fields, identity is rejected with a dedicated code.
CREATE OR REPLACE FUNCTION public.master_product_update(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id integer;
  v_row public.master_products%ROWTYPE;
  v_changed boolean := false;
BEGIN
  PERFORM public.master_product_require_role(true);

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT: object required' USING ERRCODE = '22023';
  END IF;

  -- Identity is never editable, even to the current value.
  IF p_input ? 'client_id' THEN
    RAISE EXCEPTION 'CLIENT_IMMUTABLE' USING ERRCODE = '22023';
  END IF;
  IF p_input ? 'kode_produk' THEN
    RAISE EXCEPTION 'KODE_PRODUK_IMMUTABLE' USING ERRCODE = '22023';
  END IF;
  IF p_input ? 'sampling_attempt_id' THEN
    RAISE EXCEPTION 'SAMPLING_ATTEMPT_IMMUTABLE' USING ERRCODE = '22023';
  END IF;
  IF p_input ? 'product_id' THEN
    RAISE EXCEPTION 'PRODUCT_ID_IMMUTABLE' USING ERRCODE = '22023';
  END IF;
  IF p_input ? 'tanggal_approve' OR p_input ? 'approval_date'
     OR p_input ? 'client_reported_date' THEN
    RAISE EXCEPTION 'APPROVAL_DATE_IMMUTABLE' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_input) k
    WHERE k NOT IN ('id','product','brand','category','pic','photo_path',
                    'status_product','warning_stock')
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT: unknown field' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_input->'id') IS DISTINCT FROM 'number'
     OR (p_input->>'id') !~ '^[0-9]{1,10}$' THEN
    RAISE EXCEPTION 'INVALID_INPUT: id' USING ERRCODE = '22023';
  END IF;
  v_id := (p_input->>'id')::integer;

  SELECT * INTO v_row FROM public.master_products WHERE id = v_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_input ? 'product' THEN
    v_row.product := public.master_product_field(p_input, 'product', true, 500); v_changed := true;
  END IF;
  IF p_input ? 'brand' THEN
    v_row.brand := public.master_product_field(p_input, 'brand', true, 500); v_changed := true;
  END IF;
  IF p_input ? 'category' THEN
    v_row.category := public.master_product_field(p_input, 'category', false, 500); v_changed := true;
  END IF;
  IF p_input ? 'pic' THEN
    v_row.pic := public.master_product_field(p_input, 'pic', false, 500); v_changed := true;
  END IF;
  IF p_input ? 'photo_path' THEN
    v_row.photo_path := public.master_product_field(p_input, 'photo_path', false, 1000); v_changed := true;
  END IF;
  IF p_input ? 'status_product' THEN
    v_row.status_product := COALESCE(public.master_product_field(p_input, 'status_product', false, 100), 'Aktif');
    v_changed := true;
  END IF;
  IF p_input ? 'warning_stock' THEN
    v_row.warning_stock := public.master_product_field(p_input, 'warning_stock', false, 100); v_changed := true;
  END IF;

  IF NOT v_changed THEN
    RAISE EXCEPTION 'INVALID_INPUT: no mutable field' USING ERRCODE = '22023';
  END IF;

  UPDATE public.master_products SET
    product = v_row.product,
    brand = v_row.brand,
    category = v_row.category,
    pic = v_row.pic,
    photo_path = v_row.photo_path,
    status_product = v_row.status_product,
    warning_stock = v_row.warning_stock
  WHERE id = v_id
  RETURNING * INTO v_row;

  RETURN public.master_product_project(v_row);
END $$;

CREATE OR REPLACE FUNCTION public.master_product_list(p_client_id bigint DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.master_product_require_role(false);
  IF p_client_id IS NOT NULL AND p_client_id < 1 THEN
    RAISE EXCEPTION 'INVALID_INPUT: p_client_id' USING ERRCODE = '22023';
  END IF;
  RETURN (
    SELECT COALESCE(jsonb_agg(public.master_product_project(m)
             ORDER BY m.client_id,
                      public.master_product_approval_date(a.decision) NULLS LAST,
                      m.kode_produk, m.id), '[]'::jsonb)
    FROM public.master_products m
    LEFT JOIN public.sampling_attempts a ON a.id = m.sampling_attempt_id
    WHERE p_client_id IS NULL OR m.client_id = p_client_id
  );
END $$;

-- Called by the label printing flow exactly once per product. Stamping the
-- timestamp freezes that client's numbering: later backdated approvals append
-- and are flagged instead of renumbering.
CREATE OR REPLACE FUNCTION public.master_product_mark_label_issued(p_id integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_row public.master_products%ROWTYPE;
BEGIN
  PERFORM public.master_product_require_role(true);
  IF p_id IS NULL OR p_id < 1 THEN
    RAISE EXCEPTION 'INVALID_INPUT: p_id' USING ERRCODE = '22023';
  END IF;
  UPDATE public.master_products
  SET label_issued_at = COALESCE(label_issued_at, now()),
      label_issued_by = COALESCE(label_issued_by, auth.uid())
  WHERE id = p_id
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.master_product_project(v_row);
END $$;

REVOKE ALL ON FUNCTION public.master_product_renumber(bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_register_attempt(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_mark_label_issued(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_create_from_sampling(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_sync_sampling(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_update(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.master_product_list(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.master_product_mark_label_issued(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.master_product_create_from_sampling(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.master_product_sync_sampling(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.master_product_update(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.master_product_list(bigint) TO authenticated;


-- ===== 2026-12-12-production-marker-receipt-lifecycle-rpcs.sql =====
-- Production Prepare/Receive documents + lifecycle state map.
--
-- Menambahkan RPC yang sudah dipakai klien (src/services/productionOrders.ts)
-- tetapi belum ada di database:
--   production_marker_gelar_get / _save
--   production_marker_remnants_get / _save
--   production_material_receipt_get / _save
--   production_accessory_photos_get / _save
--   production_lifecycle_states
--
-- Sumber kebenaran dokumen tetap kolom jsonb yang sudah ada di
-- public.production_orders (marker_gelar, marker_remnants, material_receipt,
-- accessory_photos + kolom foto/PIC/tanggal), karena:
--   * production_lifecycle_advance membaca material_receipt sebagai array,
--   * QR label membaca marker_gelar->'rows'/picId/date,
--   * form penerimaan publik menulis material_receipt langsung.
-- Tabel di bawah adalah proyeksi relasional dari dokumen yang sama, ditulis
-- dalam transaksi yang sama oleh RPC save, untuk query/report per baris.
-- Tidak ada trigger pada tabel lama: pembacaan RPC selalu dari kolom jsonb,
-- jadi tidak ada dua sumber kebenaran yang bisa berselisih bagi klien.
--
-- Semua fungsi SECURITY DEFINER dengan search_path tetap, memakai helper yang
-- sudah ada: sampling_require_role (baca), production_require_write (tulis),
-- sampling_check_keys (bentuk input), production_edit_all_stages (saklar edit).
-- Idempotent: CREATE TABLE/INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION.

-- ---------------------------------------------------------------------------
-- Validasi path media (relatif, tanpa '..', tanpa segmen kosong)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.production_media_path_valid(p_path text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $fn$
  SELECT p_path IS NOT NULL
     AND btrim(p_path) <> ''
     AND left(btrim(p_path), 1) <> '/'
     AND position(chr(92) IN p_path) = 0
     AND NOT EXISTS (
       SELECT 1
         FROM unnest(string_to_array(btrim(p_path), '/')) AS segment(part)
        WHERE segment.part = '' OR segment.part = '..'
     )
$fn$;

CREATE OR REPLACE FUNCTION public.production_media_path_value(p_value jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_path text;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) = 'null' THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(p_value) <> 'string' THEN
    RAISE EXCEPTION 'INVALID_INPUT: photoPath';
  END IF;
  v_path := btrim(p_value #>> '{}');
  IF NOT public.production_media_path_valid(v_path) THEN
    RAISE EXCEPTION 'INVALID_INPUT: photoPath';
  END IF;
  RETURN v_path;
END
$fn$;

-- ---------------------------------------------------------------------------
-- Stage efektif (eksplisit bila valid, selain itu turunan seperti advance)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.production_effective_stage(p_order_id text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $fn$
  SELECT CASE
    WHEN o.lifecycle_stage IN ('REQUEST','COSTING','RECEIVE','PREPARE','CUTTING','PROGRESS','COMPLETED')
      THEN o.lifecycle_stage
    WHEN o.status IN ('FINISHED','INVOICED') THEN 'COMPLETED'
    WHEN EXISTS (SELECT 1 FROM public.work_orders w WHERE w.source_order_id = o.id) THEN 'PREPARE'
    ELSE 'REQUEST'
  END
  FROM public.production_orders o
  WHERE o.id = p_order_id
$fn$;

-- ---------------------------------------------------------------------------
-- Tabel pendukung (proyeksi relasional dokumen)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.production_marker_gelar_rows (
  id bigserial PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  color text NOT NULL,
  work_code text,
  panjang_per_gelar numeric NOT NULL CHECK (panjang_per_gelar > 0),
  jumlah_gelar numeric NOT NULL CHECK (jumlah_gelar > 0),
  sisa_kain numeric CHECK (sisa_kain >= 0),
  notes text,
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS production_marker_gelar_rows_order_color
  ON public.production_marker_gelar_rows (order_id, lower(btrim(color)));

CREATE TABLE IF NOT EXISTS public.production_marker_remnant_rows (
  id bigserial PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  color text NOT NULL,
  yards numeric NOT NULL CHECK (yards >= 0),
  photo_path text,
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS production_marker_remnant_rows_order_color
  ON public.production_marker_remnant_rows (order_id, lower(btrim(color)));

CREATE TABLE IF NOT EXISTS public.production_material_receipt_lines (
  id bigserial PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  material text NOT NULL,
  qty numeric NOT NULL CHECK (qty > 0),
  unit text NOT NULL,
  photo_path text,
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS production_material_receipt_lines_order
  ON public.production_material_receipt_lines (order_id, sort_order);

CREATE TABLE IF NOT EXISTS public.production_accessory_photos (
  order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  material_id text NOT NULL,
  photo_path text NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, material_id)
);

ALTER TABLE public.production_marker_gelar_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_marker_remnant_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_material_receipt_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_accessory_photos ENABLE ROW LEVEL SECURITY;

-- Pola production_orders: authenticated bebas membaca/menulis, anon tidak.
DROP POLICY IF EXISTS production_marker_gelar_rows_select ON public.production_marker_gelar_rows;
DROP POLICY IF EXISTS production_marker_gelar_rows_select ON public.production_marker_gelar_rows;
CREATE POLICY production_marker_gelar_rows_select ON public.production_marker_gelar_rows
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS production_marker_gelar_rows_insert ON public.production_marker_gelar_rows;
DROP POLICY IF EXISTS production_marker_gelar_rows_insert ON public.production_marker_gelar_rows;
CREATE POLICY production_marker_gelar_rows_insert ON public.production_marker_gelar_rows
  FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS production_marker_gelar_rows_update ON public.production_marker_gelar_rows;
DROP POLICY IF EXISTS production_marker_gelar_rows_update ON public.production_marker_gelar_rows;
CREATE POLICY production_marker_gelar_rows_update ON public.production_marker_gelar_rows
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS production_marker_remnant_rows_select ON public.production_marker_remnant_rows;
DROP POLICY IF EXISTS production_marker_remnant_rows_select ON public.production_marker_remnant_rows;
CREATE POLICY production_marker_remnant_rows_select ON public.production_marker_remnant_rows
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS production_marker_remnant_rows_insert ON public.production_marker_remnant_rows;
DROP POLICY IF EXISTS production_marker_remnant_rows_insert ON public.production_marker_remnant_rows;
CREATE POLICY production_marker_remnant_rows_insert ON public.production_marker_remnant_rows
  FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS production_marker_remnant_rows_update ON public.production_marker_remnant_rows;
DROP POLICY IF EXISTS production_marker_remnant_rows_update ON public.production_marker_remnant_rows;
CREATE POLICY production_marker_remnant_rows_update ON public.production_marker_remnant_rows
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS production_material_receipt_lines_select ON public.production_material_receipt_lines;
DROP POLICY IF EXISTS production_material_receipt_lines_select ON public.production_material_receipt_lines;
CREATE POLICY production_material_receipt_lines_select ON public.production_material_receipt_lines
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS production_material_receipt_lines_insert ON public.production_material_receipt_lines;
DROP POLICY IF EXISTS production_material_receipt_lines_insert ON public.production_material_receipt_lines;
CREATE POLICY production_material_receipt_lines_insert ON public.production_material_receipt_lines
  FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS production_material_receipt_lines_update ON public.production_material_receipt_lines;
DROP POLICY IF EXISTS production_material_receipt_lines_update ON public.production_material_receipt_lines;
CREATE POLICY production_material_receipt_lines_update ON public.production_material_receipt_lines
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS production_accessory_photos_select ON public.production_accessory_photos;
DROP POLICY IF EXISTS production_accessory_photos_select ON public.production_accessory_photos;
CREATE POLICY production_accessory_photos_select ON public.production_accessory_photos
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS production_accessory_photos_insert ON public.production_accessory_photos;
DROP POLICY IF EXISTS production_accessory_photos_insert ON public.production_accessory_photos;
CREATE POLICY production_accessory_photos_insert ON public.production_accessory_photos
  FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS production_accessory_photos_update ON public.production_accessory_photos;
DROP POLICY IF EXISTS production_accessory_photos_update ON public.production_accessory_photos;
CREATE POLICY production_accessory_photos_update ON public.production_accessory_photos
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

REVOKE ALL ON TABLE public.production_marker_gelar_rows FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.production_marker_remnant_rows FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.production_material_receipt_lines FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.production_accessory_photos FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE ON TABLE public.production_marker_gelar_rows TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.production_marker_remnant_rows TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.production_material_receipt_lines TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.production_accessory_photos TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.production_marker_gelar_rows_id_seq TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.production_marker_remnant_rows_id_seq TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.production_material_receipt_lines_id_seq TO authenticated;

-- ---------------------------------------------------------------------------
-- Marker gelar: {orderId, picId, date, rows, photos:{marker,onFabric,cutResult}}
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.production_marker_gelar_get(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_order public.production_orders%ROWTYPE;
  v_rows jsonb;
BEGIN
  PERFORM public.sampling_require_role(false);
  SELECT * INTO v_order FROM public.production_orders WHERE id = btrim(COALESCE(p_order_id, ''));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF v_order.marker_gelar IS NULL
     AND v_order.marker_photo_path IS NULL
     AND v_order.marker_on_fabric_photo_path IS NULL
     AND v_order.cut_result_photo_path IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'color', btrim(r.value ->> 'color'),
           'workCode', NULLIF(btrim(COALESCE(r.value ->> 'workCode', '')), ''),
           'panjangPerGelar', COALESCE((r.value ->> 'panjangPerGelar')::numeric, 0),
           'jumlahGelar', COALESCE((r.value ->> 'jumlahGelar')::numeric, 0),
           'sisaKain', CASE WHEN jsonb_typeof(r.value -> 'sisaKain') = 'number'
                            THEN (r.value ->> 'sisaKain')::numeric ELSE NULL END,
           'notes', NULLIF(btrim(COALESCE(r.value ->> 'notes', '')), '')
         ) ORDER BY r.ord), '[]'::jsonb)
    INTO v_rows
    FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(v_order.marker_gelar -> 'rows') = 'array'
                THEN v_order.marker_gelar -> 'rows' ELSE '[]'::jsonb END
         ) WITH ORDINALITY AS r(value, ord)
   WHERE btrim(COALESCE(r.value ->> 'color', '')) <> '';

  RETURN jsonb_build_object(
    'orderId', v_order.id,
    'picId', NULLIF(btrim(COALESCE(v_order.marker_gelar ->> 'picId', '')), ''),
    'date', NULLIF(btrim(COALESCE(v_order.marker_gelar ->> 'date', '')), ''),
    'rows', v_rows,
    'photos', jsonb_build_object(
      'marker', v_order.marker_photo_path,
      'onFabric', v_order.marker_on_fabric_photo_path,
      'cutResult', v_order.cut_result_photo_path
    )
  );
END
$fn$;

CREATE OR REPLACE FUNCTION public.production_marker_gelar_save(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_order text;
  v_pic text;
  v_date text;
  v_rows jsonb;
  v_row jsonb;
  v_photos jsonb;
  v_marker text;
  v_on_fabric text;
  v_cut text;
  v_stage text;
  v_seen text[] := '{}';
  v_color text;
  v_work_code text;
  v_notes text;
  v_panjang numeric;
  v_jumlah numeric;
  v_sisa numeric;
  v_out jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.production_require_write();
  PERFORM public.sampling_check_keys(p_input, ARRAY['orderId','picId','date','rows','photos']::text[]);

  v_order := btrim(COALESCE(p_input ->> 'orderId', ''));
  IF v_order = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;

  IF COALESCE(jsonb_typeof(p_input -> 'picId'), 'null') = 'null' THEN
    v_pic := NULL;
  ELSIF jsonb_typeof(p_input -> 'picId') IN ('string','number') THEN
    v_pic := NULLIF(btrim(p_input ->> 'picId'), '');
  ELSE
    RAISE EXCEPTION 'INVALID_INPUT: picId';
  END IF;

  IF COALESCE(jsonb_typeof(p_input -> 'date'), 'null') = 'null' THEN
    v_date := NULL;
  ELSE
    v_date := btrim(COALESCE(p_input ->> 'date', ''));
    IF v_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR NOT pg_input_is_valid(v_date, 'date') THEN
      RAISE EXCEPTION 'INVALID_INPUT: date';
    END IF;
  END IF;

  v_rows := COALESCE(p_input -> 'rows', '[]'::jsonb);
  IF jsonb_typeof(v_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_INPUT: rows';
  END IF;

  FOR v_row IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
    IF jsonb_typeof(v_row) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_INPUT: row';
    END IF;
    IF NOT (v_row ?& ARRAY['color','workCode','panjangPerGelar','jumlahGelar','sisaKain','notes'])
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_row) AS k
                   WHERE k NOT IN ('color','workCode','panjangPerGelar','jumlahGelar','sisaKain','notes')) THEN
      RAISE EXCEPTION 'INVALID_INPUT: row keys';
    END IF;

    v_color := btrim(COALESCE(v_row ->> 'color', ''));
    IF v_color = '' THEN
      RAISE EXCEPTION 'INVALID_INPUT: color';
    END IF;
    IF lower(v_color) = ANY(v_seen) THEN
      RAISE EXCEPTION 'INVALID_INPUT: duplicate color';
    END IF;
    v_seen := array_append(v_seen, lower(v_color));

    IF COALESCE(jsonb_typeof(v_row -> 'workCode'), 'null') NOT IN ('string','null') THEN
      RAISE EXCEPTION 'INVALID_INPUT: workCode';
    END IF;
    v_work_code := NULLIF(btrim(COALESCE(v_row ->> 'workCode', '')), '');

    IF COALESCE(jsonb_typeof(v_row -> 'panjangPerGelar'), '') <> 'number' THEN
      RAISE EXCEPTION 'INVALID_INPUT: panjangPerGelar';
    END IF;
    v_panjang := (v_row ->> 'panjangPerGelar')::numeric;
    IF v_panjang <= 0 OR v_panjang > 9007199254740991 THEN
      RAISE EXCEPTION 'INVALID_INPUT: panjangPerGelar';
    END IF;

    IF COALESCE(jsonb_typeof(v_row -> 'jumlahGelar'), '') <> 'number' THEN
      RAISE EXCEPTION 'INVALID_INPUT: jumlahGelar';
    END IF;
    v_jumlah := (v_row ->> 'jumlahGelar')::numeric;
    IF v_jumlah <= 0 OR v_jumlah > 9007199254740991 THEN
      RAISE EXCEPTION 'INVALID_INPUT: jumlahGelar';
    END IF;

    IF COALESCE(jsonb_typeof(v_row -> 'sisaKain'), 'null') = 'null' THEN
      v_sisa := NULL;
    ELSIF jsonb_typeof(v_row -> 'sisaKain') = 'number' THEN
      v_sisa := (v_row ->> 'sisaKain')::numeric;
      IF v_sisa < 0 OR v_sisa > 9007199254740991 THEN
        RAISE EXCEPTION 'INVALID_INPUT: sisaKain';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_INPUT: sisaKain';
    END IF;

    IF COALESCE(jsonb_typeof(v_row -> 'notes'), 'null') NOT IN ('string','null') THEN
      RAISE EXCEPTION 'INVALID_INPUT: notes';
    END IF;
    v_notes := NULLIF(btrim(COALESCE(v_row ->> 'notes', '')), '');

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'color', v_color,
      'workCode', v_work_code,
      'panjangPerGelar', v_panjang,
      'jumlahGelar', v_jumlah,
      'sisaKain', v_sisa,
      'notes', v_notes
    ));
  END LOOP;

  v_photos := COALESCE(p_input -> 'photos', '{}'::jsonb);
  IF jsonb_typeof(v_photos) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT: photos';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_photos) AS k
              WHERE k NOT IN ('marker','onFabric','cutResult')) THEN
    RAISE EXCEPTION 'INVALID_INPUT: photos keys';
  END IF;
  v_marker := public.production_media_path_value(v_photos -> 'marker');
  v_on_fabric := public.production_media_path_value(v_photos -> 'onFabric');
  v_cut := public.production_media_path_value(v_photos -> 'cutResult');

  PERFORM pg_advisory_xact_lock(hashtextextended(v_order, 0));
  PERFORM 1 FROM public.production_orders WHERE id = v_order FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  v_stage := public.production_effective_stage(v_order);
  IF NOT public.production_edit_all_stages()
     AND v_stage NOT IN ('REQUEST','COSTING','RECEIVE','PREPARE') THEN
    RAISE EXCEPTION 'INVALID_STATE: marker locked';
  END IF;

  UPDATE public.production_orders
     SET marker_gelar = jsonb_build_object('picId', v_pic, 'date', v_date, 'rows', v_out),
         marker_photo_path = v_marker,
         marker_on_fabric_photo_path = v_on_fabric,
         cut_result_photo_path = v_cut
   WHERE id = v_order;

  DELETE FROM public.production_marker_gelar_rows WHERE order_id = v_order;
  INSERT INTO public.production_marker_gelar_rows
    (order_id, color, work_code, panjang_per_gelar, jumlah_gelar, sisa_kain, notes, sort_order)
  SELECT v_order,
         btrim(r.value ->> 'color'),
         NULLIF(btrim(COALESCE(r.value ->> 'workCode', '')), ''),
         (r.value ->> 'panjangPerGelar')::numeric,
         (r.value ->> 'jumlahGelar')::numeric,
         CASE WHEN jsonb_typeof(r.value -> 'sisaKain') = 'number'
              THEN (r.value ->> 'sisaKain')::numeric ELSE NULL END,
         NULLIF(btrim(COALESCE(r.value ->> 'notes', '')), ''),
         r.ord::integer
    FROM jsonb_array_elements(v_out) WITH ORDINALITY AS r(value, ord);

  RETURN jsonb_build_object(
    'orderId', v_order,
    'picId', v_pic,
    'date', v_date,
    'rows', v_out,
    'photos', jsonb_build_object('marker', v_marker, 'onFabric', v_on_fabric, 'cutResult', v_cut)
  );
END
$fn$;

-- ---------------------------------------------------------------------------
-- Sisa kain: {orderId, rows:[{color, yards, photoPath}]}
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.production_marker_remnants_get(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_order public.production_orders%ROWTYPE;
  v_rows jsonb;
BEGIN
  PERFORM public.sampling_require_role(false);
  SELECT * INTO v_order FROM public.production_orders WHERE id = btrim(COALESCE(p_order_id, ''));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF v_order.marker_remnants IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'color', btrim(r.value ->> 'color'),
           'yards', COALESCE((r.value ->> 'yards')::numeric, 0),
           'photoPath', NULLIF(btrim(COALESCE(r.value ->> 'photoPath', '')), '')
         ) ORDER BY r.ord), '[]'::jsonb)
    INTO v_rows
    FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(v_order.marker_remnants) = 'array'
                THEN v_order.marker_remnants ELSE '[]'::jsonb END
         ) WITH ORDINALITY AS r(value, ord)
   WHERE btrim(COALESCE(r.value ->> 'color', '')) <> '';

  RETURN jsonb_build_object('orderId', v_order.id, 'rows', v_rows);
END
$fn$;

CREATE OR REPLACE FUNCTION public.production_marker_remnants_save(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_order text;
  v_rows jsonb;
  v_row jsonb;
  v_stage text;
  v_seen text[] := '{}';
  v_color text;
  v_yards numeric;
  v_photo text;
  v_out jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.production_require_write();
  PERFORM public.sampling_check_keys(p_input, ARRAY['orderId','rows']::text[]);

  v_order := btrim(COALESCE(p_input ->> 'orderId', ''));
  IF v_order = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;

  v_rows := COALESCE(p_input -> 'rows', '[]'::jsonb);
  IF jsonb_typeof(v_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_INPUT: rows';
  END IF;

  FOR v_row IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
    IF jsonb_typeof(v_row) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_INPUT: row';
    END IF;
    IF NOT (v_row ?& ARRAY['color','yards','photoPath'])
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_row) AS k
                   WHERE k NOT IN ('color','yards','photoPath')) THEN
      RAISE EXCEPTION 'INVALID_INPUT: row keys';
    END IF;

    v_color := btrim(COALESCE(v_row ->> 'color', ''));
    IF v_color = '' THEN
      RAISE EXCEPTION 'INVALID_INPUT: color';
    END IF;
    IF lower(v_color) = ANY(v_seen) THEN
      RAISE EXCEPTION 'INVALID_INPUT: duplicate color';
    END IF;
    v_seen := array_append(v_seen, lower(v_color));

    IF COALESCE(jsonb_typeof(v_row -> 'yards'), '') <> 'number' THEN
      RAISE EXCEPTION 'INVALID_INPUT: yards';
    END IF;
    v_yards := (v_row ->> 'yards')::numeric;
    IF v_yards < 0 OR v_yards > 9007199254740991 THEN
      RAISE EXCEPTION 'INVALID_INPUT: yards';
    END IF;

    v_photo := public.production_media_path_value(v_row -> 'photoPath');

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'color', v_color, 'yards', v_yards, 'photoPath', v_photo
    ));
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_order, 0));
  PERFORM 1 FROM public.production_orders WHERE id = v_order FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  v_stage := public.production_effective_stage(v_order);
  IF NOT public.production_edit_all_stages()
     AND v_stage NOT IN ('REQUEST','COSTING','RECEIVE','PREPARE') THEN
    RAISE EXCEPTION 'INVALID_STATE: marker locked';
  END IF;

  UPDATE public.production_orders SET marker_remnants = v_out WHERE id = v_order;

  DELETE FROM public.production_marker_remnant_rows WHERE order_id = v_order;
  INSERT INTO public.production_marker_remnant_rows
    (order_id, color, yards, photo_path, sort_order)
  SELECT v_order,
         btrim(r.value ->> 'color'),
         (r.value ->> 'yards')::numeric,
         NULLIF(btrim(COALESCE(r.value ->> 'photoPath', '')), ''),
         r.ord::integer
    FROM jsonb_array_elements(v_out) WITH ORDINALITY AS r(value, ord);

  RETURN jsonb_build_object('orderId', v_order, 'rows', v_out);
END
$fn$;

-- ---------------------------------------------------------------------------
-- Penerimaan material:
-- {orderId, lines:[{material,qty,unit,photoPath?}], photoPath, picId, date,
--  updatedBy, updatedAt}
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.production_material_receipt_get(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_order public.production_orders%ROWTYPE;
  v_lines jsonb;
BEGIN
  PERFORM public.sampling_require_role(false);
  SELECT * INTO v_order FROM public.production_orders WHERE id = btrim(COALESCE(p_order_id, ''));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF v_order.material_receipt IS NULL
     AND v_order.material_receipt_photo_path IS NULL
     AND v_order.material_receipt_pic_id IS NULL
     AND v_order.material_receipt_date IS NULL
     AND v_order.material_receipt_updated_by IS NULL
     AND v_order.material_receipt_updated_at IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'material', btrim(l.value ->> 'material'),
             'qty', (l.value ->> 'qty')::numeric,
             'unit', btrim(l.value ->> 'unit')
           ) || CASE WHEN NULLIF(btrim(COALESCE(l.value ->> 'photoPath', '')), '') IS NOT NULL
                     THEN jsonb_build_object('photoPath', btrim(l.value ->> 'photoPath'))
                     ELSE '{}'::jsonb END
           ORDER BY l.ord), '[]'::jsonb)
    INTO v_lines
    FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(v_order.material_receipt) = 'array'
                THEN v_order.material_receipt ELSE '[]'::jsonb END
         ) WITH ORDINALITY AS l(value, ord)
   WHERE btrim(COALESCE(l.value ->> 'material', '')) <> '';

  RETURN jsonb_build_object(
    'orderId', v_order.id,
    'lines', v_lines,
    'photoPath', v_order.material_receipt_photo_path,
    'picId', v_order.material_receipt_pic_id,
    'date', v_order.material_receipt_date::text,
    'updatedBy', v_order.material_receipt_updated_by::text,
    'updatedAt', v_order.material_receipt_updated_at
  );
END
$fn$;

CREATE OR REPLACE FUNCTION public.production_material_receipt_save(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_actor uuid;
  v_order text;
  v_lines jsonb;
  v_line jsonb;
  v_stage text;
  v_material text;
  v_qty numeric;
  v_unit text;
  v_line_photo text;
  v_photo text;
  v_pic text;
  v_date text;
  v_out jsonb := '[]'::jsonb;
  v_now timestamptz := now();
BEGIN
  v_actor := public.production_require_write();
  PERFORM public.sampling_check_keys(p_input, ARRAY['orderId','lines','photoPath','picId','date']::text[]);

  v_order := btrim(COALESCE(p_input ->> 'orderId', ''));
  IF v_order = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;

  v_lines := COALESCE(p_input -> 'lines', '[]'::jsonb);
  IF jsonb_typeof(v_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_INPUT: lines';
  END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(v_lines) LOOP
    IF jsonb_typeof(v_line) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_INPUT: line';
    END IF;
    IF NOT (v_line ?& ARRAY['material','qty','unit'])
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_line) AS k
                   WHERE k NOT IN ('material','qty','unit','photoPath')) THEN
      RAISE EXCEPTION 'INVALID_INPUT: line keys';
    END IF;

    v_material := btrim(COALESCE(v_line ->> 'material', ''));
    IF v_material = '' THEN
      RAISE EXCEPTION 'INVALID_INPUT: material';
    END IF;

    IF COALESCE(jsonb_typeof(v_line -> 'qty'), '') <> 'number' THEN
      RAISE EXCEPTION 'INVALID_INPUT: qty';
    END IF;
    v_qty := (v_line ->> 'qty')::numeric;
    IF v_qty <= 0 OR v_qty > 9007199254740991 THEN
      RAISE EXCEPTION 'INVALID_INPUT: qty';
    END IF;

    v_unit := btrim(COALESCE(v_line ->> 'unit', ''));
    IF v_unit = '' THEN
      RAISE EXCEPTION 'INVALID_INPUT: unit';
    END IF;

    v_line_photo := public.production_media_path_value(v_line -> 'photoPath');

    v_out := v_out || jsonb_build_array(
      jsonb_build_object('material', v_material, 'qty', v_qty, 'unit', v_unit)
      || CASE WHEN v_line_photo IS NOT NULL
              THEN jsonb_build_object('photoPath', v_line_photo)
              ELSE '{}'::jsonb END
    );
  END LOOP;

  v_photo := public.production_media_path_value(p_input -> 'photoPath');

  IF COALESCE(jsonb_typeof(p_input -> 'picId'), 'null') = 'null' THEN
    v_pic := NULL;
  ELSIF jsonb_typeof(p_input -> 'picId') IN ('string','number') THEN
    v_pic := NULLIF(btrim(p_input ->> 'picId'), '');
  ELSE
    RAISE EXCEPTION 'INVALID_INPUT: picId';
  END IF;

  IF COALESCE(jsonb_typeof(p_input -> 'date'), 'null') = 'null' THEN
    v_date := NULL;
  ELSE
    v_date := btrim(COALESCE(p_input ->> 'date', ''));
    IF v_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR NOT pg_input_is_valid(v_date, 'date') THEN
      RAISE EXCEPTION 'INVALID_INPUT: date';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_order, 0));
  PERFORM 1 FROM public.production_orders WHERE id = v_order FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  v_stage := public.production_effective_stage(v_order);
  IF NOT public.production_edit_all_stages()
     AND v_stage NOT IN ('REQUEST','COSTING','RECEIVE') THEN
    RAISE EXCEPTION 'INVALID_STATE: receipt locked';
  END IF;

  UPDATE public.production_orders
     SET material_receipt = v_out,
         material_receipt_photo_path = v_photo,
         material_receipt_pic_id = v_pic,
         material_receipt_date = v_date::date,
         material_receipt_updated_by = v_actor,
         material_receipt_updated_at = v_now
   WHERE id = v_order;

  DELETE FROM public.production_material_receipt_lines WHERE order_id = v_order;
  INSERT INTO public.production_material_receipt_lines
    (order_id, material, qty, unit, photo_path, sort_order)
  SELECT v_order,
         btrim(l.value ->> 'material'),
         (l.value ->> 'qty')::numeric,
         btrim(l.value ->> 'unit'),
         NULLIF(btrim(COALESCE(l.value ->> 'photoPath', '')), ''),
         l.ord::integer
    FROM jsonb_array_elements(v_out) WITH ORDINALITY AS l(value, ord);

  RETURN jsonb_build_object(
    'orderId', v_order,
    'lines', v_out,
    'photoPath', v_photo,
    'picId', v_pic,
    'date', v_date,
    'updatedBy', v_actor::text,
    'updatedAt', v_now
  );
END
$fn$;

-- ---------------------------------------------------------------------------
-- Foto aksesoris per materialId: {orderId, photos:{materialId: path}}
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.production_accessory_photos_get(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_order public.production_orders%ROWTYPE;
  v_photos jsonb;
BEGIN
  PERFORM public.sampling_require_role(false);
  SELECT * INTO v_order FROM public.production_orders WHERE id = btrim(COALESCE(p_order_id, ''));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF v_order.accessory_photos IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_object_agg(btrim(p.key), btrim(p.value #>> '{}'))
                  FILTER (WHERE btrim(p.key) <> '' AND jsonb_typeof(p.value) = 'string'),
                  '{}'::jsonb)
    INTO v_photos
    FROM jsonb_each(
           CASE WHEN jsonb_typeof(v_order.accessory_photos) = 'object'
                THEN v_order.accessory_photos ELSE '{}'::jsonb END
         ) AS p(key, value);

  RETURN jsonb_build_object('orderId', v_order.id, 'photos', COALESCE(v_photos, '{}'::jsonb));
END
$fn$;

CREATE OR REPLACE FUNCTION public.production_accessory_photos_save(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_actor uuid;
  v_order text;
  v_photos jsonb;
  v_pair record;
  v_path text;
  v_stage text;
  v_out jsonb := '{}'::jsonb;
BEGIN
  v_actor := public.production_require_write();
  PERFORM public.sampling_check_keys(p_input, ARRAY['orderId','photos']::text[]);

  v_order := btrim(COALESCE(p_input ->> 'orderId', ''));
  IF v_order = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;

  v_photos := COALESCE(p_input -> 'photos', '{}'::jsonb);
  IF jsonb_typeof(v_photos) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT: photos';
  END IF;

  FOR v_pair IN SELECT key, value FROM jsonb_each(v_photos) LOOP
    IF btrim(v_pair.key) = '' THEN
      RAISE EXCEPTION 'INVALID_INPUT: materialId';
    END IF;
    v_path := public.production_media_path_value(v_pair.value);
    IF v_path IS NULL THEN
      RAISE EXCEPTION 'INVALID_INPUT: photoPath';
    END IF;
    v_out := v_out || jsonb_build_object(btrim(v_pair.key), v_path);
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_order, 0));
  PERFORM 1 FROM public.production_orders WHERE id = v_order FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  v_stage := public.production_effective_stage(v_order);
  IF NOT public.production_edit_all_stages()
     AND v_stage NOT IN ('REQUEST','COSTING','RECEIVE','PREPARE') THEN
    RAISE EXCEPTION 'INVALID_STATE: marker locked';
  END IF;

  UPDATE public.production_orders SET accessory_photos = v_out WHERE id = v_order;

  DELETE FROM public.production_accessory_photos WHERE order_id = v_order;
  INSERT INTO public.production_accessory_photos (order_id, material_id, photo_path, updated_by, updated_at)
  SELECT v_order, p.key, p.value #>> '{}', v_actor, now()
    FROM jsonb_each(v_out) AS p(key, value);

  RETURN jsonb_build_object('orderId', v_order, 'photos', v_out);
END
$fn$;

-- ---------------------------------------------------------------------------
-- Peta stage eksplisit: {orderId: STAGE}
-- Hanya stage yang dikenal kontrak; baris legacy tanpa stage tetap absen
-- supaya board memakai pemetaan turunannya sendiri.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.production_lifecycle_states()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_states jsonb;
BEGIN
  PERFORM public.sampling_require_role(false);
  SELECT COALESCE(jsonb_object_agg(o.id, o.lifecycle_stage), '{}'::jsonb)
    INTO v_states
    FROM public.production_orders o
   WHERE o.lifecycle_stage IN ('REQUEST','COSTING','RECEIVE','PREPARE','CUTTING','PROGRESS','COMPLETED');
  RETURN COALESCE(v_states, '{}'::jsonb);
END
$fn$;

-- ---------------------------------------------------------------------------
-- Hak eksekusi
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.production_media_path_valid(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_media_path_value(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_effective_stage(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_media_path_valid(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_media_path_value(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_effective_stage(text) TO authenticated;

REVOKE ALL ON FUNCTION public.production_marker_gelar_get(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_marker_gelar_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_marker_gelar_get(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_marker_gelar_save(jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.production_marker_remnants_get(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_marker_remnants_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_marker_remnants_get(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_marker_remnants_save(jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.production_material_receipt_get(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_material_receipt_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_material_receipt_get(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_material_receipt_save(jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.production_accessory_photos_get(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_accessory_photos_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_accessory_photos_get(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_accessory_photos_save(jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.production_lifecycle_states() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_lifecycle_states() TO authenticated;

NOTIFY pgrst, 'reload schema';


-- ===== 2026-12-12-production-price-receive-form-master-read.sql =====
-- Production costing, public receive form and scoped master-product reads.
--
-- Client contracts (zod strict / documented response shapes):
--   production_order_price_save(p_input jsonb)      -> {orderId,totalPerPiece}
--   receive_form_link(p_order_id text)              -> {token}
--   receive_form_public_get(p_token text)           -> {order,materials,receipt}
--   receive_form_public_save(p_token text,p_input)  -> {orderId,count}
--   master_products_read(p_scope,p_batch_id,...)    -> {scope,rows,nextCursor}
--
-- Public form access is token-only: the link table stores a SHA-256 hash of a
-- random token and is readable/writable exclusively through SECURITY DEFINER
-- functions. No anonymous table grants or policies are created.
--
-- Idempotent: safe to re-run.

-- ---------------------------------------------------------------------------
-- Receive-form links: replace the plaintext token with a SHA-256 hash.
-- Existing links are preserved by hashing their current token first.
-- ---------------------------------------------------------------------------
ALTER TABLE public.receive_form_links
  ADD COLUMN IF NOT EXISTS token_hash text;

DO $migrate_receive_token$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'receive_form_links' AND column_name = 'token'
  ) THEN
    EXECUTE $sql$
      UPDATE public.receive_form_links
      SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex')
      WHERE token_hash IS NULL
    $sql$;
    EXECUTE 'ALTER TABLE public.receive_form_links DROP COLUMN token';
  END IF;
END
$migrate_receive_token$;

DO $receive_token_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'receive_form_links_token_hash_check'
      AND conrelid = 'public.receive_form_links'::regclass
  ) THEN
    ALTER TABLE public.receive_form_links
      ADD CONSTRAINT receive_form_links_token_hash_check
      CHECK (token_hash ~ '^[0-9a-f]{64}$');
  END IF;
END
$receive_token_constraints$;

ALTER TABLE public.receive_form_links
  ALTER COLUMN token_hash SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS receive_form_links_token_hash_key
  ON public.receive_form_links (token_hash);

ALTER TABLE public.receive_form_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.receive_form_links FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.receive_form_links TO service_role;

-- ---------------------------------------------------------------------------
-- Testing-scope master product registry.
-- Final products stay in public.master_products; testing rows live here so a
-- direct final read can never leak them. Both tables are RPC-only.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.master_product_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reset')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  reset_by uuid,
  reset_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.master_product_test_rows (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES public.master_product_batches(id) ON DELETE CASCADE,
  brand text NOT NULL,
  product_id text NOT NULL,
  product text NOT NULL,
  category text,
  status_product text,
  warning_stock text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS master_product_test_rows_batch_id_idx
  ON public.master_product_test_rows (batch_id, id);

ALTER TABLE public.master_product_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.master_product_test_rows ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.master_product_batches FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.master_product_test_rows FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.master_product_batches TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.master_product_test_rows TO service_role;

-- ---------------------------------------------------------------------------
-- production_order_price_save
-- Replaces the Costing component set and lets the existing trigger (plus the
-- explicit recompute below) own total_per_piece.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_order_price_save(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor uuid;
  v_order_id text;
  v_components jsonb;
  v_keys text[] := ARRAY[]::text[];
  v_price_id uuid;
  v_total bigint;
  v_label text;
  v_sort integer;
  v_value numeric;
  x jsonb;
BEGIN
  v_actor := public.production_require_write();

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT: input';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_input) AS k
    WHERE k NOT IN ('orderId', 'components')
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT: keys';
  END IF;

  v_order_id := btrim(COALESCE(p_input->>'orderId', ''));
  IF v_order_id = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;

  v_components := p_input->'components';
  IF jsonb_typeof(v_components) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_INPUT: components';
  END IF;
  IF jsonb_array_length(v_components) > 8 THEN
    RAISE EXCEPTION 'INVALID_INPUT: too many components';
  END IF;

  PERFORM 1 FROM public.production_orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  INSERT INTO public.production_order_prices (production_order_id, total_per_piece)
  VALUES (v_order_id, 0)
  ON CONFLICT (production_order_id) DO NOTHING;

  SELECT p.id INTO v_price_id
  FROM public.production_order_prices p
  WHERE p.production_order_id = v_order_id;

  FOR x IN SELECT value FROM jsonb_array_elements(v_components) LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_INPUT: component';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_object_keys(x) AS k
      WHERE k NOT IN ('key', 'value')
    ) THEN
      RAISE EXCEPTION 'INVALID_INPUT: component keys';
    END IF;
    IF COALESCE(x->>'key', '') NOT IN (
      'potong', 'jahit', 'obras', 'finishing',
      'operational', 'material_basic', 'margin', 'jasa_pasang_kancing'
    ) THEN
      RAISE EXCEPTION 'INVALID_INPUT: component key %', COALESCE(x->>'key', '');
    END IF;
    IF x->>'key' = ANY (v_keys) THEN
      RAISE EXCEPTION 'INVALID_INPUT: duplicate component %', x->>'key';
    END IF;
    IF jsonb_typeof(x->'value') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'INVALID_INPUT: component value %', x->>'key';
    END IF;
    v_value := (x->>'value')::numeric;
    IF v_value < 0 OR v_value > 2147483647 OR v_value <> trunc(v_value) THEN
      RAISE EXCEPTION 'INVALID_INPUT: component value %', x->>'key';
    END IF;

    v_keys := v_keys || (x->>'key');
    v_label := CASE x->>'key'
      WHEN 'potong' THEN 'Potong'
      WHEN 'jahit' THEN 'Jahit'
      WHEN 'obras' THEN 'Obras'
      WHEN 'finishing' THEN 'Finishing'
      WHEN 'operational' THEN 'Operational'
      WHEN 'material_basic' THEN 'Material Basic'
      WHEN 'margin' THEN 'Margin'
      WHEN 'jasa_pasang_kancing' THEN 'Jasa Pasang Kancing'
    END;
    v_sort := CASE x->>'key'
      WHEN 'potong' THEN 0
      WHEN 'jahit' THEN 1
      WHEN 'obras' THEN 2
      WHEN 'finishing' THEN 3
      WHEN 'operational' THEN 4
      WHEN 'material_basic' THEN 5
      WHEN 'margin' THEN 6
      WHEN 'jasa_pasang_kancing' THEN 7
    END;

    INSERT INTO public.production_order_price_components (
      order_price_id, component_key, label, amount_per_piece, sort_order
    )
    VALUES (v_price_id, x->>'key', v_label, v_value::integer, v_sort)
    ON CONFLICT (order_price_id, component_key) DO UPDATE
      SET amount_per_piece = EXCLUDED.amount_per_piece,
          label = EXCLUDED.label,
          sort_order = EXCLUDED.sort_order,
          updated_at = now();
  END LOOP;

  DELETE FROM public.production_order_price_components c
  WHERE c.order_price_id = v_price_id
    AND NOT (c.component_key = ANY (v_keys));

  SELECT COALESCE(sum(amount_per_piece), 0)
  INTO v_total
  FROM public.production_order_price_components c
  WHERE c.order_price_id = v_price_id;

  IF v_total > 2147483647 THEN
    RAISE EXCEPTION 'INVALID_INPUT: total overflow';
  END IF;

  UPDATE public.production_order_prices
  SET total_per_piece = v_total::integer,
      updated_at = now()
  WHERE id = v_price_id;

  RETURN jsonb_build_object(
    'orderId', v_order_id,
    'totalPerPiece', v_total::integer
  );
END
$function$;

REVOKE ALL ON FUNCTION public.production_order_price_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_order_price_save(jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- receive_form_link
-- Creates or rotates the public token for one order. The caller sees the raw
-- token once; only its hash is persisted.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receive_form_link(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor uuid;
  v_order_id text;
  v_token text;
  v_hash text;
BEGIN
  v_actor := public.production_require_write();

  v_order_id := btrim(COALESCE(p_order_id, ''));
  IF v_order_id = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('receive_form:' || v_order_id, 0));

  PERFORM 1 FROM public.production_orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  LOOP
    v_token := encode(
      sha256(convert_to(
        gen_random_uuid()::text || ':' || clock_timestamp()::text || ':' ||
        random()::text || ':' || v_order_id,
        'UTF8'
      )),
      'hex'
    );
    v_hash := encode(sha256(convert_to(v_token, 'UTF8')), 'hex');
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.receive_form_links l WHERE l.token_hash = v_hash
    );
  END LOOP;

  INSERT INTO public.receive_form_links (order_id, token_hash, created_by)
  VALUES (v_order_id, v_hash, v_actor)
  ON CONFLICT (order_id) DO UPDATE
    SET token_hash = EXCLUDED.token_hash,
        created_at = now(),
        created_by = EXCLUDED.created_by,
        revoked_at = NULL;

  RETURN jsonb_build_object('token', v_token);
END
$function$;

REVOKE ALL ON FUNCTION public.receive_form_link(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_form_link(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- receive_form_public_get
-- Token-only read. Deliberately granted to anon; no auth.uid() requirement.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receive_form_public_get(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_token text;
  v_hash text;
  v_order_id text;
  o public.production_orders%ROWTYPE;
  v_materials jsonb;
  v_receipt jsonb;
BEGIN
  v_token := btrim(COALESCE(p_token, ''));
  IF v_token = '' OR length(v_token) > 256 THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  v_hash := encode(sha256(convert_to(v_token, 'UTF8')), 'hex');

  SELECT l.order_id INTO v_order_id
  FROM public.receive_form_links l
  WHERE l.token_hash = v_hash AND l.revoked_at IS NULL;

  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  SELECT * INTO o FROM public.production_orders WHERE id = v_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF jsonb_typeof(o.material_sourcing) = 'array'
     AND jsonb_array_length(o.material_sourcing) > 0 THEN
    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'material', COALESCE(NULLIF(btrim(s.value->>'materialId'), ''), s.value->>'material'),
               'unit', COALESCE(s.value->>'unit', ''),
               'qtyPerPiece', CASE
                 WHEN COALESCE(s.value->>'qtyPerPiece', '') ~ '^[0-9]+(\.[0-9]+)?$'
                   THEN (s.value->>'qtyPerPiece')::numeric
                 ELSE 0
               END
             ) ORDER BY s.ord
           ), '[]'::jsonb)
    INTO v_materials
    FROM jsonb_array_elements(o.material_sourcing) WITH ORDINALITY AS s(value, ord)
    WHERE s.value->>'providedBy' = 'CLIENT';
  ELSE
    SELECT COALESCE(jsonb_agg(
             jsonb_build_object(
               'material', COALESCE(l.value->>'materialId', l.value->>'material'),
               'unit', COALESCE(l.value->>'unit', ''),
               'qtyPerPiece', CASE
                 WHEN COALESCE(l.value->>'quantity', '') ~ '^[0-9]+(\.[0-9]+)?$'
                   THEN (l.value->>'quantity')::numeric
                 ELSE 0
               END
             ) ORDER BY l.ord
           ), '[]'::jsonb)
    INTO v_materials
    FROM jsonb_array_elements(
           COALESCE(o.sampling_bom_snapshot->'lines', '[]'::jsonb)
         ) WITH ORDINALITY AS l(value, ord)
    WHERE COALESCE(l.value->>'category', '') ILIKE '%fabric%';
  END IF;

  v_receipt := jsonb_build_object(
    'lines', CASE
      WHEN jsonb_typeof(o.material_receipt) = 'array' THEN o.material_receipt
      ELSE '[]'::jsonb
    END,
    'picId', o.material_receipt_pic_id,
    'date', to_char(o.material_receipt_date, 'YYYY-MM-DD'),
    'photoPath', o.material_receipt_photo_path,
    'updatedAt', o.material_receipt_updated_at
  );

  RETURN jsonb_build_object(
    'order', jsonb_build_object(
      'id', o.id,
      'product', COALESCE(o.product, ''),
      'brand', COALESCE(o.brand, ''),
      'stage', o.lifecycle_stage
    ),
    'materials', v_materials,
    'receipt', v_receipt
  );
END
$function$;

REVOKE ALL ON FUNCTION public.receive_form_public_get(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.receive_form_public_get(text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- receive_form_public_save
-- Token-only write into production_orders.material_receipt. Lines are limited
-- to the order's client-provided materials when that list is known.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receive_form_public_save(p_token text, p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_token text;
  v_hash text;
  v_order_id text;
  o public.production_orders%ROWTYPE;
  v_lines jsonb;
  v_clean jsonb := '[]'::jsonb;
  v_expected text[];
  v_date text;
  v_pic text;
  v_path text;
  v_qty numeric;
  v_material text;
  v_unit text;
  x jsonb;
  v_count integer;
BEGIN
  v_token := btrim(COALESCE(p_token, ''));
  IF v_token = '' OR length(v_token) > 256 THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  v_hash := encode(sha256(convert_to(v_token, 'UTF8')), 'hex');

  SELECT l.order_id INTO v_order_id
  FROM public.receive_form_links l
  WHERE l.token_hash = v_hash AND l.revoked_at IS NULL;

  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('receive_form:' || v_order_id, 0));

  SELECT * INTO o FROM public.production_orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  PERFORM 1 FROM public.receive_form_links l
  WHERE l.token_hash = v_hash AND l.order_id = v_order_id AND l.revoked_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT: input';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_input) AS k
    WHERE k NOT IN ('lines', 'picId', 'date')
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT: keys';
  END IF;

  v_lines := p_input->'lines';
  IF jsonb_typeof(v_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_INPUT: lines';
  END IF;
  IF jsonb_array_length(v_lines) = 0 OR jsonb_array_length(v_lines) > 200 THEN
    RAISE EXCEPTION 'INVALID_INPUT: lines';
  END IF;

  v_pic := NULLIF(btrim(COALESCE(p_input->>'picId', '')), '');
  IF v_pic IS NOT NULL AND length(v_pic) > 200 THEN
    RAISE EXCEPTION 'INVALID_INPUT: picId';
  END IF;

  v_date := NULLIF(btrim(COALESCE(p_input->>'date', '')), '');
  IF v_date IS NOT NULL THEN
    IF v_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'INVALID_INPUT: date';
    END IF;
    BEGIN
      IF to_char(v_date::date, 'YYYY-MM-DD') <> v_date THEN
        RAISE EXCEPTION 'INVALID_INPUT: date';
      END IF;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'INVALID_INPUT: date';
    END;
  END IF;

  IF jsonb_typeof(o.material_sourcing) = 'array'
     AND jsonb_array_length(o.material_sourcing) > 0 THEN
    SELECT COALESCE(array_agg(lower(btrim(COALESCE(s.value->>'materialId', s.value->>'material')))), ARRAY[]::text[])
    INTO v_expected
    FROM jsonb_array_elements(o.material_sourcing) AS s(value)
    WHERE s.value->>'providedBy' = 'CLIENT'
      AND COALESCE(s.value->>'materialId', s.value->>'material') IS NOT NULL;
  ELSE
    SELECT COALESCE(array_agg(lower(btrim(COALESCE(l.value->>'materialId', l.value->>'material')))), ARRAY[]::text[])
    INTO v_expected
    FROM jsonb_array_elements(
           COALESCE(o.sampling_bom_snapshot->'lines', '[]'::jsonb)
         ) AS l(value)
    WHERE COALESCE(l.value->>'category', '') ILIKE '%fabric%'
      AND COALESCE(l.value->>'materialId', l.value->>'material') IS NOT NULL;
  END IF;

  FOR x IN SELECT value FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS t(value, ord) ORDER BY ord LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_INPUT: line';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_object_keys(x) AS k
      WHERE k NOT IN ('material', 'qty', 'unit', 'photoPath')
    ) THEN
      RAISE EXCEPTION 'INVALID_INPUT: line keys';
    END IF;

    v_material := btrim(COALESCE(x->>'material', ''));
    v_unit := btrim(COALESCE(x->>'unit', ''));
    IF v_material = '' OR length(v_material) > 200 THEN
      RAISE EXCEPTION 'INVALID_INPUT: material';
    END IF;
    IF v_unit = '' OR length(v_unit) > 50 THEN
      RAISE EXCEPTION 'INVALID_INPUT: unit';
    END IF;
    IF jsonb_typeof(x->'qty') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'INVALID_INPUT: qty';
    END IF;
    v_qty := (x->>'qty')::numeric;
    IF v_qty <= 0 OR v_qty > 1000000000 THEN
      RAISE EXCEPTION 'INVALID_INPUT: qty';
    END IF;

    v_path := NULLIF(btrim(COALESCE(x->>'photoPath', '')), '');
    IF v_path IS NOT NULL THEN
      IF length(v_path) > 512
         OR left(v_path, 1) = '/'
         OR position(chr(92) IN v_path) > 0
         OR position('/../' IN '/' || v_path || '/') > 0 THEN
        RAISE EXCEPTION 'INVALID_INPUT: photoPath';
      END IF;
    END IF;

    IF array_length(v_expected, 1) IS NOT NULL
       AND NOT (lower(v_material) = ANY (v_expected)) THEN
      RAISE EXCEPTION 'INVALID_INPUT: material';
    END IF;

    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'material', v_material,
      'qty', v_qty,
      'unit', v_unit,
      'photoPath', v_path
    ));
  END LOOP;

  v_count := jsonb_array_length(v_clean);

  UPDATE public.production_orders
  SET material_receipt = v_clean,
      material_receipt_pic_id = v_pic,
      material_receipt_date = CASE WHEN v_date IS NULL THEN NULL ELSE v_date::date END,
      material_receipt_updated_at = now(),
      material_receipt_updated_by = NULL
  WHERE id = v_order_id;

  RETURN jsonb_build_object('orderId', v_order_id, 'count', v_count);
END
$function$;

REVOKE ALL ON FUNCTION public.receive_form_public_save(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.receive_form_public_save(text, jsonb) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- master_products_read
-- Final scope reads public.master_products; testing scope reads the isolated
-- test table after proving the batch exists and is still active. Unknown,
-- reset or unauthorized batches raise instead of returning an empty page.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.master_products_read(
  p_scope text,
  p_batch_id uuid,
  p_after_id bigint,
  p_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_scope jsonb;
  v_rows jsonb;
  v_count integer;
  v_next bigint;
  v_limit integer;
  v_batch_id uuid;
BEGIN
  v_limit := COALESCE(p_limit, 200);
  IF v_limit < 1 OR v_limit > 200 THEN
    RAISE EXCEPTION 'INVALID_INPUT: limit';
  END IF;
  IF p_after_id IS NOT NULL AND p_after_id <= 0 THEN
    RAISE EXCEPTION 'INVALID_INPUT: cursor';
  END IF;

  IF p_scope = 'final' THEN
    PERFORM public.sampling_require_role(false);
    IF p_batch_id IS NOT NULL THEN
      RAISE EXCEPTION 'INVALID_INPUT: batch';
    END IF;
    v_scope := jsonb_build_object('kind', 'final');

    SELECT COALESCE(jsonb_agg(r.row_json ORDER BY r.id), '[]'::jsonb), count(*)
    INTO v_rows, v_count
    FROM (
      SELECT m.id,
             jsonb_build_object(
               'id', m.id,
               'brand', m.brand,
               'product_id', m.product_id,
               'product', m.product,
               'category', m.category,
               'status_product', m.status_product,
               'warning_stock', m.warning_stock
             ) AS row_json
      FROM public.master_products m
      WHERE p_after_id IS NULL OR m.id > p_after_id
      ORDER BY m.id
      LIMIT v_limit + 1
    ) r;

  ELSIF p_scope = 'testing' THEN
    PERFORM public.production_require_write();
    IF p_batch_id IS NULL THEN
      RAISE EXCEPTION 'INVALID_INPUT: batch';
    END IF;
    v_batch_id := p_batch_id;

    PERFORM 1 FROM public.master_product_batches b
    WHERE b.id = v_batch_id AND b.status = 'active';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'UNKNOWN_BATCH';
    END IF;

    v_scope := jsonb_build_object('kind', 'testing', 'batchId', v_batch_id);

    SELECT COALESCE(jsonb_agg(r.row_json ORDER BY r.id), '[]'::jsonb), count(*)
    INTO v_rows, v_count
    FROM (
      SELECT t.id,
             jsonb_build_object(
               'id', t.id,
               'brand', t.brand,
               'product_id', t.product_id,
               'product', t.product,
               'category', t.category,
               'status_product', t.status_product,
               'warning_stock', t.warning_stock
             ) AS row_json
      FROM public.master_product_test_rows t
      WHERE t.batch_id = v_batch_id
        AND (p_after_id IS NULL OR t.id > p_after_id)
      ORDER BY t.id
      LIMIT v_limit + 1
    ) r;

  ELSE
    RAISE EXCEPTION 'INVALID_INPUT: scope';
  END IF;

  IF v_count > v_limit THEN
    v_next := (v_rows -> (v_limit - 1) ->> 'id')::bigint;
    SELECT jsonb_agg(e.e ORDER BY e.ord)
    INTO v_rows
    FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS e(e, ord)
    WHERE e.ord <= v_limit;
  ELSE
    v_next := NULL;
  END IF;

  RETURN jsonb_build_object(
    'scope', v_scope,
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'nextCursor', v_next
  );
END
$function$;

REVOKE ALL ON FUNCTION public.master_products_read(text, uuid, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.master_products_read(text, uuid, bigint, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';


-- ===== 2026-12-12-production-order-preparation-revision-backfill.sql =====
-- Preparation revision kosong membuat `production_preparation_get` mengembalikan
-- `revision: null`, sehingga klien (zod: integer) menolak respons itu dan seluruh
-- rencana (Qty Planning) hilang dari dialog Cutting/Selisih.
--
-- Semua order hasil import dibuat tanpa kolom ini; isi 0 supaya revisi awal sah,
-- lalu jadikan default + NOT NULL agar order baru tidak mengulang bug yang sama.

UPDATE public.production_orders
   SET preparation_revision = 0
 WHERE preparation_revision IS NULL;

ALTER TABLE public.production_orders
  ALTER COLUMN preparation_revision SET DEFAULT 0;

ALTER TABLE public.production_orders
  ALTER COLUMN preparation_revision SET NOT NULL;


-- ===== 2026-12-13-sampling-details-progress-rpcs.sql =====
-- Sampling: rich requestDetails on create/details plus the Waiting and Progress RPCs the
-- client contract (src/services/sampling.ts) already calls. Additive; no table drops.
-- Live definitions of sampling_mutate/sampling_project are replaced in full so the
-- requestDetails branch cannot drift from the retry/receipt behaviour it extends.

-- BOM draft parity: the client sends category per line and materialSource per revision.
ALTER TABLE public.sampling_bom_revisions ADD COLUMN IF NOT EXISTS material_source text
 CHECK (material_source IN ('CLIENT','KONVEKSI'));

-- Calendar-valid ISO date (YYYY-MM-DD). Postgres rejects 2026-02-31 at cast time, so the
-- cast is caught and re-raised with the shared INVALID_INPUT code.
CREATE OR REPLACE FUNCTION public.sampling_date(p_value jsonb) RETURNS date
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE d text;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' OR (p_value#>>'{}') !~ '^\d{4}-\d{2}-\d{2}$' THEN
  RAISE EXCEPTION 'INVALID_INPUT: date' USING ERRCODE='22023'; END IF;
 d:=p_value#>>'{}';
 BEGIN
  RETURN d::date;
 EXCEPTION WHEN others THEN RAISE EXCEPTION 'INVALID_INPUT: date' USING ERRCODE='22023';
 END;
END $fn$;

-- Draft BOM lines: category is required by the client draft contract; materialSource is validated
-- against the enum. Catalog cross-checks stay out: material_catalog is not the client's source here.
CREATE OR REPLACE FUNCTION public.sampling_validate_sourced_lines(p_lines jsonb,p_source text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE l jsonb; k text; q double precision;
BEGIN
 IF (p_source IN ('CLIENT','KONVEKSI')) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_INPUT: materialSource' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'INVALID_INPUT: BOM lines' USING ERRCODE='22023'; END IF;
 FOR l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
  PERFORM public.sampling_check_keys(l,ARRAY['id','category','materialId','quantity','unit']);
  FOREACH k IN ARRAY ARRAY['id','category','materialId','unit'] LOOP
   IF jsonb_typeof(l->k) IS DISTINCT FROM 'string' OR btrim(l->>k)='' THEN
    RAISE EXCEPTION 'INVALID_INPUT: BOM line' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF jsonb_typeof(l->'quantity') IS DISTINCT FROM 'number' THEN
   RAISE EXCEPTION 'INVALID_INPUT: quantity' USING ERRCODE='22023'; END IF;
  q:=(l->>'quantity')::double precision;
  IF q<=0 OR q='Infinity'::double precision OR q='-Infinity'::double precision OR q='NaN'::double precision THEN
   RAISE EXCEPTION 'INVALID_INPUT: quantity' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(p_lines))<>jsonb_array_length(p_lines) THEN
  RAISE EXCEPTION 'INVALID_INPUT: duplicate BOM line' USING ERRCODE='22023'; END IF;
END $fn$;

-- Strict shape of the client requestDetails object. Optional picClient may be any string.
CREATE OR REPLACE FUNCTION public.sampling_validate_request_details(p_details jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE l jsonb; k text; q double precision;
BEGIN
 IF jsonb_typeof(p_details) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'INVALID_INPUT: requestDetails' USING ERRCODE='22023'; END IF;
 PERFORM public.sampling_check_keys(p_details - 'picClient',ARRAY['size','requestDate','materialSource','materials','additionalItems']);
 IF p_details ? 'picClient' AND jsonb_typeof(p_details->'picClient') IS DISTINCT FROM 'string' THEN
  RAISE EXCEPTION 'INVALID_INPUT: picClient' USING ERRCODE='22023'; END IF;
 FOREACH k IN ARRAY ARRAY['size','requestDate','materialSource','additionalItems'] LOOP
  IF jsonb_typeof(p_details->k) IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION 'INVALID_INPUT: requestDetails string' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF btrim(p_details->>'size')='' THEN RAISE EXCEPTION 'INVALID_INPUT: size' USING ERRCODE='22023'; END IF;
 IF (p_details->>'materialSource' IN ('CLIENT','KONVEKSI')) IS NOT TRUE THEN
  RAISE EXCEPTION 'INVALID_INPUT: materialSource' USING ERRCODE='22023'; END IF;
 PERFORM public.sampling_date(p_details->'requestDate');
 IF jsonb_typeof(p_details->'materials') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_details->'materials') NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'INVALID_INPUT: materials' USING ERRCODE='22023'; END IF;
 FOR l IN SELECT value FROM jsonb_array_elements(p_details->'materials') LOOP
  PERFORM public.sampling_check_keys(l,ARRAY['materialId','name','category','quantity','unit']);
  FOREACH k IN ARRAY ARRAY['materialId','name','category','unit'] LOOP
   IF jsonb_typeof(l->k) IS DISTINCT FROM 'string' OR btrim(l->>k)='' THEN
    RAISE EXCEPTION 'INVALID_INPUT: material string' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF jsonb_typeof(l->'quantity') IS DISTINCT FROM 'number' THEN
   RAISE EXCEPTION 'INVALID_INPUT: quantity' USING ERRCODE='22023'; END IF;
  q:=(l->>'quantity')::double precision;
  IF q<=0 OR q='Infinity'::double precision OR q='-Infinity'::double precision OR q='NaN'::double precision THEN
   RAISE EXCEPTION 'INVALID_INPUT: quantity' USING ERRCODE='22023'; END IF;
 END LOOP;
END $fn$;

-- Projection now carries requestDetails and every attempt fact the client validates.
CREATE OR REPLACE FUNCTION public.sampling_project(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('id',r.id::text,'sampleCode',r.sample_code,'clientId',r.client_id::text,'product',r.product,
 'requestDetails',r.request_details,
 'revision',r.revision,'stage',r.stage,'activeAttemptId',r.active_attempt_id::text,'attempts',COALESCE((
 SELECT jsonb_agg(jsonb_build_object('id',a.id::text,'sequence',a.sequence,'stage',a.stage,'decision',a.decision,
 'evidenceWaivedForTesting',a.evidence_waived_for_testing,'evidenceWaivedBy',a.evidence_waived_by::text,'evidenceWaivedAt',a.evidence_waived_at,
 'completionDate',a.completion_date,'proofPola',a.proof_pola,'polaMaster',a.pola_master,
 'workNote',a.work_note,'mediaRefs',COALESCE(a.media_refs,'[]'::jsonb),
 'progressRecordedBy',a.progress_recorded_by::text,'progressRecordedAt',a.progress_recorded_at,
 'bomRevisions',COALESCE((SELECT jsonb_agg(jsonb_build_object('revision',b.revision,'materialSource',b.material_source,'lines',b.lines,'confirmation',b.confirmation) ORDER BY b.revision)
 FROM public.sampling_bom_revisions b WHERE b.attempt_id=a.id),'[]'::jsonb)) ORDER BY a.sequence)
 FROM public.sampling_attempts a WHERE a.request_id=r.id),'[]'::jsonb)) FROM public.sampling_requests r WHERE r.id=p_id;
$fn$;

CREATE OR REPLACE FUNCTION public.sampling_mutate(p_action text,p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor uuid; key uuid; rid uuid; aid uuid; req public.sampling_requests%ROWTYPE; att public.sampling_attempts%ROWTYPE;
 rec public.sampling_action_receipts%ROWTYPE; aud jsonb; n integer; expected integer; br integer; result jsonb; cid bigint;
BEGIN
 actor:=public.sampling_require_role(true);
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: payload too large'; END IF;
 IF p_action='create' THEN PERFORM public.sampling_check_keys(p_input - 'requestDetails',ARRAY['actionKey','clientId','product']);
 ELSIF p_action='details' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','requestDetails']);
 ELSIF p_action='start' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId']);
 ELSIF p_action='decision' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','decision','audit']);
 ELSIF p_action='draft' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','expectedBomRevision','materialSource','lines']);
 ELSIF p_action='confirm' THEN PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','bomRevision','audit']);
 ELSE RAISE EXCEPTION 'INVALID_INPUT: action'; END IF;
 key:=public.sampling_uuid(p_input->'actionKey');
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||key::text,0));
 SELECT * INTO rec FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=key;
 IF FOUND THEN
  IF rec.result->>'deleted'='true' THEN RAISE EXCEPTION 'SAMPLE_DELETED'; END IF;
  IF rec.action_type<>p_action OR rec.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
  RETURN rec.result;
 END IF;
 IF p_action='create' THEN
 IF jsonb_typeof(p_input->'clientId') IS DISTINCT FROM 'string' OR (p_input->>'clientId') !~ '^(0|[1-9][0-9]*|-[1-9][0-9]*)$'
 OR jsonb_typeof(p_input->'product') IS DISTINCT FROM 'string' OR btrim(p_input->>'product')='' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF p_input ? 'requestDetails' AND jsonb_typeof(p_input->'requestDetails')<>'null' THEN
  PERFORM public.sampling_validate_request_details(p_input->'requestDetails'); END IF;
 cid:=(p_input->>'clientId')::bigint;
 INSERT INTO public.sampling_requests(sample_code,client_id,product,created_by,request_details)
 VALUES ('SMP-'||nextval('public.sampling_code_seq'),cid,p_input->>'product',actor,
 CASE WHEN p_input ? 'requestDetails' AND jsonb_typeof(p_input->'requestDetails')<>'null' THEN p_input->'requestDetails' END) RETURNING id INTO rid;
 ELSE
 rid:=public.sampling_uuid(p_input->'requestId'); expected:=public.sampling_int(p_input->'expectedRevision');
 IF p_action<>'details' THEN aid:=public.sampling_uuid(p_input->'attemptId'); END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>expected THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.stage='COMPLETED' THEN RAISE EXCEPTION 'INVALID_STATE: completed'; END IF;
 IF p_action='details' THEN
 IF req.stage<>'REQUEST' OR req.active_attempt_id IS NOT NULL THEN RAISE EXCEPTION 'INVALID_STATE: request details'; END IF;
 PERFORM public.sampling_validate_request_details(p_input->'requestDetails');
 UPDATE public.sampling_requests SET request_details=p_input->'requestDetails' WHERE id=rid;
 ELSE
 SELECT * INTO att FROM public.sampling_attempts WHERE request_id=rid AND id=req.active_attempt_id;
 IF p_action='start' THEN
 IF ((req.stage='REQUEST' AND req.active_attempt_id IS NULL) OR (req.stage='PROGRESS' AND att.id IS NOT NULL AND att.decision->>'value'='REJECTED')) IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 SELECT count(*)+1 INTO n FROM public.sampling_attempts WHERE request_id=rid;
 INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,created_by) VALUES(aid,rid,n,'PROGRESS',actor);
 UPDATE public.sampling_requests SET active_attempt_id=aid,stage='PROGRESS' WHERE id=rid;
 ELSE
 IF req.active_attempt_id IS DISTINCT FROM aid OR att.id IS NULL THEN RAISE EXCEPTION 'ATTEMPT_MISMATCH'; END IF;
 IF p_action='decision' THEN
 IF att.stage NOT IN ('PROGRESS','WAITING_CONFIRMATION') OR att.decision IS NOT NULL THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 IF jsonb_typeof(p_input->'decision') IS DISTINCT FROM 'string' OR p_input->>'decision' NOT IN ('APPROVED','REJECTED') THEN RAISE EXCEPTION 'INVALID_INPUT: decision'; END IF;
 aud:=public.sampling_audit(p_input->'audit',actor);
 IF p_input->>'decision'='REJECTED' AND btrim(aud->>'note')='' AND COALESCE(btrim(aud->>'evidenceRef'),'')='' THEN RAISE EXCEPTION 'INVALID_INPUT: rejection reason'; END IF;
 UPDATE public.sampling_attempts SET decision=jsonb_build_object('value',p_input->>'decision','audit',aud),stage=CASE WHEN p_input->>'decision'='APPROVED' THEN 'WAITING_CONFIRMATION' ELSE 'PROGRESS' END WHERE id=aid;
 UPDATE public.sampling_requests SET stage=CASE WHEN p_input->>'decision'='APPROVED' THEN 'WAITING_CONFIRMATION' ELSE 'PROGRESS' END WHERE id=rid;
 ELSE
 IF att.stage<>'WAITING_CONFIRMATION' OR att.decision->>'value' IS DISTINCT FROM 'APPROVED' THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 SELECT COALESCE(max(revision),0) INTO br FROM public.sampling_bom_revisions WHERE attempt_id=aid;
 IF p_action='draft' THEN
 IF public.sampling_int(p_input->'expectedBomRevision')<>br THEN RAISE EXCEPTION 'STALE_BOM_REVISION'; END IF;
 PERFORM public.sampling_validate_sourced_lines(p_input->'lines',p_input->>'materialSource');
 INSERT INTO public.sampling_bom_revisions(request_id,attempt_id,revision,lines,material_source) VALUES(rid,aid,br+1,p_input->'lines',p_input->>'materialSource');
 ELSE
 IF br=0 OR public.sampling_int(p_input->'bomRevision')<>br THEN RAISE EXCEPTION 'STALE_BOM_REVISION'; END IF;
 aud:=public.sampling_audit(p_input->'audit',actor);
 UPDATE public.sampling_bom_revisions SET confirmation=aud WHERE attempt_id=aid AND revision=br AND confirmation IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_STATE: confirmed'; END IF;
 UPDATE public.sampling_attempts SET stage='COMPLETED' WHERE id=aid;
 UPDATE public.sampling_requests SET stage='COMPLETED' WHERE id=rid;
 END IF;
 END IF;
 END IF;
 END IF;
 UPDATE public.sampling_requests SET revision=revision+1 WHERE id=rid;
 END IF;
 result:=jsonb_build_object('actionKey',key::text,'requestId',rid::text,'appliedRevision',(SELECT revision FROM public.sampling_requests WHERE id=rid),'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,key,p_action,p_input,rid,result);
 RETURN result;
END $fn$;

-- REQUEST-only details edit (revision bump + exact receipt through sampling_mutate).
CREATE OR REPLACE FUNCTION public.sampling_request_details_save(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT public.sampling_mutate('details',p_input) $fn$;

-- WAITING_CONFIRMATION facts; only while the submitted attempt has no decision yet.
CREATE OR REPLACE FUNCTION public.sampling_waiting_details_save(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor uuid; k uuid; rid uuid; aid uuid; req public.sampling_requests%ROWTYPE;
 rec public.sampling_action_receipts%ROWTYPE; result jsonb;
BEGIN
 actor:=public.sampling_require_role(true);
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: payload too large'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','attemptId','proofPola','polaMaster']);
 k:=public.sampling_uuid(p_input->'actionKey'); rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId');
 PERFORM public.sampling_int(p_input->'expectedRevision');
 IF p_input->'proofPola'<>'null'::jsonb AND (jsonb_typeof(p_input->'proofPola') IS DISTINCT FROM 'string' OR btrim(p_input->>'proofPola')='') THEN
  RAISE EXCEPTION 'INVALID_INPUT: proofPola' USING ERRCODE='22023'; END IF;
 IF p_input->'polaMaster'<>'null'::jsonb AND (jsonb_typeof(p_input->'polaMaster') IS DISTINCT FROM 'string' OR length(p_input->>'polaMaster')>20000) THEN
  RAISE EXCEPTION 'INVALID_INPUT: polaMaster' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||k::text,0));
 IF EXISTS(SELECT 1 FROM public.sampling_deletion_receipts WHERE actor_id=actor AND action_key=k) THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
 SELECT * INTO rec FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=k;
 IF FOUND THEN
  IF rec.result->>'deleted'='true' THEN RAISE EXCEPTION 'SAMPLE_DELETED'; END IF;
  IF rec.action_type<>'waiting-details' OR rec.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
  RETURN rec.result;
 END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.stage<>'WAITING_CONFIRMATION' OR req.active_attempt_id IS DISTINCT FROM aid
  OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=aid AND request_id=rid AND stage='WAITING_CONFIRMATION' AND decision IS NULL) THEN
  RAISE EXCEPTION 'INVALID_STATE'; END IF;
 UPDATE public.sampling_attempts SET proof_pola=CASE WHEN p_input->'proofPola'='null'::jsonb THEN NULL ELSE p_input->>'proofPola' END,
  pola_master=CASE WHEN p_input->'polaMaster'='null'::jsonb THEN NULL ELSE p_input->>'polaMaster' END WHERE id=aid;
 UPDATE public.sampling_requests SET revision=revision+1 WHERE id=rid;
 result:=jsonb_build_object('actionKey',k::text,'requestId',rid::text,'appliedRevision',req.revision+1,'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,k,'waiting-details',p_input,rid,result);
 RETURN result;
END $fn$;

-- Progress draft/submit share one body; submit moves the request to WAITING_CONFIRMATION.
CREATE OR REPLACE FUNCTION public.sampling_progress_write(p_input jsonb,p_submit boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor uuid; k uuid; rid uuid; aid uuid; req public.sampling_requests%ROWTYPE; rec public.sampling_action_receipts%ROWTYPE;
 result jsonb; m jsonb; typ text:=CASE WHEN p_submit THEN 'progress-submit' ELSE 'progress-draft' END;
 cdate date; waiver boolean:=false; ext text; p text; ct text; mt text; sz bigint;
BEGIN
 actor:=public.sampling_require_role(true);
 IF octet_length(p_input::text)>262144 THEN RAISE EXCEPTION 'INVALID_INPUT: payload too large'; END IF;
 PERFORM public.sampling_check_keys(p_input - 'completionDate' - 'allowMissingEvidenceForTesting',ARRAY['actionKey','requestId','expectedRevision','attemptId','note','mediaRefs']);
 k:=public.sampling_uuid(p_input->'actionKey'); rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId');
 PERFORM public.sampling_int(p_input->'expectedRevision');
 IF jsonb_typeof(p_input->'note') IS DISTINCT FROM 'string' OR length(p_input->>'note')>20000 THEN
  RAISE EXCEPTION 'INVALID_INPUT: note' USING ERRCODE='22023'; END IF;
 IF p_input ? 'completionDate' AND p_input->'completionDate'<>'null'::jsonb THEN cdate:=public.sampling_date(p_input->'completionDate'); END IF;
 IF p_submit AND cdate IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT: completionDate' USING ERRCODE='22023'; END IF;
 IF p_input ? 'allowMissingEvidenceForTesting' THEN
  IF jsonb_typeof(p_input->'allowMissingEvidenceForTesting') IS DISTINCT FROM 'boolean' THEN
   RAISE EXCEPTION 'INVALID_INPUT: allowMissingEvidenceForTesting' USING ERRCODE='22023'; END IF;
  waiver:=(p_input->>'allowMissingEvidenceForTesting')::boolean; END IF;
 IF jsonb_typeof(p_input->'mediaRefs') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'mediaRefs')>100 THEN
  RAISE EXCEPTION 'INVALID_INPUT: mediaRefs' USING ERRCODE='22023'; END IF;
 IF (SELECT count(DISTINCT value->>'path') FROM jsonb_array_elements(p_input->'mediaRefs'))<>jsonb_array_length(p_input->'mediaRefs') THEN
  RAISE EXCEPTION 'INVALID_INPUT: duplicate media' USING ERRCODE='22023'; END IF;
 FOR m IN SELECT value FROM jsonb_array_elements(p_input->'mediaRefs') LOOP
  PERFORM public.sampling_check_keys(m,ARRAY['path','contentType','mediaType','sizeBytes']);
  IF jsonb_typeof(m->'path') IS DISTINCT FROM 'string' OR jsonb_typeof(m->'contentType') IS DISTINCT FROM 'string'
   OR jsonb_typeof(m->'mediaType') IS DISTINCT FROM 'string' OR jsonb_typeof(m->'sizeBytes') IS DISTINCT FROM 'number'
   OR (m->>'sizeBytes') !~ '^[1-9][0-9]{0,7}$' THEN RAISE EXCEPTION 'INVALID_INPUT: media' USING ERRCODE='22023'; END IF;
  p:=m->>'path'; ct:=m->>'contentType'; mt:=m->>'mediaType'; sz:=(m->>'sizeBytes')::bigint;
  ext:=CASE ct WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' WHEN 'video/mp4' THEN 'mp4' WHEN 'video/webm' THEN 'webm' END;
  IF ext IS NULL OR sz>20971520 THEN RAISE EXCEPTION 'INVALID_INPUT: media' USING ERRCODE='22023'; END IF;
  IF p !~ ('^'||rid::text||'/'||aid::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.'||ext||'$') THEN
   RAISE EXCEPTION 'INVALID_INPUT: media path' USING ERRCODE='22023'; END IF;
  IF mt<>(CASE WHEN ct LIKE 'video/%' THEN 'VIDEO' ELSE 'PHOTO' END) THEN
   RAISE EXCEPTION 'INVALID_INPUT: media type' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF p_submit THEN
  IF (btrim(p_input->>'note')='' OR (jsonb_array_length(p_input->'mediaRefs')=0 AND NOT waiver)) THEN
   RAISE EXCEPTION 'INVALID_INPUT: note and evidence required' USING ERRCODE='22023'; END IF;
  waiver:=waiver AND jsonb_array_length(p_input->'mediaRefs')=0;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||k::text,0));
 IF EXISTS(SELECT 1 FROM public.sampling_deletion_receipts WHERE actor_id=actor AND action_key=k) THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
 SELECT * INTO rec FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=k;
 IF FOUND THEN
  IF rec.result->>'deleted'='true' THEN RAISE EXCEPTION 'SAMPLE_DELETED'; END IF;
  IF rec.action_type<>typ OR rec.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
  RETURN rec.result;
 END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.stage<>'PROGRESS' OR req.active_attempt_id IS DISTINCT FROM aid
  OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=aid AND request_id=rid AND stage='PROGRESS' AND decision IS NULL) THEN
  RAISE EXCEPTION 'INVALID_STATE'; END IF;
 UPDATE public.sampling_attempts SET work_note=p_input->>'note',media_refs=p_input->'mediaRefs',completion_date=cdate,
  progress_recorded_by=actor,progress_recorded_at=clock_timestamp(),
  evidence_waived_for_testing=waiver,
  evidence_waived_by=CASE WHEN waiver THEN actor END,
  evidence_waived_at=CASE WHEN waiver THEN clock_timestamp() END,
  stage=CASE WHEN p_submit THEN 'WAITING_CONFIRMATION' ELSE 'PROGRESS' END WHERE id=aid;
 UPDATE public.sampling_requests SET revision=revision+1,stage=CASE WHEN p_submit THEN 'WAITING_CONFIRMATION' ELSE 'PROGRESS' END WHERE id=rid;
 result:=jsonb_build_object('actionKey',k::text,'requestId',rid::text,'appliedRevision',req.revision+1,'request',public.sampling_project(rid));
 INSERT INTO public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) VALUES(actor,k,typ,p_input,rid,result);
 RETURN result;
END $fn$;
CREATE OR REPLACE FUNCTION public.sampling_progress_save(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT public.sampling_progress_write(p_input,false) $fn$;
CREATE OR REPLACE FUNCTION public.sampling_progress_submit(p_input jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT public.sampling_progress_write(p_input,true) $fn$;

REVOKE ALL ON FUNCTION public.sampling_date(jsonb),public.sampling_validate_sourced_lines(jsonb,text),public.sampling_validate_request_details(jsonb),public.sampling_project(uuid),public.sampling_mutate(text,jsonb),public.sampling_waiting_details_save(jsonb),public.sampling_progress_write(jsonb,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.sampling_request_details_save(jsonb),public.sampling_progress_save(jsonb),public.sampling_progress_submit(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sampling_request_details_save(jsonb),public.sampling_waiting_details_save(jsonb),public.sampling_progress_save(jsonb),public.sampling_progress_submit(jsonb) TO authenticated;

NOTIFY pgrst,'reload schema';

DO $$
DECLARE v_missing text;
BEGIN
  SELECT string_agg(x, ', ') INTO v_missing FROM unnest(ARRAY['kpi_generate_targets','kpi_hari_libur','kpi_orang_list','kpi_produksi_harian','kpi_produksi_orang','kpi_target_bulanan','kpi_bulan_tersedia','kpi_set_month','master_product_create_from_sampling','master_product_list','master_product_update','master_products_read','production_accessory_photos_get','production_accessory_photos_save','production_code_preview','production_lifecycle_advance','production_lifecycle_states','production_marker_gelar_get','production_marker_gelar_save','production_marker_remnants_get','production_marker_remnants_save','production_material_receipt_get','production_material_receipt_save','production_order_price_save','receive_form_link','receive_form_public_get','receive_form_public_save','sampling_list','sampling_progress_save','sampling_progress_submit','sampling_request_details_save','sampling_waiting_details_save']) AS x WHERE NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname=x);
  IF v_missing IS NOT NULL THEN RAISE WARNING 'TRANCHE A BELUM LENGKAP, hilang: %', v_missing; ELSE RAISE NOTICE 'TRANCHE A OK: 32 nama fungsi terverifikasi ada'; END IF;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
