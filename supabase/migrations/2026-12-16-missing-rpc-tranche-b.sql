-- Tranche B — missing RPCs terblokir (rencana deleg_f80e3524 Bagian 5).
-- Definisi efektif diambil dengan pg_get_functiondef dari DB lokal lean
-- konveksi-postgres-test (db konveksi_local), KECUALI sampling_media_reserve/
-- sampling_media_verify yang tidak ada di lokal: diambil dari repo
-- 2026-11-13-sampling-verified-media.sql (+ blok DO verifier-lock dari
-- 2026-11-13-sampling-verifier-lock.sql, diterapkan sebagai DO verbatim di bawah).
-- kpi_bulan_tersedia TIDAK di sini: sudah termasuk tranche A (fase3).
-- sampling_request_details_save TIDAK di sini: sudah termasuk tranche A.
-- TIDAK ada CREATE TABLE/TRIGGER/POLICY: semua tabel yang direferensikan
-- (sampling_*, staff_*, kpi_*, material_catalog, sample_order_actions,
-- deletion_cleanup_jobs, deleted_business_references, sampling_media_objects)
-- sudah terverifikasi ada di live via pg_tables, jadi cukup direferensikan fungsi.
-- Guard trigger dari file sumber lama (permanent_delete_*, kpi_capture_price,
-- staff_expense_*, sample_*_guard) TIDAK dipasang: definisi efektif lokal tidak
-- memasangnya (terverifikasi pg_trigger lokal = live untuk tabel-tabel itu).
-- Helper live yang sudah ada (sampling_check_keys, sampling_require_role,
-- production_preparation_get, next_production_code, production_color_abbreviation,
-- production_order_has_progress, production_order_price_is_complete) TIDAK
-- dibuat ulang. production_preparation_get live berbeda dari lokal hanya pada
-- plannedQuantity (NULLIF 0) — dibiarkan versi live.
-- order_entry_save_with_sample disertakan karena order_entry_save_sample_once
-- memanggilnya; ia memanggil order_entry_save/order_entry_get LIVE apa adanya.
-- Definisi order_entry_save/order_entry_get/order_entry_list/
-- pull_production_order_to_konveksi TIDAK disertakan di file ini.
-- Beberapa helper tumpang-tindih dengan tranche A (kpi_can_view_team,
-- kpi_person_entries, kpi_produksi_harian, sampling_date, sampling_mutate,
-- sampling_project, sampling_validate_*): CREATE OR REPLACE idempoten.
-- Catatan: patch DO di ekor 2026-11-13-sampling-verified-media.sql (cleanup
-- jobs pada sampling_request_delete/permanent_delete_file_referenced) TIDAK
-- diterapkan karena definisi efektif lokal tidak memuatnya.

BEGIN;

-- ===== helper & RPC tranche B (urutan topo-dependensi) =====

-- is_finance()
CREATE OR REPLACE FUNCTION public.is_finance()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'finance'
  )
$function$;

-- is_owner()
CREATE OR REPLACE FUNCTION public.is_owner()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'owner'
  )
$function$;

-- kpi_can_view_team()
CREATE OR REPLACE FUNCTION public.kpi_can_view_team()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('owner','finance')
  )
$function$;

-- kpi_delete_blockers_before_benefit(p_rows jsonb)
CREATE OR REPLACE FUNCTION public.kpi_delete_blockers_before_benefit(p_rows jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;

-- kpi_delete_blockers(p_rows jsonb)
CREATE OR REPLACE FUNCTION public.kpi_delete_blockers(p_rows jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT public.kpi_delete_blockers_before_benefit(p_rows)
 ||coalesce((SELECT jsonb_agg('Pembayaran benefit terhubung Expense #'||(x->>'id')||'. Batalkan melalui Target Jahit > Benefit, bukan hapus permanen.') FROM jsonb_array_elements(coalesce(p_rows->'expense_entries','[]')) x WHERE x->>'benefit_payment_id' IS NOT NULL),'[]')
 ||coalesce((SELECT jsonb_agg('Gaji bulan '||to_char(b.bulan,'YYYY-MM')||' sudah final. Owner harus membuka kunci.') FROM public.bulan_status b WHERE b.status='final' AND EXISTS(SELECT FROM jsonb_array_elements(coalesce(p_rows->'expense_entries','[]')) x WHERE x->>'staff_id' IS NOT NULL AND x->>'sub_category_name'='SALARY' AND date_trunc('month',(x->>'entry_date')::date)::date=b.bulan)),'[]')
$function$;

-- kpi_person_entries(p_dari date, p_sampai date, p_orang_id integer)
CREATE OR REPLACE FUNCTION public.kpi_person_entries(p_dari date, p_sampai date, p_orang_id integer)
 RETURNS TABLE(entry_id text, tanggal date, divisi text, orang_id integer, orang_nama text, pcs numeric, work_order_id text, work_code text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
END $function$;

-- kpi_resolve_rate(p_order text, p_date date, p_divisi text)
CREATE OR REPLACE FUNCTION public.kpi_resolve_rate(p_order text, p_date date, p_divisi text)
 RETURNS TABLE(tarif numeric, provenance text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH chosen AS (
 SELECT v.components,'dated'::text AS source FROM public.kpi_price_versions v WHERE v.order_id=p_order AND v.effective_from<=p_date ORDER BY v.effective_from DESC LIMIT 1
 ), source AS (
 SELECT * FROM chosen UNION ALL SELECT b.components,'baseline_unverified' FROM public.kpi_price_baselines b WHERE b.order_id=p_order AND NOT EXISTS(SELECT FROM chosen)
 ), amounts AS (
 SELECT s.source,max((x->>'value')::numeric) FILTER(WHERE x->>'key'='jahit') AS jahit,
 max((x->>'value')::numeric) FILTER(WHERE x->>'key'='obras') AS obras,
 max((x->>'value')::numeric) FILTER(WHERE x->>'key'='finishing') AS finishing
 FROM source s CROSS JOIN LATERAL jsonb_array_elements(s.components) x GROUP BY s.source
 ) SELECT CASE WHEN p_divisi='finishing' THEN a.finishing ELSE a.jahit+a.obras END, a.source FROM amounts a
$function$;

-- kpi_legacy_pribadi(p_dari date, p_sampai date, p_orang_id integer)
CREATE OR REPLACE FUNCTION public.kpi_legacy_pribadi(p_dari date, p_sampai date, p_orang_id integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT EXISTS(SELECT FROM public.kpi_person_entries(p_dari,p_sampai,p_orang_id) e JOIN public.work_orders w ON w.id=e.work_order_id JOIN LATERAL public.kpi_resolve_rate(w.source_order_id,e.tanggal,e.divisi) r ON true WHERE r.provenance='baseline_unverified')
$function$;

-- kpi_produksi_harian(p_dari date, p_sampai date, p_orang_id integer)
CREATE OR REPLACE FUNCTION public.kpi_produksi_harian(p_dari date, p_sampai date, p_orang_id integer DEFAULT NULL::integer)
 RETURNS TABLE(tanggal date, divisi text, orang_id integer, orang_nama text, pcs numeric, work_order_id text, work_code text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;

-- kpi_write_gate()
CREATE OR REPLACE FUNCTION public.kpi_write_gate()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'KPI_ISOLATION_RETRY' USING ERRCODE='40001';END IF;
 IF NOT pg_try_advisory_xact_lock(626019,6) THEN RAISE EXCEPTION 'KPI_WRITE_BUSY_RETRY' USING ERRCODE='40001';END IF;
END $function$;

-- kpi_save_price_version(p_order text, p_from date, p_components jsonb, p_reason text, p_id uuid, p_revision integer)
CREATE OR REPLACE FUNCTION public.kpi_save_price_version(p_order text, p_from date, p_components jsonb, p_reason text, p_id uuid DEFAULT NULL::uuid, p_revision integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id uuid; n integer; total numeric;
BEGIN
 PERFORM public.kpi_write_gate();
 IF auth.uid() IS NULL OR NOT public.kpi_can_view_team() THEN RAISE EXCEPTION 'KPI_FORBIDDEN' USING ERRCODE='42501';END IF;
 IF p_from IS NULL OR length(btrim(coalesce(p_reason,'')))<3 OR jsonb_typeof(p_components)<>'array' THEN RAISE EXCEPTION 'Tanggal, komponen dan alasan wajib diisi.' USING ERRCODE='22023';END IF;
 SELECT count(DISTINCT x->>'key'),sum((x->>'value')::numeric) INTO n,total FROM jsonb_array_elements(p_components) x;
 IF n<>8 OR jsonb_array_length(p_components)<>8 OR EXISTS(SELECT FROM jsonb_array_elements(p_components) x WHERE x->>'key' NOT IN('potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing') OR x->>'value' IS NULL OR (x->>'value')::numeric<0 OR (x->>'value')::numeric<>trunc((x->>'value')::numeric)) OR total<=0 THEN RAISE EXCEPTION 'Delapan komponen harga nonnegatif wajib lengkap.' USING ERRCODE='22023';END IF;
 IF NOT EXISTS(SELECT FROM public.kpi_price_baselines WHERE order_id=p_order) THEN RAISE EXCEPTION 'Baseline harga order belum tersedia.';END IF;
 PERFORM set_config('kpi.audit_reason',p_reason,true);
 IF p_id IS NULL THEN
 INSERT INTO public.kpi_price_versions(order_id,effective_from,components,actor,reason) VALUES(p_order,p_from,p_components,auth.uid(),p_reason) RETURNING id INTO v_id;
 ELSE
 UPDATE public.kpi_price_versions SET effective_from=p_from,components=p_components,actor=auth.uid(),reason=p_reason,revision=revision+1,recorded_at=now()
 WHERE id=p_id AND order_id=p_order AND revision=p_revision RETURNING id INTO v_id;
 IF v_id IS NULL THEN RAISE EXCEPTION 'KPI_STALE_REVISION' USING ERRCODE='40001';END IF;
 END IF;
 RETURN v_id;
END $function$;

-- kpi_save_setting(p_kind text, p_data jsonb, p_reason text)
CREATE OR REPLACE FUNCTION public.kpi_save_setting(p_kind text, p_data jsonb, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_name text;v_position text;v_id integer;v_month date;v_value numeric;
BEGIN
 PERFORM public.kpi_write_gate();
 IF auth.uid() IS NULL OR NOT public.kpi_can_view_team() THEN RAISE EXCEPTION 'KPI_FORBIDDEN' USING ERRCODE='42501';END IF;
 IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'Alasan wajib diisi.' USING ERRCODE='22023';END IF;
 PERFORM set_config('kpi.audit_reason',p_reason,true);
 IF p_kind='target' THEN
 v_month:=(p_data->>'bulan')::date;v_value:=(p_data->>'value')::numeric;
 IF v_month<>date_trunc('month',v_month)::date OR v_value<0 OR v_value IS NULL OR v_value<>trunc(v_value) THEN RAISE EXCEPTION 'Target pcs/bulan tidak valid.' USING ERRCODE='22023';END IF;
 SELECT pic_penjahit,posisi INTO v_name,v_position FROM public.register_penjahit WHERE id=(p_data->>'orangId')::integer;
 IF v_name IS NULL THEN RAISE EXCEPTION 'Karyawan tidak ditemukan.';END IF;
 INSERT INTO public.target_jahit("bulanTahun",nama,posisi,target_monthly) VALUES(to_char(v_month,'YYYY-MM'),v_name,v_position,v_value)
 ON CONFLICT("bulanTahun",nama) DO UPDATE SET target_monthly=EXCLUDED.target_monthly;
 ELSIF p_kind='cost' THEN
 v_month:=(p_data->>'bulan')::date;v_value:=(p_data->>'value')::numeric;
 IF v_month IS NULL OR v_month<>date_trunc('month',v_month)::date OR v_value IS NULL OR v_value<0 THEN RAISE EXCEPTION 'Target biaya tidak valid.' USING ERRCODE='22023';END IF;
 INSERT INTO public.target_biaya(divisi,bulan,target_per_pcs,dibuat_oleh) VALUES(p_data->>'divisi',v_month,v_value,auth.uid())
 ON CONFLICT(divisi,bulan) DO UPDATE SET target_per_pcs=EXCLUDED.target_per_pcs,diubah_pada=now();
 ELSIF p_kind='holiday' THEN
 IF nullif(btrim(p_data->>'tanggal'),'') IS NULL OR nullif(btrim(p_data->>'keterangan'),'') IS NULL THEN RAISE EXCEPTION 'Tanggal dan keterangan wajib diisi.';END IF;
 IF p_data->>'id' IS NULL THEN
 IF EXISTS(SELECT FROM public.daftar_libur WHERE tanggal=(p_data->>'tanggal')::date) THEN RAISE EXCEPTION 'Tanggal libur sudah ada.' USING ERRCODE='23505';END IF;
 INSERT INTO public.daftar_libur(tanggal,keterangan,is_national) VALUES((p_data->>'tanggal')::date,p_data->>'keterangan',false);
 ELSE
 UPDATE public.daftar_libur SET tanggal=(p_data->>'tanggal')::date,keterangan=p_data->>'keterangan' WHERE id=(p_data->>'id')::integer RETURNING id INTO v_id;
 IF v_id IS NULL THEN RAISE EXCEPTION 'Libur tidak ditemukan.';END IF;
 END IF;
 ELSE RAISE EXCEPTION 'Jenis pengaturan tidak dikenal.' USING ERRCODE='22023';END IF;
END $function$;

-- kpi_tarif_entries(p_dari date, p_sampai date, p_orang_id integer)
CREATE OR REPLACE FUNCTION public.kpi_tarif_entries(p_dari date, p_sampai date, p_orang_id integer DEFAULT NULL::integer)
 RETURNS TABLE(tanggal date, divisi text, orang_id integer, orang_nama text, pcs numeric, work_order_id text, work_code text, tarif numeric, provenance text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF auth.uid() IS NULL OR NOT public.kpi_can_view_team() THEN RAISE EXCEPTION 'KPI_FORBIDDEN' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT e.tanggal,e.divisi,e.orang_id,e.orang_nama,e.pcs,e.work_order_id,e.work_code,r.tarif,r.provenance
 FROM public.kpi_produksi_harian(p_dari,p_sampai,p_orang_id) e LEFT JOIN public.work_orders w ON w.id=e.work_order_id LEFT JOIN LATERAL public.kpi_resolve_rate(w.source_order_id,e.tanggal,e.divisi) r ON true
 WHERE p_orang_id IS NULL OR EXISTS(SELECT FROM public.register_penjahit o WHERE o.id=e.orang_id AND e.divisi=CASE WHEN lower(o.posisi)='finishing' THEN 'finishing' ELSE 'penjahit' END)
 ORDER BY e.tanggal,e.divisi,e.orang_nama,e.work_order_id;
END $function$;

-- kpi_upah_pribadi(p_dari date, p_sampai date, p_orang_id integer)
CREATE OR REPLACE FUNCTION public.kpi_upah_pribadi(p_dari date, p_sampai date, p_orang_id integer)
 RETURNS TABLE(bulan text, pcs_total numeric, pcs_bertarif numeric, estimasi numeric, entry_tanpa_tarif bigint, pcs_tanpa_tarif numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH scoped AS (SELECT e.tanggal,greatest(e.pcs,0) AS pcs,r.tarif FROM public.kpi_person_entries(p_dari,p_sampai,p_orang_id) e LEFT JOIN public.work_orders w ON w.id=e.work_order_id LEFT JOIN LATERAL public.kpi_resolve_rate(w.source_order_id,e.tanggal,e.divisi) r ON true)
 SELECT to_char(s.tanggal,'YYYY-MM'),sum(s.pcs),coalesce(sum(s.pcs) FILTER(WHERE s.tarif IS NOT NULL),0),sum(s.pcs*s.tarif) FILTER(WHERE s.tarif IS NOT NULL),count(*) FILTER(WHERE s.tarif IS NULL),coalesce(sum(s.pcs) FILTER(WHERE s.tarif IS NULL),0)
 FROM scoped s GROUP BY to_char(s.tanggal,'YYYY-MM') ORDER BY 1
$function$;

-- material_catalog_project(p_id uuid)
CREATE OR REPLACE FUNCTION public.material_catalog_project(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT jsonb_build_object('id',id::text,'materialId',material_id,'name',name,'category',category,'unit',unit,'active',active,'revision',revision) FROM public.material_catalog WHERE id=p_id;
$function$;

-- material_catalog_list(p_input jsonb)
CREATE OR REPLACE FUNCTION public.material_catalog_list(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 PERFORM public.sampling_require_role(false);
 PERFORM public.sampling_check_keys(p_input,ARRAY['includeInactive']);
 IF jsonb_typeof(p_input->'includeInactive') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 RETURN (SELECT COALESCE(jsonb_agg(public.material_catalog_project(id) ORDER BY material_id),'[]'::jsonb) FROM public.material_catalog WHERE active OR (p_input->>'includeInactive')::boolean);
END $function$;

-- sampling_int(p_value jsonb)
CREATE OR REPLACE FUNCTION public.sampling_int(p_value jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'number' OR (p_value#>>'{}') !~ '^[0-9]+$' THEN
 RAISE EXCEPTION 'INVALID_INPUT: integer' USING ERRCODE='22023'; END IF;
 RETURN (p_value#>>'{}')::integer;
END $function$;

-- sampling_uuid(p_value jsonb)
CREATE OR REPLACE FUNCTION public.sampling_uuid(p_value jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' OR (p_value#>>'{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
 RAISE EXCEPTION 'INVALID_INPUT: uuid' USING ERRCODE='22023'; END IF;
 RETURN (p_value#>>'{}')::uuid;
END $function$;

-- material_catalog_save(p_input jsonb)
CREATE OR REPLACE FUNCTION public.material_catalog_save(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid; mid uuid; existing public.material_catalog%ROWTYPE; k text;
BEGIN
 actor:=public.sampling_require_role(false);
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN ('owner','inventory','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['id','expectedRevision','materialId','name','category','unit','active']);
 FOREACH k IN ARRAY ARRAY['materialId','name','category','unit'] LOOP
  IF jsonb_typeof(p_input->k) IS DISTINCT FROM 'string' OR btrim(p_input->>k)='' OR length(p_input->>k)>500 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 END LOOP;
 IF p_input->>'materialId' IS DISTINCT FROM btrim(p_input->>'materialId') OR jsonb_typeof(p_input->'active') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF p_input->'id'='null'::jsonb THEN
  IF p_input->'expectedRevision' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  INSERT INTO public.material_catalog(material_id,name,category,unit,active) VALUES(p_input->>'materialId',btrim(p_input->>'name'),btrim(p_input->>'category'),btrim(p_input->>'unit'),(p_input->>'active')::boolean) RETURNING id INTO mid;
 ELSE
  mid:=public.sampling_uuid(p_input->'id');
  SELECT * INTO existing FROM public.material_catalog WHERE id=mid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF existing.revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
  IF existing.material_id IS DISTINCT FROM p_input->>'materialId' THEN RAISE EXCEPTION 'MATERIAL_ID_IMMUTABLE'; END IF;
  UPDATE public.material_catalog SET name=btrim(p_input->>'name'),category=btrim(p_input->>'category'),unit=btrim(p_input->>'unit'),active=(p_input->>'active')::boolean,revision=revision+1 WHERE id=mid;
 END IF;
 RETURN public.material_catalog_project(mid);
END $function$;

-- order_entry_sample_action_get(p_input jsonb)
CREATE OR REPLACE FUNCTION public.order_entry_sample_action_get(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid; detail jsonb;
BEGIN
 actor:=public.sampling_require_role(false);
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey']);
 SELECT result INTO detail FROM public.sample_order_actions
 WHERE actor_id=actor AND action_key=public.sampling_uuid(p_input->'actionKey');
 RETURN detail;
END $function$;

-- order_entry_save_with_sample(p_input jsonb)
CREATE OR REPLACE FUNCTION public.order_entry_save_with_sample(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid; s public.sampling_requests%ROWTYPE; a public.sampling_attempts%ROWTYPE; b public.sampling_bom_revisions%ROWTYPE; detail jsonb; o jsonb; sel jsonb; existing public.production_orders%ROWTYPE; x jsonb; oid text; snap jsonb; name text;
BEGIN
 actor:=public.sampling_require_role(true); PERFORM public.sampling_check_keys(p_input,ARRAY['order','selection']); o:=p_input->'order'; sel:=p_input->'selection';
 PERFORM public.sampling_check_keys(o,ARRAY['id','productionCode','clientProductionCode','productId','product','brand','variations','components']);
 PERFORM public.sampling_check_keys(sel,ARRAY['clientId','requestId','attemptId','bomRevision']);
 SELECT * INTO s FROM public.sampling_requests WHERE id=public.sampling_uuid(sel->'requestId') FOR SHARE;
 IF NOT FOUND OR s.client_id::text IS DISTINCT FROM sel->>'clientId' OR s.stage<>'COMPLETED' OR s.active_attempt_id IS DISTINCT FROM public.sampling_uuid(sel->'attemptId') THEN RAISE EXCEPTION 'INELIGIBLE_SAMPLE'; END IF;
 SELECT * INTO a FROM public.sampling_attempts WHERE id=s.active_attempt_id AND request_id=s.id;
 SELECT * INTO b FROM public.sampling_bom_revisions WHERE attempt_id=a.id ORDER BY revision DESC LIMIT 1;
 IF a.decision->>'value' IS DISTINCT FROM 'APPROVED' OR a.stage<>'COMPLETED' OR b.confirmation IS NULL OR b.revision IS DISTINCT FROM public.sampling_int(sel->'bomRevision') THEN RAISE EXCEPTION 'INELIGIBLE_SAMPLE'; END IF;
 SELECT nama_client INTO name FROM public.register_client WHERE id=s.client_id;
 IF o->>'brand' IS DISTINCT FROM name OR o->>'product' IS DISTINCT FROM s.product THEN RAISE EXCEPTION 'SAMPLE_IDENTITY_MISMATCH'; END IF;
 oid:=o->>'id';
 IF oid IS NOT NULL THEN SELECT * INTO existing FROM public.production_orders WHERE id=oid FOR UPDATE;
 IF FOUND AND existing.sampling_bom_snapshot IS NOT NULL AND existing.sampling_bom_snapshot->'source' IS DISTINCT FROM sel THEN RAISE EXCEPTION 'SNAPSHOT_IMMUTABLE'; END IF; END IF;
 IF jsonb_typeof(o->'variations') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_INPUT: variations'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(o->'variations') LOOP
 IF public.sampling_int(x->'plannedQuantity')<1 THEN RAISE EXCEPTION 'INVALID_INPUT: positive planned quantity'; END IF;
 END LOOP;
 detail:=public.order_entry_save(oid,o->>'productionCode',o->>'clientProductionCode',o->>'productId',o->>'product',o->>'brand',o->'variations',o->'components',actor::text);
 oid:=detail->>'id';
 snap:=jsonb_build_object('source',sel,'sampleCode',s.sample_code,'requestRevision',s.revision,'lines',b.lines,'confirmation',b.confirmation);
 UPDATE public.production_orders SET sampling_bom_snapshot=COALESCE(sampling_bom_snapshot,snap) WHERE id=oid;
 UPDATE public.production_order_variations v SET planned_quantity=(x.value->>'plannedQuantity')::integer FROM jsonb_array_elements(o->'variations') x(value)
 WHERE v.production_order_id=oid AND lower(btrim(v.color))=lower(btrim(x.value->>'color')) AND lower(btrim(v.size))=lower(btrim(x.value->>'size'));
 RETURN public.order_entry_get(oid);
END $function$;

-- order_entry_save_sample_once(p_input jsonb)
CREATE OR REPLACE FUNCTION public.order_entry_save_sample_once(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid; key uuid; receipt public.sample_order_actions%ROWTYPE; detail jsonb;
BEGIN
 actor:=public.sampling_require_role(true);
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','order','selection']);
 key:=public.sampling_uuid(p_input->'actionKey');
 PERFORM pg_advisory_xact_lock(hashtextextended('sample-order:'||actor::text||key::text,0));
 SELECT * INTO receipt FROM public.sample_order_actions WHERE actor_id=actor AND action_key=key;
 IF FOUND THEN
 IF receipt.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
 RETURN receipt.result;
 END IF;
 detail:=public.order_entry_save_with_sample(p_input-'actionKey');
 INSERT INTO public.sample_order_actions(actor_id,action_key,input,order_id,result)
 VALUES(actor,key,p_input,detail->>'id',detail);
 RETURN detail;
END $function$;

-- order_entry_set_variation_photo(p_variation_id uuid, p_photo_path text)
CREATE OR REPLACE FUNCTION public.order_entry_set_variation_photo(p_variation_id uuid, p_photo_path text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_variation public.production_order_variations%ROWTYPE;
  v_parent_status text;
  v_old_path text;
BEGIN
  IF auth.uid() IS NULL AND session_user NOT IN ('postgres', 'service_role') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Authentication required';
  END IF;

  SELECT * INTO v_variation
  FROM public.production_order_variations
  WHERE id = p_variation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Variasi tidak ditemukan';
  END IF;

  SELECT status INTO v_parent_status
  FROM public.production_orders
  WHERE id = v_variation.production_order_id;

  IF v_parent_status IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Order tidak ditemukan';
  END IF;

  IF v_parent_status = 'CANCELLED' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ORDER_CANCELLED';
  END IF;

  v_old_path := v_variation.photo_path;

  UPDATE public.production_order_variations
  SET photo_path = NULLIF(btrim(p_photo_path), ''),
      updated_at = now()
  WHERE id = p_variation_id;

  RETURN jsonb_build_object(
    'id', p_variation_id,
    'photoPath', NULLIF(btrim(p_photo_path), ''),
    'oldPhotoPath', v_old_path
  );
END;
$function$;

-- permanent_delete_ack_cleanup(p_job_id uuid, p_lease_token uuid, p_deleted_files jsonb, p_error text)
CREATE OR REPLACE FUNCTION public.permanent_delete_ack_cleanup(p_job_id uuid, p_lease_token uuid, p_deleted_files jsonb, p_error text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_job record; v_remaining jsonb;
BEGIN
 SELECT * INTO v_job FROM public.deletion_cleanup_jobs WHERE id=p_job_id FOR UPDATE;
 IF NOT FOUND OR v_job.lease_token IS DISTINCT FROM p_lease_token OR p_lease_token IS NULL OR v_job.lease_until IS NULL OR v_job.lease_until<=now() THEN RETURN false; END IF;
 IF p_deleted_files IS NULL OR jsonb_typeof(p_deleted_files)<>'array' THEN RAISE EXCEPTION 'CLEANUP_INVALID_MANIFEST'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(p_deleted_files) f WHERE NOT(v_job.remaining_files @> jsonb_build_array(f))) THEN RAISE EXCEPTION 'CLEANUP_INVALID_MANIFEST'; END IF;
 SELECT coalesce(jsonb_agg(f),'[]') INTO v_remaining FROM jsonb_array_elements(v_job.remaining_files) f WHERE NOT(p_deleted_files @> jsonb_build_array(f));
 UPDATE public.deletion_cleanup_jobs SET remaining_files=v_remaining,last_error=left(p_error,500),lease_token=NULL,lease_until=NULL,completed_at=CASE WHEN jsonb_array_length(v_remaining)=0 THEN now() ELSE NULL END WHERE id=p_job_id;
 RETURN true;
END $function$;

-- permanent_delete_allowed()
CREATE OR REPLACE FUNCTION public.permanent_delete_allowed()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('owner','finance')
  )
$function$;

-- permanent_delete_file_referenced(p_bucket text, p_path text)
CREATE OR REPLACE FUNCTION public.permanent_delete_file_referenced(p_bucket text, p_path text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT CASE p_bucket
 WHEN 'product-photos' THEN EXISTS(SELECT FROM public.production_orders WHERE product_photo_path=p_path) OR EXISTS(SELECT FROM public.production_order_variations WHERE photo_path=p_path)
 WHEN 'invoice-payment-proofs' THEN EXISTS(SELECT FROM public.invoice_payment_files WHERE file_path=p_path)
 WHEN 'complain-proofs' THEN EXISTS(SELECT FROM public.complain_files WHERE file_path=p_path)
 WHEN 'expense-proofs' THEN EXISTS(SELECT FROM public.expense_entries WHERE proof_path=p_path OR proof_payment_path=p_path)
 ELSE true END
$function$;

-- storage_object_exists(p_bucket text, p_name text)
CREATE OR REPLACE FUNCTION public.storage_object_exists(p_bucket text, p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_bucket IS NULL OR p_name IS NULL OR nullif(p_name, '') IS NULL THEN
    RETURN false;
  END IF;
  IF to_regclass('storage.objects') IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM storage.objects o
     WHERE o.bucket_id = p_bucket AND o.name = p_name
  );
END
$function$;

-- permanent_delete_files(p_graph jsonb)
CREATE OR REPLACE FUNCTION public.permanent_delete_files(p_graph jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH files AS (
    SELECT 'product-photos' AS bucket, x->>'product_photo_path' AS path
      FROM jsonb_array_elements(coalesce(p_graph->'production_orders', '[]')) x
    UNION SELECT 'product-photos', x->>'photo_path'
      FROM jsonb_array_elements(coalesce(p_graph->'production_order_variations', '[]')) x
    UNION SELECT 'invoice-payment-proofs', x->>'file_path'
      FROM jsonb_array_elements(coalesce(p_graph->'invoice_payment_files', '[]')) x
    UNION SELECT 'complain-proofs', x->>'file_path'
      FROM jsonb_array_elements(coalesce(p_graph->'complain_files', '[]')) x
    UNION SELECT 'expense-proofs', x->>'proof_path'
      FROM jsonb_array_elements(coalesce(p_graph->'expense_entries', '[]')) x
    UNION SELECT 'expense-proofs', x->>'proof_payment_path'
      FROM jsonb_array_elements(coalesce(p_graph->'expense_entries', '[]')) x
  ), descriptors AS (
    SELECT bucket, path, 'r2'::text AS backend
      FROM files WHERE nullif(path, '') IS NOT NULL
    UNION ALL
    SELECT bucket, path, 'supabase'
      FROM files f
     WHERE nullif(path, '') IS NOT NULL
       AND public.storage_object_exists(f.bucket, f.path)
  )
  SELECT coalesce(
    jsonb_agg(jsonb_build_object('bucket', bucket, 'path', path, 'backend', backend)
              ORDER BY bucket, path, backend),
    '[]'
  )
  FROM descriptors
$function$;

-- permanent_delete_ids(p_rows jsonb)
CREATE OR REPLACE FUNCTION public.permanent_delete_ids(p_rows jsonb)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
 SELECT coalesce(array_agg(x->>'id' ORDER BY x->>'id'),ARRAY[]::text[])
 FROM jsonb_array_elements(p_rows) x
$function$;

-- permanent_delete_modules()
CREATE OR REPLACE FUNCTION public.permanent_delete_modules()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
 SELECT ARRAY['production_orders','work_orders','cutting_records','sewing_records',
 'kancing_records','finishing_records','invoices','invoice_payments','payments',
 'complain_penalti','planning_produksi','target_jahit','target_jahit_detail',
 'selesai_jahit','daftar_libur','register_harga','expense_entries','register_client',
 'register_penjahit','vendors','expense_categories','master_products',
 'raw_product_monitoring','master_imports','invoice_payment_files','complain_files']::text[]
$function$;

-- permanent_delete_rows(p_table text, p_ids text[])
CREATE OR REPLACE FUNCTION public.permanent_delete_rows(p_table text, p_ids text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_rows jsonb;
BEGIN
 IF p_table IS NULL OR NOT (p_table = ANY(public.permanent_delete_modules() || ARRAY[
   'production_order_variations','production_order_prices','production_order_price_components',
   'invoice_payment_files','complain_files'])) THEN
   RAISE EXCEPTION 'DELETE_INVALID_MODULE';
 END IF;
 EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id::text), ''[]''::jsonb) FROM public.%I t WHERE t.id::text = ANY($1)',p_table)
 INTO v_rows USING coalesce(p_ids,ARRAY[]::text[]);
 RETURN v_rows;
END $function$;

-- permanent_delete_graph(p_module text, p_ids text[])
CREATE OR REPLACE FUNCTION public.permanent_delete_graph(p_module text, p_ids text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
 v_graph jsonb := '{}'::jsonb; v_selected jsonb; v_po text[] := '{}';
 v_wo text[] := '{}'; v_inv text[] := '{}'; v_pay text[] := '{}';
 v_codes text[] := '{}'; v_work_codes text[] := '{}'; v_detail text[];
 v_table text; v_rows jsonb; v_ids text[]; v_roots jsonb; v_blocked jsonb := '[]';
 v_row jsonb; v_used boolean; v_norm text; v_po_graph boolean; v_context jsonb := '{}';
BEGIN
 IF p_module IS NULL OR NOT (p_module = ANY(public.permanent_delete_modules())) THEN RAISE EXCEPTION 'DELETE_INVALID_MODULE'; END IF;
 IF cardinality(p_ids) < 1 OR cardinality(p_ids) > 200 OR p_ids IS NULL OR EXISTS(SELECT FROM unnest(p_ids) x WHERE x IS NULL OR btrim(x)='') THEN
  RAISE EXCEPTION 'DELETE_INVALID_SELECTION';
 END IF;
 SELECT array_agg(DISTINCT x ORDER BY x) INTO v_ids FROM unnest(p_ids) x;
 v_selected := public.permanent_delete_rows(p_module,v_ids);
 IF jsonb_array_length(v_selected) <> cardinality(v_ids) THEN RAISE EXCEPTION 'DELETE_RECORD_NOT_FOUND'; END IF;
 v_graph := jsonb_build_object(p_module,v_selected);
 v_po_graph := p_module IN ('production_orders','work_orders');
 IF p_module='production_orders' THEN v_po := v_ids;
 ELSIF p_module='work_orders' THEN
   SELECT coalesce(array_agg(DISTINCT source_order_id) FILTER(WHERE source_order_id IS NOT NULL),'{}') INTO v_po FROM public.work_orders WHERE id=ANY(v_ids);
   v_wo := v_ids;
 ELSIF p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records') THEN
   SELECT array_agg(DISTINCT x->>'work_order_id') INTO v_wo FROM jsonb_array_elements(v_selected) x;
   SELECT coalesce(array_agg(DISTINCT source_order_id) FILTER(WHERE source_order_id IS NOT NULL),'{}') INTO v_po FROM public.work_orders WHERE id=ANY(v_wo);
 ELSIF p_module='invoices' THEN v_inv := v_ids;
 ELSIF p_module='invoice_payments' THEN
   SELECT array_agg(DISTINCT invoice_id::text) INTO v_inv FROM public.invoice_payments WHERE id::text=ANY(v_ids);
 ELSIF p_module='payments' THEN
   SELECT coalesce(array_agg(DISTINCT i.id::text),'{}') INTO v_inv FROM public.invoices i JOIN public.payments p ON p.invoice_id=i.id::text WHERE p.id=ANY(v_ids);
 END IF;
 IF cardinality(v_po)>0 THEN
  SELECT coalesce(array_agg(DISTINCT product_note),'{}') INTO v_codes FROM public.production_orders WHERE id=ANY(v_po);
  SELECT coalesce(array_agg(id),'{}') INTO v_detail FROM public.work_orders WHERE source_order_id=ANY(v_po) OR id=ANY(v_wo);
  v_wo := v_detail;
 END IF;
 IF cardinality(v_wo)>0 THEN
  SELECT coalesce(array_agg(DISTINCT work_code) FILTER(WHERE nullif(work_code,'') IS NOT NULL),'{}') INTO v_work_codes FROM public.work_orders WHERE id=ANY(v_wo);
 END IF;
 IF p_module IN ('invoices','invoice_payments','payments') THEN
  SELECT coalesce(array_agg(DISTINCT w.id),'{}') INTO v_wo
  FROM public.work_orders w
  WHERE EXISTS(SELECT FROM public.invoices i JOIN public.work_orders representative ON representative.id=i.work_order_id
   WHERE i.id::text=ANY(v_inv) AND (w.id=i.work_order_id OR w.source_order_id=coalesce(i.production_order_id,representative.source_order_id)));
 END IF;
 -- Fingerprint surviving status/payment inputs too, not just deleted rows.
 v_context := jsonb_build_object('work_orders',public.permanent_delete_rows('work_orders',v_wo));
 IF p_module IN ('invoices','cutting_records','sewing_records','kancing_records','finishing_records') THEN
  FOREACH v_table IN ARRAY ARRAY['cutting_records','sewing_records','kancing_records','finishing_records'] LOOP
   EXECUTE format('SELECT coalesce(array_agg(id::text),''{}'') FROM public.%I WHERE work_order_id=ANY($1)',v_table) INTO v_detail USING v_wo;
   v_context := v_context || jsonb_build_object(v_table,public.permanent_delete_rows(v_table,v_detail));
  END LOOP;
 END IF;
 IF v_po_graph OR p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records') THEN
  SELECT coalesce(array_agg(id::text),'{}') INTO v_inv FROM public.invoices
   WHERE production_order_id=ANY(v_po) OR work_order_id=ANY(v_wo)
    OR (production_order_id IS NULL AND (work_code=ANY(v_codes) OR work_code=ANY(v_work_codes)));
 END IF;
 IF v_po_graph THEN
  v_graph := v_graph || jsonb_build_object('production_orders',public.permanent_delete_rows('production_orders',v_po), 'work_orders',public.permanent_delete_rows('work_orders',v_wo));
  FOREACH v_table IN ARRAY ARRAY['production_order_variations','production_order_prices','register_harga'] LOOP
   EXECUTE format('SELECT coalesce(array_agg(id::text),''{}'') FROM public.%I WHERE production_order_id=ANY($1)',v_table) INTO v_detail USING v_po;
   v_graph := v_graph || jsonb_build_object(v_table,public.permanent_delete_rows(v_table,v_detail));
  END LOOP;
  SELECT coalesce(array_agg(c.id::text),'{}') INTO v_detail FROM public.production_order_price_components c
    WHERE c.order_price_id::text=ANY(public.permanent_delete_ids(v_graph->'production_order_prices'));
  v_graph := v_graph || jsonb_build_object('production_order_price_components',public.permanent_delete_rows('production_order_price_components',v_detail));
  FOREACH v_table IN ARRAY ARRAY['cutting_records','sewing_records','kancing_records','finishing_records'] LOOP
   EXECUTE format('SELECT coalesce(array_agg(id::text),''{}'') FROM public.%I WHERE work_order_id=ANY($1)',v_table) INTO v_detail USING v_wo;
   v_graph := v_graph || jsonb_build_object(v_table,public.permanent_delete_rows(v_table,v_detail));
  END LOOP;
  -- Reject corrupt/ambiguous legacy work-code links instead of touching another order.
  IF EXISTS(SELECT FROM public.work_orders WHERE work_code=ANY(v_work_codes) AND NOT(id=ANY(v_wo))) THEN
   v_blocked := v_blocked || '"Kode WO dipakai order lain; perbaiki relasi sebelum menghapus."'::jsonb;
  END IF;
  SELECT coalesce(array_agg(id::text),'{}') INTO v_detail FROM public.selesai_jahit WHERE work_code=ANY(v_work_codes);
  v_graph := v_graph || jsonb_build_object('selesai_jahit',public.permanent_delete_rows('selesai_jahit',v_detail));
  SELECT coalesce(array_agg(id::text),'{}') INTO v_detail FROM public.complain_penalti WHERE production_code=ANY(v_codes) OR work_code=ANY(v_work_codes);
  -- A legacy work_code that matches no live WO is stale free text, not a conflict.
  -- Only a code that points at another order's real WO is ambiguous.
  IF EXISTS(SELECT FROM public.complain_penalti c WHERE c.id::text=ANY(v_detail) AND (
      (nullif(c.production_code,'') IS NOT NULL AND NOT(c.production_code=ANY(v_codes)))
      OR (nullif(c.work_code,'') IS NOT NULL AND NOT(c.work_code=ANY(v_work_codes))
          AND EXISTS(SELECT FROM public.work_orders w WHERE w.work_code=c.work_code)))) THEN
   v_blocked := v_blocked || '"Complain memiliki relasi kode yang bertentangan."'::jsonb;
  END IF;
  v_graph := v_graph || jsonb_build_object('complain_penalti',public.permanent_delete_rows('complain_penalti',v_detail));
  FOREACH v_table IN ARRAY ARRAY['planning_produksi','target_jahit_detail'] LOOP
   EXECUTE format('SELECT coalesce(array_agg(id::text),''{}'') FROM public.%I WHERE product_note=ANY($1)',v_table) INTO v_detail USING v_codes;
   v_graph := v_graph || jsonb_build_object(v_table,public.permanent_delete_rows(v_table,v_detail));
  END LOOP;
 END IF;
 IF cardinality(v_inv)>0 THEN
  v_context := v_context || jsonb_build_object('invoices',public.permanent_delete_rows('invoices',v_inv));
  IF p_module IN ('invoice_payments','payments') THEN
   SELECT coalesce(array_agg(id::text),'{}') INTO v_detail FROM public.invoice_payments WHERE invoice_id::text=ANY(v_inv);
   v_context := v_context || jsonb_build_object('invoice_payments',public.permanent_delete_rows('invoice_payments',v_detail));
   SELECT coalesce(array_agg(id),'{}') INTO v_detail FROM public.payments WHERE invoice_id=ANY(v_inv);
   v_context := v_context || jsonb_build_object('payments',public.permanent_delete_rows('payments',v_detail));
  END IF;
  -- A contradictory representative-WO / parent-order link must never widen deletion.
  IF (v_po_graph OR p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records')) AND EXISTS(
   SELECT FROM public.invoices i JOIN public.work_orders w ON w.id=i.work_order_id WHERE i.id::text=ANY(v_inv)
   AND (NOT(w.id=ANY(v_wo)) OR (i.production_order_id IS NOT NULL AND NOT(i.production_order_id=ANY(v_po))))) THEN
   v_blocked := v_blocked || '"Invoice memiliki relasi order yang bertentangan."'::jsonb;
  END IF;
  IF p_module NOT IN ('invoice_payments','payments') THEN
   v_graph := v_graph || jsonb_build_object('invoices',public.permanent_delete_rows('invoices',v_inv));
   SELECT coalesce(array_agg(id::text),'{}') INTO v_pay FROM public.invoice_payments WHERE invoice_id::text=ANY(v_inv);
   v_graph := v_graph || jsonb_build_object('invoice_payments',public.permanent_delete_rows('invoice_payments',v_pay));
   SELECT coalesce(array_agg(id),'{}') INTO v_detail FROM public.payments WHERE invoice_id=ANY(v_inv);
   v_graph := v_graph || jsonb_build_object('payments',public.permanent_delete_rows('payments',v_detail));
  ELSE
   v_pay := CASE WHEN p_module='invoice_payments' THEN v_ids ELSE '{}'::text[] END;
  END IF;
 END IF;
 IF cardinality(v_pay)>0 THEN
  SELECT coalesce(array_agg(id::text),'{}') INTO v_detail FROM public.invoice_payment_files WHERE payment_id::text=ANY(v_pay);
  v_graph := v_graph || jsonb_build_object('invoice_payment_files',public.permanent_delete_rows('invoice_payment_files',v_detail));
 END IF;
 IF v_graph ? 'complain_penalti' THEN
  SELECT coalesce(array_agg(id::text),'{}') INTO v_detail FROM public.complain_files WHERE complain_id::text=ANY(public.permanent_delete_ids(v_graph->'complain_penalti'));
  v_graph := v_graph || jsonb_build_object('complain_files',public.permanent_delete_rows('complain_files',v_detail));
 END IF;
 IF p_module='target_jahit' THEN
  SELECT coalesce(array_agg(id::text),'{}') INTO v_detail FROM public.target_jahit_detail WHERE target_jahit_id::text=ANY(v_ids);
  v_graph := v_graph || jsonb_build_object('target_jahit_detail',public.permanent_delete_rows('target_jahit_detail',v_detail));
 END IF;
 -- Master references include legacy name snapshots as well as actual FKs.
 FOR v_row IN SELECT value FROM jsonb_array_elements(v_selected) LOOP
  v_used := false;
  IF p_module='register_client' THEN
   v_norm := lower(btrim(v_row->>'nama_client'));
   v_used := EXISTS(SELECT FROM public.production_orders WHERE lower(btrim(brand))=v_norm)
    OR EXISTS(SELECT FROM public.work_orders WHERE lower(btrim(brand))=v_norm)
    OR EXISTS(SELECT FROM public.invoices WHERE lower(btrim(client_name))=v_norm OR lower(btrim(client_code))=lower(btrim(v_row->>'kode_client')))
    OR EXISTS(SELECT FROM public.master_products WHERE lower(btrim(brand))=v_norm)
    OR EXISTS(SELECT FROM public.raw_product_monitoring WHERE lower(btrim(brand))=v_norm)
    OR EXISTS(SELECT FROM public.register_harga WHERE lower(btrim(brand))=v_norm)
    OR EXISTS(SELECT FROM public.selesai_jahit WHERE lower(btrim(brand))=v_norm);
  ELSIF p_module='register_penjahit' THEN
   v_norm := lower(btrim(v_row->>'pic_penjahit'));
   v_used := EXISTS(SELECT FROM public.sewing_records WHERE lower(btrim(pic_penjahit))=v_norm)
    OR EXISTS(SELECT FROM public.kancing_records WHERE lower(btrim(pic_kancing))=v_norm)
    OR EXISTS(SELECT FROM public.finishing_records WHERE lower(btrim(pic_finishing))=v_norm)
    OR EXISTS(SELECT FROM public.planning_produksi WHERE lower(btrim(nama_penjahit))=v_norm)
    OR EXISTS(SELECT FROM public.target_jahit WHERE lower(btrim(nama))=v_norm)
    OR EXISTS(SELECT FROM public.complain_penalti WHERE lower(btrim(pic))=v_norm)
    OR EXISTS(SELECT FROM public.selesai_jahit WHERE lower(btrim(pic_penjahit))=v_norm)
    OR EXISTS(SELECT FROM public.expense_entries WHERE staff_id::text=v_row->>'id' OR lower(btrim(pic))=v_norm);
  ELSIF p_module='vendors' THEN
   v_used := EXISTS(SELECT FROM public.expense_entries WHERE vendor_id::text=v_row->>'id' OR lower(btrim(vendor_name))=lower(btrim(v_row->>'nama')));
  ELSIF p_module='expense_categories' THEN
   v_used := EXISTS(SELECT FROM public.expense_categories WHERE parent_id::text=v_row->>'id')
    OR EXISTS(SELECT FROM public.expense_entries WHERE category_id::text=v_row->>'id' OR item_id::text=v_row->>'id'
     OR CASE v_row->>'level' WHEN 'type' THEN type_name WHEN 'main' THEN main_category_name WHEN 'sub' THEN sub_category_name ELSE item_name END = v_row->>'name');
  ELSIF p_module IN ('master_products','raw_product_monitoring','master_imports') THEN
   v_norm := v_row->>'product_id';
   v_used := EXISTS(SELECT FROM public.production_orders WHERE product_id=v_norm)
    OR EXISTS(SELECT FROM public.work_orders WHERE product_id=v_norm)
    OR (p_module='master_products' AND EXISTS(SELECT FROM public.raw_product_monitoring WHERE product_id=v_norm))
    OR (p_module='master_products' AND EXISTS(SELECT FROM public.master_imports WHERE product_id=v_norm))
    OR EXISTS(SELECT FROM public.register_harga WHERE product_id=v_norm);
  END IF;
  IF v_used THEN v_blocked := v_blocked || jsonb_build_array(coalesce(v_row->>'nama_client',v_row->>'pic_penjahit',v_row->>'nama',v_row->>'name',v_row->>'product',v_row->>'id') || ': masih dipakai. Hapus transaksi/data pemakainya terlebih dahulu.'); END IF;
 END LOOP;
 IF v_po_graph THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',x->>'id','label',coalesce(x->>'product_note',x->>'id')) ORDER BY x->>'id'),'[]') INTO v_roots FROM jsonb_array_elements(v_graph->'production_orders') x;
  SELECT v_roots || coalesce(jsonb_agg(jsonb_build_object('id',id,'label',coalesce(nullif(work_code,''),id)) ORDER BY id),'[]') INTO v_roots FROM public.work_orders WHERE id=ANY(v_wo) AND source_order_id IS NULL;
 ELSE
  SELECT jsonb_agg(jsonb_build_object('id',x->>'id','label',coalesce(x->>'invoice_code',x->>'nama_client',x->>'pic_penjahit',x->>'nama',x->>'name',x->>'product',x->>'id')) ORDER BY x->>'id') INTO v_roots FROM jsonb_array_elements(v_selected) x;
 END IF;
 v_blocked := v_blocked || public.kpi_delete_blockers(v_graph);
 RETURN jsonb_build_object('rows',v_graph,'context',v_context,'roots',v_roots,'blocked',v_blocked,'requestedIds',to_jsonb(v_ids));
END $function$;

-- permanent_delete_recompute(p_wo text[])
CREATE OR REPLACE FUNCTION public.permanent_delete_recompute(p_wo text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 WITH progress AS (
 SELECT w.id, CASE
   WHEN coalesce((SELECT total_cutting FROM public.cutting_records WHERE work_order_id=w.id ORDER BY input_at DESC LIMIT 1),0)<=0 THEN 'NEW'
   WHEN w.quantity>0 AND public.production_order_price_is_complete(w.source_order_id)
    AND coalesce((SELECT sum(qty_selesai) FROM public.sewing_records WHERE work_order_id=w.id),0)>=w.quantity
    AND coalesce((SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=w.id),0)>=w.quantity
    AND coalesce((SELECT sum(qty_finishing) FROM public.finishing_records WHERE work_order_id=w.id),0)>=w.quantity
    THEN 'FINISHED' ELSE 'PROGRESS' END AS status
 FROM public.work_orders w
 WHERE w.id=ANY(p_wo) AND NOT EXISTS(SELECT FROM public.invoices i JOIN public.work_orders representative ON representative.id=i.work_order_id WHERE i.work_order_id=w.id OR w.source_order_id=coalesce(i.production_order_id,representative.source_order_id))
 ) UPDATE public.work_orders w SET prod_status=p.status,
   invoice_status=CASE WHEN p.status='FINISHED' THEN 'WAITING_INVOICE' ELSE 'NONE' END
 FROM progress p WHERE w.id=p.id;
END $function$;

-- permanent_delete_execute(p_module text, p_ids text[], p_fingerprint text)
CREATE OR REPLACE FUNCTION public.permanent_delete_execute(p_module text, p_ids text[], p_fingerprint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_graph jsonb; v_rows jsonb; v_table text; v_ids text[]; v_counts jsonb;
 v_files jsonb; v_job uuid; v_remaining jsonb; v_wo text[] := '{}'; v_inv text[] := '{}';
 v_invoice record; v_total numeric; v_actor text;
BEGIN
 PERFORM public.kpi_write_gate();
 IF NOT public.permanent_delete_allowed() THEN RAISE EXCEPTION 'DELETE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Rare destructive action: bounded table-write locks guarantee text-linked
 -- dependents cannot be inserted between impact validation and commit. Reads
 -- remain available. Acquire in one deterministic order; fail instead of hanging.
 PERFORM set_config('lock_timeout','5s',true);
 LOCK TABLE public.complain_files,public.complain_penalti,public.cutting_records,
 public.daftar_libur,public.expense_categories,public.expense_entries,public.finishing_records,
 public.invoice_payment_files,public.invoice_payments,public.invoices,public.kancing_records,
 public.master_imports,public.master_products,public.payments,public.planning_produksi,
 public.production_order_price_components,public.production_order_prices,
 public.production_order_variations,public.production_orders,public.raw_product_monitoring,
 public.register_client,public.register_harga,public.register_penjahit,public.selesai_jahit,
 public.sewing_records,public.target_jahit,public.target_jahit_detail,public.vendors,
 public.work_orders IN SHARE ROW EXCLUSIVE MODE;
 v_graph := public.permanent_delete_graph(p_module,p_ids);
 IF p_fingerprint IS NULL OR md5(v_graph::text)<>p_fingerprint THEN RAISE EXCEPTION 'DELETE_PREVIEW_STALE'; END IF;
 IF jsonb_array_length(v_graph->'blocked')>0 THEN RAISE EXCEPTION 'DELETE_BLOCKED' USING DETAIL=(v_graph->'blocked')::text; END IF;
 v_rows := v_graph->'rows';
 v_files := public.permanent_delete_files(v_rows);
 -- Reconcile only surviving order groups; order deletion removes their WOs.
 IF p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records') THEN
  SELECT array_agg(DISTINCT x->>'work_order_id') INTO v_wo FROM jsonb_array_elements(v_rows->p_module) x;
 ELSIF p_module IN ('invoices','invoice_payments','payments') THEN
  IF p_module='invoices' THEN v_inv := public.permanent_delete_ids(v_rows->'invoices');
  ELSIF p_module='invoice_payments' THEN SELECT array_agg(DISTINCT x->>'invoice_id') INTO v_inv FROM jsonb_array_elements(v_rows->'invoice_payments') x;
  ELSE SELECT array_agg(DISTINCT x->>'invoice_id') INTO v_inv FROM jsonb_array_elements(v_rows->'payments') x; END IF;
 END IF;
 IF v_rows ? 'invoices' THEN v_inv := public.permanent_delete_ids(v_rows->'invoices'); END IF;
 SELECT coalesce(array_agg(DISTINCT w.id),'{}') INTO v_wo FROM public.work_orders w WHERE w.id=ANY(v_wo)
  OR EXISTS(SELECT FROM public.invoices i JOIN public.work_orders representative ON representative.id=i.work_order_id WHERE i.id::text=ANY(v_inv) AND (i.work_order_id=w.id OR w.source_order_id=coalesce(i.production_order_id,representative.source_order_id)))
  OR w.source_order_id IN (SELECT source_order_id FROM public.work_orders WHERE id=ANY(v_wo) AND source_order_id IS NOT NULL);
 FOREACH v_table IN ARRAY ARRAY['invoice_payment_files','invoice_payments','payments','invoices',
  'complain_files','complain_penalti','cutting_records','sewing_records','kancing_records','finishing_records',
  'selesai_jahit','planning_produksi','target_jahit_detail','register_harga','work_orders',
  'production_order_price_components','production_order_prices','production_order_variations',
  'production_orders','target_jahit','expense_entries','daftar_libur','raw_product_monitoring',
  'master_imports','master_products','expense_categories','vendors','register_client','register_penjahit'] LOOP
  IF v_rows ? v_table THEN
   v_ids := public.permanent_delete_ids(v_rows->v_table);
   EXECUTE format('DELETE FROM public.%I WHERE id::text=ANY($1)',v_table) USING v_ids;
  END IF;
 END LOOP;
 IF p_module IN ('invoices','cutting_records','sewing_records','kancing_records','finishing_records') THEN
  PERFORM public.permanent_delete_recompute(v_wo);
 ELSIF p_module IN ('invoice_payments','payments') THEN
  FOR v_invoice IN SELECT * FROM public.invoices WHERE id::text=ANY(v_inv) LOOP
   SELECT coalesce(sum(amount),0) INTO v_total FROM public.invoice_payments WHERE invoice_id=v_invoice.id;
   v_total := v_total + coalesce((SELECT sum(amount) FROM public.payments WHERE invoice_id=v_invoice.id::text),0);
   UPDATE public.invoices SET finance_validation=CASE WHEN v_total>=total_amount THEN 'Paid' WHEN v_total>0 THEN 'Partial Paid' ELSE 'Collect Payment' END,updated_at=now() WHERE id=v_invoice.id;
   UPDATE public.work_orders SET invoice_status=CASE WHEN v_total>=v_invoice.total_amount THEN 'PAID' WHEN v_total>0 THEN 'PARTIAL_PAID' ELSE 'INVOICED' END,prod_status='INVOICED'
    WHERE id=v_invoice.work_order_id OR source_order_id=coalesce(v_invoice.production_order_id,(SELECT source_order_id FROM public.work_orders WHERE id=v_invoice.work_order_id));
  END LOOP;
 END IF;
 INSERT INTO public.deleted_business_references(kind,value)
 SELECT 'order_id',x->>'id' FROM jsonb_array_elements(coalesce(v_rows->'production_orders','[]')) x
 UNION SELECT 'production_code',x->>'product_note' FROM jsonb_array_elements(coalesce(v_rows->'production_orders','[]')) x WHERE nullif(x->>'product_note','') IS NOT NULL
 UNION SELECT 'work_code',x->>'work_code' FROM jsonb_array_elements(coalesce(v_rows->'work_orders','[]')) x WHERE nullif(x->>'work_code','') IS NOT NULL
 UNION SELECT 'invoice_order',coalesce(x->>'production_order_id',w->>'source_order_id') FROM jsonb_array_elements(coalesce(v_rows->'invoices','[]')) x LEFT JOIN jsonb_array_elements(coalesce(v_graph->'context'->'work_orders','[]')) w ON w->>'id'=x->>'work_order_id' WHERE coalesce(x->>'production_order_id',w->>'source_order_id') IS NOT NULL
 UNION SELECT 'invoice_code',x->>'invoice_code' FROM jsonb_array_elements(coalesce(v_rows->'invoices','[]')) x WHERE nullif(x->>'invoice_code','') IS NOT NULL
 UNION SELECT 'client',lower(btrim(x->>'nama_client')) FROM jsonb_array_elements(coalesce(v_rows->'register_client','[]')) x
 UNION SELECT 'staff',lower(btrim(x->>'pic_penjahit')) FROM jsonb_array_elements(coalesce(v_rows->'register_penjahit','[]')) x
 UNION SELECT 'product_id',x->>'product_id' FROM jsonb_array_elements(coalesce(v_rows->'master_products','[]')) x WHERE nullif(x->>'product_id','') IS NOT NULL
 ON CONFLICT(kind,value) DO UPDATE SET deleted_at=now();
 -- Keep only orphaned media; shared paths on surviving records never become jobs.
 SELECT coalesce(jsonb_agg(f),'[]') INTO v_remaining FROM jsonb_array_elements(v_files) f
  WHERE NOT public.permanent_delete_file_referenced(f->>'bucket',f->>'path');
 IF jsonb_array_length(v_remaining)>0 THEN
  INSERT INTO public.deletion_cleanup_jobs(created_by,remaining_files,original_files) VALUES(auth.uid(),v_remaining,v_remaining) RETURNING id INTO v_job;
 END IF;
 SELECT jsonb_object_agg(key,jsonb_array_length(value)) INTO v_counts FROM jsonb_each(v_rows);
 SELECT display_name INTO v_actor FROM public.profiles WHERE id=auth.uid();
 INSERT INTO public.audit_logs(phase,record_id,field,old_value,new_value,changed_by,reason)
 VALUES('permanent_delete',p_module,'deleted_ids',(v_graph->'requestedIds')::text,v_counts::text,v_actor,'Hapus permanen dikonfirmasi; actor='||auth.uid()::text);
 RETURN jsonb_build_object('deletedIds',v_graph->'requestedIds','counts',v_counts,'cleanupJobIds',CASE WHEN v_job IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_job) END,'cleanupPending',CASE WHEN v_job IS NULL THEN 0 ELSE 1 END);
END $function$;

-- permanent_delete_preview(p_module text, p_ids text[])
CREATE OR REPLACE FUNCTION public.permanent_delete_preview(p_module text, p_ids text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_graph jsonb; v_counts jsonb;
BEGIN
 IF NOT public.permanent_delete_allowed() THEN RAISE EXCEPTION 'DELETE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_graph := public.permanent_delete_graph(p_module,p_ids);
 SELECT jsonb_object_agg(key,jsonb_array_length(value)) INTO v_counts FROM jsonb_each(v_graph->'rows');
 RETURN jsonb_build_object('module',p_module,'requestedIds',v_graph->'requestedIds','roots',v_graph->'roots','counts',v_counts,'blocked',v_graph->'blocked','fingerprint',md5(v_graph::text));
END $function$;

-- permanent_delete_attachment(p_module text, p_id text)
CREATE OR REPLACE FUNCTION public.permanent_delete_attachment(p_module text, p_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_preview jsonb;
BEGIN
 IF p_module IS NULL OR p_module NOT IN ('invoice_payment_files','complain_files') THEN RAISE EXCEPTION 'DELETE_INVALID_MODULE'; END IF;
 v_preview := public.permanent_delete_preview(p_module,ARRAY[p_id]);
 RETURN public.permanent_delete_execute(p_module,ARRAY[p_id],v_preview->>'fingerprint');
END $function$;

-- permanent_delete_authorize_media(p_user_id uuid, p_bucket text, p_paths text[])
CREATE OR REPLACE FUNCTION public.permanent_delete_authorize_media(p_user_id uuid, p_bucket text, p_paths text[])
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_role text; v_path text; v_manifest jsonb;
BEGIN
 -- Retire keys atomically before external deletion; an authorization-only read
 -- would allow a racing editor to reattach a key just before the Worker deletes it.
 PERFORM set_config('lock_timeout','5s',true);
 LOCK TABLE public.complain_files,public.complain_penalti,public.expense_entries,
 public.invoice_payment_files,public.invoice_payments,public.production_order_variations,
 public.production_orders IN SHARE ROW EXCLUSIVE MODE;
 SELECT role INTO v_role FROM public.profiles WHERE id=p_user_id;
 IF v_role IS NULL OR p_paths IS NULL OR cardinality(p_paths) NOT BETWEEN 1 AND 50 THEN RETURN false; END IF;
 IF NOT(v_role IN ('owner','finance') OR (v_role='inventory' AND p_bucket='product-photos')) THEN RETURN false; END IF;
 FOREACH v_path IN ARRAY p_paths LOOP
  IF nullif(v_path,'') IS NULL OR public.permanent_delete_file_referenced(p_bucket,v_path)
   OR EXISTS(SELECT FROM public.deletion_cleanup_jobs j,jsonb_array_elements(j.remaining_files) f WHERE f->>'bucket'=p_bucket AND f->>'path'=v_path) THEN RETURN false; END IF;
  IF p_bucket='product-photos' THEN
   IF NOT EXISTS(SELECT FROM public.production_orders WHERE id=split_part(v_path,'/',1)) THEN RETURN false; END IF;
  ELSIF p_bucket='invoice-payment-proofs' THEN
   IF NOT EXISTS(SELECT FROM public.invoice_payments WHERE invoice_id::text=split_part(v_path,'/',1) AND id::text=split_part(v_path,'/',2)) THEN RETURN false; END IF;
  ELSIF p_bucket='complain-proofs' THEN
   IF NOT EXISTS(SELECT FROM public.complain_penalti WHERE 'complain-'||id::text=split_part(v_path,'/',1)) THEN RETURN false; END IF;
  ELSIF p_bucket='expense-proofs' THEN
   IF NOT EXISTS(SELECT FROM public.expense_entries WHERE 'expense-'||id::text=split_part(v_path,'/',1)) THEN RETURN false; END IF;
  ELSE RETURN false;
  END IF;
 END LOOP;
 SELECT jsonb_agg(jsonb_build_object('bucket',p_bucket,'path',path,'backend','r2') ORDER BY path)
 INTO v_manifest FROM (SELECT DISTINCT unnest(p_paths) AS path) keys;
 INSERT INTO public.deletion_cleanup_jobs(created_by,remaining_files,original_files)
 VALUES(p_user_id,v_manifest,v_manifest);
 -- The ordinary route attempts deletion immediately; its durable job remains
 -- retryable until the normal cleanup route acknowledges the same exact keys.
 RETURN true;
END $function$;

-- permanent_delete_claim_cleanup(p_job_ids uuid[], p_user_id uuid)
CREATE OR REPLACE FUNCTION public.permanent_delete_claim_cleanup(p_job_ids uuid[], p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_job record; v_result jsonb := '[]'; v_token uuid; v_files jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=p_user_id AND role IN ('owner','finance')) THEN RAISE EXCEPTION 'DELETE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_job_ids IS NULL OR cardinality(p_job_ids) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'CLEANUP_INVALID_SELECTION'; END IF;
 IF EXISTS(SELECT FROM unnest(p_job_ids) x WHERE NOT EXISTS(SELECT FROM public.deletion_cleanup_jobs j WHERE j.id=x)) THEN RAISE EXCEPTION 'CLEANUP_NOT_FOUND'; END IF;
 FOR v_job IN SELECT * FROM public.deletion_cleanup_jobs WHERE id=ANY(p_job_ids) ORDER BY id FOR UPDATE LOOP
  IF v_job.lease_until>now() THEN RAISE EXCEPTION 'CLEANUP_BUSY'; END IF;
  SELECT coalesce(jsonb_agg(f),'[]') INTO v_files FROM jsonb_array_elements(v_job.remaining_files) f WHERE NOT public.permanent_delete_file_referenced(f->>'bucket',f->>'path');
  v_token := gen_random_uuid();
  UPDATE public.deletion_cleanup_jobs SET remaining_files=v_files,lease_token=v_token,lease_until=now()+interval '10 minutes' WHERE id=v_job.id;
  v_result := v_result || jsonb_build_array(jsonb_build_object('id',v_job.id,'leaseToken',v_token,'files',v_files));
 END LOOP;
 RETURN v_result;
END $function$;

-- permanent_delete_invoice_sequence()
CREATE OR REPLACE FUNCTION public.permanent_delete_invoice_sequence()
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_max integer;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT coalesce(max(substring(code FROM '/([0-9]+)$')::integer),0) INTO v_max FROM (
  SELECT invoice_code AS code FROM public.invoices
  UNION ALL SELECT value FROM public.deleted_business_references WHERE kind='invoice_code'
 ) codes;
 RETURN v_max;
END $function$;

-- permanent_delete_pending_cleanup()
CREATE OR REPLACE FUNCTION public.permanent_delete_pending_cleanup()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_jobs jsonb;
BEGIN
 IF NOT public.permanent_delete_allowed() THEN RAISE EXCEPTION 'DELETE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'createdAt',created_at,'remaining',jsonb_array_length(remaining_files),'lastError',last_error) ORDER BY created_at),'[]') INTO v_jobs
 FROM public.deletion_cleanup_jobs WHERE completed_at IS NULL;
 RETURN v_jobs;
END $function$;

-- production_preparation_save(p_input jsonb)
CREATE OR REPLACE FUNCTION public.production_preparation_save(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid; p public.production_orders%ROWTYPE; m jsonb; r jsonb; x jsonb; q numeric; pcs numeric:=0; gross numeric; len numeric; width numeric; layers integer; allowance numeric; waste numeric; count_rows integer;
BEGIN
 actor:=public.sampling_require_role(true); PERFORM public.sampling_check_keys(p_input,ARRAY['orderId','expectedRevision','readiness','marker']);
 SELECT * INTO p FROM public.production_orders WHERE id=p_input->>'orderId' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF p.sampling_bom_snapshot IS NULL THEN RAISE EXCEPTION 'SAMPLE_BACKED_ORDER_REQUIRED'; END IF;
 IF p.preparation_revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF EXISTS(SELECT 1 FROM public.cutting_records c JOIN public.work_orders w ON w.id=c.work_order_id WHERE w.source_order_id=p.id) THEN RAISE EXCEPTION 'PREPARATION_LOCKED_BY_CUTTING'; END IF;
 r:=p_input->'readiness'; PERFORM public.sampling_check_keys(r,ARRAY['fabric','material','marker']);
 FOR x IN SELECT value FROM jsonb_each(r) LOOP
 PERFORM public.sampling_check_keys(x,ARRAY['ready','picId','date','evidenceRef']);
 IF jsonb_typeof(x->'ready') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT: readiness'; END IF;
 IF x->'ready'='true'::jsonb THEN
 IF jsonb_typeof(x->'picId') IS DISTINCT FROM 'string' OR btrim(x->>'picId')='' OR jsonb_typeof(x->'evidenceRef') IS DISTINCT FROM 'string' OR btrim(x->>'evidenceRef')='' OR (x->>'date') IS NULL OR (x->>'date') !~ '^\d{4}-\d{2}-\d{2}$' OR to_char((x->>'date')::date,'YYYY-MM-DD')<>x->>'date' THEN RAISE EXCEPTION 'INVALID_INPUT: readiness evidence'; END IF;
 END IF;
 END LOOP;
 m:=p_input->'marker';
 IF m='null'::jsonb THEN m:=NULL;
 ELSE
 PERFORM public.sampling_check_keys(m,ARRAY['lengthMetres','widthMetres','layers','allowanceMetres','wastePercent','composition']);
 IF jsonb_typeof(m->'lengthMetres') IS DISTINCT FROM 'number' OR jsonb_typeof(m->'widthMetres') IS DISTINCT FROM 'number' OR jsonb_typeof(m->'allowanceMetres') IS DISTINCT FROM 'number' OR jsonb_typeof(m->'wastePercent') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'INVALID_INPUT: marker numbers'; END IF;
 len:=(m->>'lengthMetres')::numeric; width:=(m->>'widthMetres')::numeric; layers:=public.sampling_int(m->'layers'); allowance:=(m->>'allowanceMetres')::numeric; waste:=(m->>'wastePercent')::numeric;
 IF len<=0 OR width<=0 OR layers<1 OR allowance<0 OR waste<0 OR waste>=100 OR len>1000000 OR width>1000000 OR allowance>1000000 THEN RAISE EXCEPTION 'INVALID_INPUT: marker range'; END IF;
 IF jsonb_typeof(m->'composition') IS DISTINCT FROM 'array' OR jsonb_array_length(m->'composition')<1 THEN RAISE EXCEPTION 'INVALID_INPUT: composition'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(m->'composition') LOOP
 PERFORM public.sampling_check_keys(x,ARRAY['variationId','piecesPerLayer']);
 q:=public.sampling_int(x->'piecesPerLayer'); IF q<1 THEN RAISE EXCEPTION 'INVALID_INPUT: pieces'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.production_order_variations v WHERE v.id=public.sampling_uuid(x->'variationId') AND v.production_order_id=p.id AND v.planned_quantity IS NOT NULL AND v.planned_quantity=q*layers) THEN RAISE EXCEPTION 'MARKER_PLAN_MISMATCH'; END IF;
 pcs:=pcs+q*layers;
 END LOOP;
 SELECT count(*) INTO count_rows FROM public.production_order_variations WHERE production_order_id=p.id;
 IF count_rows<>jsonb_array_length(m->'composition') OR count_rows<>(SELECT count(DISTINCT value->>'variationId') FROM jsonb_array_elements(m->'composition')) THEN RAISE EXCEPTION 'MARKER_COVERAGE_REQUIRED'; END IF;
 gross:=(len+allowance)*layers/(1-waste/100);
 IF pcs>9007199254740991 OR gross>9007199254740991 OR gross*width>9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT: unsafe marker result'; END IF;
 m:=m||jsonb_build_object('grossLengthMetres',gross,'grossAreaSquareMetres',gross*width,'producedPieces',pcs,'metresPerPiece',gross/pcs,'finalizedBy',actor::text,'finalizedAt',clock_timestamp());
 END IF;
 IF r->'marker'->'ready'='true'::jsonb AND m IS NULL THEN RAISE EXCEPTION 'FINALIZED_MARKER_REQUIRED'; END IF;
 UPDATE public.production_orders SET preparation_readiness=r,finalized_marker=m,preparation_revision=preparation_revision+1 WHERE id=p.id;
 RETURN public.production_preparation_get(jsonb_build_object('orderId',p.id));
END $function$;

-- sampling_action_get(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_action_get(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid; v jsonb;
BEGIN actor:=public.sampling_require_role(false); PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey']);
 SELECT result INTO v FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=public.sampling_uuid(p_input->'actionKey'); RETURN v;
END $function$;

-- sampling_audit(p_value jsonb, p_actor uuid)
CREATE OR REPLACE FUNCTION public.sampling_audit(p_value jsonb, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE d text;
BEGIN
 PERFORM public.sampling_check_keys(p_value,ARRAY['clientReportedDate','note','evidenceRef']);
 d:=p_value->>'clientReportedDate';
 IF jsonb_typeof(p_value->'clientReportedDate') IS DISTINCT FROM 'string' OR d !~ '^\d{4}-\d{2}-\d{2}$'
 OR to_char(d::date,'YYYY-MM-DD')<>d OR jsonb_typeof(p_value->'note') IS DISTINCT FROM 'string'
 OR (p_value->'evidenceRef'<>'null'::jsonb AND jsonb_typeof(p_value->'evidenceRef') IS DISTINCT FROM 'string') THEN
 RAISE EXCEPTION 'INVALID_INPUT: audit' USING ERRCODE='22023'; END IF;
 RETURN p_value||jsonb_build_object('recordedBy',p_actor::text,'recordedAt',clock_timestamp());
END $function$;

-- sampling_invoice_project(p_id uuid)
CREATE OR REPLACE FUNCTION public.sampling_invoice_project(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT jsonb_build_object('id',i.id::text,'invoiceCode',i.invoice_code,'clientId',i.client_id::text,'totalRupiah',i.total_rupiah,
 'issuedBy',i.issued_by::text,'issuedAt',i.issued_at,'items',(SELECT jsonb_agg(jsonb_build_object('attemptId',x.attempt_id::text,'requestId',r.id::text,'sampleCode',r.sample_code,'amountRupiah',x.amount_rupiah) ORDER BY x.attempt_id)
 FROM public.sampling_invoice_items x JOIN public.sampling_attempts a ON a.id=x.attempt_id JOIN public.sampling_requests r ON r.id=a.request_id WHERE x.invoice_id=i.id)) FROM public.sampling_invoices i WHERE i.id=p_id;
$function$;

-- sampling_billing_get(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_billing_get(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE rid uuid; items jsonb; invoices jsonb;
BEGIN
 PERFORM public.sampling_require_role(false); PERFORM public.sampling_check_keys(p_input,ARRAY['requestId']); rid:=public.sampling_uuid(p_input->'requestId');
 IF NOT EXISTS(SELECT 1 FROM public.sampling_requests WHERE id=rid) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('attemptId',a.id::text,'requestId',r.id::text,'sampleCode',r.sample_code,'clientId',r.client_id::text,
 'amountRupiah',COALESCE(x.amount_rupiah,0),'billed',x.attempt_id IS NOT NULL) ORDER BY a.sequence),'[]'::jsonb) INTO items
 FROM public.sampling_attempts a JOIN public.sampling_requests r ON r.id=a.request_id LEFT JOIN public.sampling_invoice_items x ON x.attempt_id=a.id WHERE a.request_id=rid;
 SELECT COALESCE(jsonb_agg(public.sampling_invoice_project(q.invoice_id) ORDER BY q.invoice_id),'[]'::jsonb) INTO invoices FROM
 (SELECT DISTINCT x.invoice_id FROM public.sampling_invoice_items x JOIN public.sampling_attempts a ON a.id=x.attempt_id WHERE a.request_id=rid) q;
 RETURN jsonb_build_object('candidates',items,'invoices',invoices);
END $function$;

-- sampling_project(p_id uuid)
CREATE OR REPLACE FUNCTION public.sampling_project(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;

-- sampling_date(p_value jsonb)
CREATE OR REPLACE FUNCTION public.sampling_date(p_value jsonb)
 RETURNS date
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE d text;
BEGIN
 IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' OR (p_value#>>'{}') !~ '^\d{4}-\d{2}-\d{2}$' THEN
  RAISE EXCEPTION 'INVALID_INPUT: date' USING ERRCODE='22023'; END IF;
 d:=p_value#>>'{}';
 BEGIN
  RETURN d::date;
 EXCEPTION WHEN others THEN RAISE EXCEPTION 'INVALID_INPUT: date' USING ERRCODE='22023';
 END;
END $function$;

-- sampling_validate_request_details(p_details jsonb)
CREATE OR REPLACE FUNCTION public.sampling_validate_request_details(p_details jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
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
END $function$;

-- sampling_validate_sourced_lines(p_lines jsonb, p_source text)
CREATE OR REPLACE FUNCTION public.sampling_validate_sourced_lines(p_lines jsonb, p_source text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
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
END $function$;

-- sampling_mutate(p_action text, p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_mutate(p_action text, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
END $function$;

-- sampling_confirm_bom(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_confirm_bom(p_input jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$ SELECT public.sampling_mutate('confirm',p_input) $function$;

-- sampling_create_request(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_create_request(p_input jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$ SELECT public.sampling_mutate('create',p_input) $function$;

-- sampling_get(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_get(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v jsonb;
BEGIN
 PERFORM public.sampling_require_role(false); PERFORM public.sampling_check_keys(p_input,ARRAY['requestId']);
 v:=public.sampling_project(public.sampling_uuid(p_input->'requestId'));
 IF v IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='P0002'; END IF; RETURN v;
END $function$;

-- sampling_invoice_get(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_invoice_get(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v jsonb;
BEGIN PERFORM public.sampling_require_role(false); PERFORM public.sampling_check_keys(p_input,ARRAY['invoiceId']); v:=public.sampling_invoice_project(public.sampling_uuid(p_input->'invoiceId')); IF v IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF; RETURN v; END $function$;

-- sampling_invoice_issue(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_invoice_issue(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid; role_name text; key uuid; cid bigint; inv public.sampling_invoices%ROWTYPE; x jsonb; total numeric:=0; n integer; aid uuid; amount bigint;
BEGIN
 actor:=public.sampling_require_role(false); SELECT role INTO role_name FROM public.profiles WHERE id=actor;
 IF role_name NOT IN ('owner','finance') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','clientId','items']); key:=public.sampling_uuid(p_input->'actionKey');
 IF jsonb_typeof(p_input->'clientId') IS DISTINCT FROM 'string' OR (p_input->>'clientId') !~ '^(0|[1-9][0-9]*|-[1-9][0-9]*)$' THEN RAISE EXCEPTION 'INVALID_INPUT: client'; END IF;
 cid:=(p_input->>'clientId')::bigint;
 PERFORM pg_advisory_xact_lock(hashtextextended('sampling-invoice:'||actor::text||key::text,0));
 SELECT * INTO inv FROM public.sampling_invoices WHERE issued_by=actor AND action_key=key;
 IF FOUND THEN IF inv.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF; RETURN public.sampling_invoice_project(inv.id); END IF;
 IF jsonb_typeof(p_input->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'items')<1 OR jsonb_array_length(p_input->'items')>500 THEN RAISE EXCEPTION 'INVALID_INPUT: items'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p_input->'items') LOOP
 PERFORM public.sampling_check_keys(x,ARRAY['attemptId','amountRupiah']); aid:=public.sampling_uuid(x->'attemptId');
 IF jsonb_typeof(x->'amountRupiah') IS DISTINCT FROM 'number' OR (x->>'amountRupiah') !~ '^[1-9][0-9]*$' THEN RAISE EXCEPTION 'INVALID_INPUT: amount'; END IF;
 amount:=(x->>'amountRupiah')::bigint; total:=total+amount;
 IF amount>9007199254740991 OR total>9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT: unsafe amount'; END IF;
 END LOOP;
 SELECT count(DISTINCT value->>'attemptId') INTO n FROM jsonb_array_elements(p_input->'items');
 IF n<>jsonb_array_length(p_input->'items') THEN RAISE EXCEPTION 'INVALID_INPUT: duplicate attempts'; END IF;
 -- Deterministic row locks serialize overlapping invoices; unique attempt PK is final protection.
 PERFORM a.id FROM public.sampling_attempts a JOIN public.sampling_requests r ON r.id=a.request_id
 WHERE a.id IN (SELECT (value->>'attemptId')::uuid FROM jsonb_array_elements(p_input->'items')) ORDER BY a.id FOR UPDATE OF a;
 SELECT count(*) INTO n FROM public.sampling_attempts a JOIN public.sampling_requests r ON r.id=a.request_id
 WHERE r.client_id=cid AND a.id IN (SELECT (value->>'attemptId')::uuid FROM jsonb_array_elements(p_input->'items'));
 IF n<>jsonb_array_length(p_input->'items') THEN RAISE EXCEPTION 'INVALID_INPUT: missing or mixed-client attempts'; END IF;
 IF EXISTS(SELECT 1 FROM public.sampling_invoice_items WHERE attempt_id IN (SELECT (value->>'attemptId')::uuid FROM jsonb_array_elements(p_input->'items'))) THEN RAISE EXCEPTION 'ALREADY_BILLED'; END IF;
 INSERT INTO public.sampling_invoices(invoice_code,client_id,total_rupiah,issued_by,action_key,input)
 VALUES('SINV-'||nextval('public.sampling_invoice_code_seq'),cid,total::bigint,actor,key,p_input) RETURNING * INTO inv;
 INSERT INTO public.sampling_invoice_items(invoice_id,attempt_id,amount_rupiah)
 SELECT inv.id,(value->>'attemptId')::uuid,(value->>'amountRupiah')::bigint FROM jsonb_array_elements(p_input->'items');
 RETURN public.sampling_invoice_project(inv.id);
END $function$;

-- sampling_record_decision(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_record_decision(p_input jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$ SELECT public.sampling_mutate('decision',p_input) $function$;

-- sampling_request_delete(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_request_delete(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid; k uuid; rid uuid; req public.sampling_requests%ROWTYPE; rec public.sampling_deletion_receipts%ROWTYPE; result jsonb;
BEGIN
 actor:=public.sampling_require_role(false);
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN ('owner','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','requestId','expectedRevision','confirmationCode']);
 k:=public.sampling_uuid(p_input->'actionKey'); rid:=public.sampling_uuid(p_input->'requestId');
 PERFORM public.sampling_int(p_input->'expectedRevision');
 IF jsonb_typeof(p_input->'confirmationCode') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||k::text,0));
 SELECT * INTO rec FROM public.sampling_deletion_receipts WHERE actor_id=actor AND action_key=k;
 IF FOUND THEN IF rec.input IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF; RETURN rec.result; END IF;
 IF EXISTS(SELECT 1 FROM public.sampling_action_receipts WHERE actor_id=actor AND action_key=k) THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF req.sample_code IS DISTINCT FROM p_input->>'confirmationCode' THEN RAISE EXCEPTION 'CONFIRMATION_MISMATCH'; END IF;
 -- Same parent lock as mutations/production selection, then attempt locks as billing.
 PERFORM id FROM public.sampling_attempts WHERE request_id=rid ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.sampling_invoice_items i JOIN public.sampling_attempts a ON a.id=i.attempt_id WHERE a.request_id=rid) THEN RAISE EXCEPTION 'SAMPLE_ALREADY_BILLED'; END IF;
 IF EXISTS(SELECT 1 FROM public.production_orders WHERE sampling_bom_snapshot->'source'->>'requestId'=rid::text) THEN RAISE EXCEPTION 'SAMPLE_USED_IN_PRODUCTION'; END IF;
 result:=jsonb_build_object('actionKey',k::text,'requestId',rid::text,'deleted',true);
 INSERT INTO public.sampling_deletion_receipts(actor_id,action_key,request_id,input,result) VALUES(actor,k,rid,p_input,result);
 -- Retain create keys so delayed create retries cannot recreate the deleted request.
 UPDATE public.sampling_action_receipts SET result=jsonb_build_object('actionKey',action_key::text,'requestId',rid::text,'deleted',true),input=CASE WHEN action_type='create' THEN input ELSE jsonb_build_object('deleted',true) END WHERE request_id=rid;
 UPDATE public.sampling_requests SET active_attempt_id=NULL WHERE id=rid;
 DELETE FROM public.sampling_bom_revisions WHERE request_id=rid;
 DELETE FROM public.sampling_attempts WHERE request_id=rid;
 DELETE FROM public.sampling_requests WHERE id=rid;
 RETURN result;
END $function$;

-- sampling_save_bom_draft(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_save_bom_draft(p_input jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$ SELECT public.sampling_mutate('draft',p_input) $function$;

-- sampling_start_attempt(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_start_attempt(p_input jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$ SELECT public.sampling_mutate('start',p_input) $function$;

-- staff_settlement_months(p_staff integer, p_until date)
CREATE OR REPLACE FUNCTION public.staff_settlement_months(p_staff integer, p_until date)
 RETURNS TABLE(month date, target numeric, actual numeric, cost numeric, benefit numeric, extra numeric, salary numeric, missing_rate bigint, missing_target boolean, identity_issue boolean, is_final boolean, entries jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH person AS(SELECT r.*,(SELECT count(*) FROM public.register_penjahit x WHERE x.pic_penjahit=r.pic_penjahit)>1 AS ambiguous FROM public.register_penjahit r WHERE r.id=p_staff),
 targets AS(SELECT to_date(t."bulanTahun"||'-01','YYYY-MM-DD') AS month,sum(t.target_monthly) AS target,count(*) AS n FROM public.target_jahit t JOIN person p ON p.pic_penjahit=t.nama WHERE t."bulanTahun"~'^\d{4}-(0[1-9]|1[0-2])$' GROUP BY t."bulanTahun"),
 source AS(SELECT s.*,w.source_order_id,w.product_note,w.product,w.warna,rate.tarif,rate.provenance,date_trunc('month',s.tgl_laporan)::date AS month FROM public.sewing_records s JOIN person p ON p.pic_penjahit=s.pic_penjahit LEFT JOIN public.work_orders w ON w.id=s.work_order_id LEFT JOIN LATERAL public.kpi_resolve_rate(w.source_order_id,s.tgl_laporan,'penjahit') rate ON true WHERE s.tgl_laporan<=p_until),
 ordered AS(SELECT s.*,t.target,coalesce(sum(s.qty_selesai) OVER(PARTITION BY s.month ORDER BY s.tgl_laporan,s.input_at,s.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS previous FROM source s LEFT JOIN targets t ON t.month=s.month),
 allocated AS(SELECT o.*,CASE WHEN o.target IS NULL THEN 0 ELSE greatest(0,o.previous+o.qty_selesai-o.target)-greatest(0,o.previous-o.target) END AS extra FROM ordered o),
 prod AS(SELECT a.month,sum(a.qty_selesai) AS actual,sum(a.qty_selesai*a.tarif) AS cost,sum(a.extra*a.tarif) AS benefit,sum(a.extra) AS extra,count(*) FILTER(WHERE a.tarif IS NULL OR a.qty_selesai<0) AS missing_rate,jsonb_agg(jsonb_build_object('id',a.id,'date',a.tgl_laporan,'inputAt',a.input_at,'pcs',a.qty_selesai,'rate',a.tarif,'provenance',a.provenance,'orderId',a.source_order_id,'productNote',a.product_note,'product',a.product,'warna',a.warna,'extra',a.extra,'cost',a.qty_selesai*a.tarif,'benefit',a.extra*a.tarif) ORDER BY a.tgl_laporan,a.input_at,a.id) AS entries FROM allocated a GROUP BY a.month),
 sal AS(SELECT date_trunc('month',e.entry_date)::date AS month,sum(e.total_payment) AS salary FROM public.expense_entries e WHERE e.staff_id=p_staff AND e.sub_category_name='SALARY' AND e.benefit_payment_id IS NULL AND e.entry_date<=p_until GROUP BY 1),
 months AS(SELECT month FROM targets UNION SELECT month FROM prod UNION SELECT month FROM sal UNION SELECT b.cutoff_month FROM public.staff_benefit_payments b WHERE b.staff_id=p_staff)
 SELECT m.month,t.target,coalesce(pr.actual,0),CASE WHEN coalesce(pr.missing_rate,0)>0 THEN NULL ELSE coalesce(pr.cost,0) END,CASE WHEN coalesce(pr.missing_rate,0)>0 THEN NULL ELSE coalesce(pr.benefit,0) END,coalesce(pr.extra,0),coalesce(s.salary,0),coalesce(pr.missing_rate,0),t.target IS NULL,(p.ambiguous OR coalesce(t.n,0)>1),coalesce(b.status='final',false),coalesce(pr.entries,'[]')
 FROM months m CROSS JOIN person p LEFT JOIN targets t USING(month) LEFT JOIN prod pr USING(month) LEFT JOIN sal s USING(month) LEFT JOIN public.bulan_status b ON b.bulan=m.month
 WHERE m.month<=date_trunc('month',p_until)::date ORDER BY m.month
$function$;

-- staff_settlement_person(p_staff integer, p_until date)
CREATE OR REPLACE FUNCTION public.staff_settlement_person(p_staff integer, p_until date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_rows jsonb;v_pay jsonb;v_r numeric:=0;v_s numeric:=0;v_b numeric:=0;v_p numeric:=0;v_total numeric:=0;v_ok boolean:=true;v_eligible boolean:=true;v_available numeric:=0;v_cutoff date;v_month record;v_result jsonb:='[]';v_fingerprint text;v_name text;v_position text;v_salary_missing boolean;
BEGIN
 SELECT pic_penjahit,posisi INTO v_name,v_position FROM public.register_penjahit WHERE id=p_staff;
 IF NOT FOUND THEN RAISE EXCEPTION 'SETTLEMENT_STAFF_NOT_FOUND';END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.month),'[]') INTO v_rows FROM public.staff_settlement_months(p_staff,p_until) x;
 SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.paid_date,b.created_at,b.id),'[]'),coalesce(sum(b.amount) FILTER(WHERE b.voided_at IS NULL AND b.paid_date<=p_until),0) INTO v_pay,v_total FROM public.staff_benefit_payments b WHERE b.staff_id=p_staff;
 FOR v_month IN SELECT * FROM public.staff_settlement_months(p_staff,p_until) LOOP
  v_r:=v_r+coalesce(v_month.cost,0);v_s:=v_s+v_month.salary;v_b:=v_b+coalesce(v_month.benefit,0);
  -- Allocations are production months, not transfer months. A November transfer
  -- for October remains paid when the user opens October's settlement.
  SELECT coalesce(sum((a->>'amount')::numeric),0) INTO v_p FROM public.staff_benefit_payments b CROSS JOIN LATERAL jsonb_array_elements(b.allocations) a WHERE b.staff_id=p_staff AND b.voided_at IS NULL AND (a->>'month')::date<=v_month.month;
  v_ok:=v_ok AND v_month.missing_rate=0 AND NOT v_month.identity_issue;
  v_salary_missing:=v_month.salary=0 AND (v_month.actual>0 OR coalesce(v_month.target,0)>0);
  v_eligible:=v_eligible AND v_ok AND v_month.is_final AND NOT v_month.missing_target AND NOT v_salary_missing;
  IF v_eligible AND lower(coalesce(v_position,''))='penjahit' THEN
   v_available:=greatest(0,least(v_b-v_p,v_r-v_s-v_p));v_cutoff:=v_month.month;
  ELSE
   -- Later open months do not invalidate the already-final prefix.
   NULL;
  END IF;
  v_result:=v_result||jsonb_build_array(to_jsonb(v_month)||jsonb_build_object('paid',v_p,'debt',CASE WHEN v_ok THEN greatest(0,v_s+v_p-v_r) ELSE NULL END,'grossRemaining',CASE WHEN v_ok THEN greatest(0,v_b-v_p) ELSE NULL END,'payable',CASE WHEN v_ok THEN greatest(0,least(v_b-v_p,v_r-v_s-v_p)) ELSE NULL END,'salaryMissing',v_salary_missing));
 END LOOP;
 -- Global debt includes every actual transfer; no double-count with salary.
 v_fingerprint:=md5(jsonb_build_object('months',v_rows,'payments',v_pay)::text);
 RETURN jsonb_build_object('staffId',p_staff,'nama',v_name,'posisi',v_position,'months',v_result,'payments',v_pay,'cost',CASE WHEN v_ok THEN v_r ELSE NULL END,'salary',v_s,'benefit',CASE WHEN v_ok THEN v_b ELSE NULL END,'paid',v_total,'debt',CASE WHEN v_ok THEN greatest(0,v_s+v_total-v_r) ELSE NULL END,'payable',CASE WHEN v_ok THEN greatest(0,least(v_b-v_total,v_r-v_s-v_total)) ELSE NULL END,'finalPayable',CASE WHEN v_ok THEN least(v_available,greatest(0,least(v_b-v_total,v_r-v_s-v_total))) ELSE 0 END,'cutoff',v_cutoff,'complete',v_ok,'fingerprint',v_fingerprint,'enabled',(SELECT enabled FROM public.staff_settlement_release WHERE id));
END $function$;

-- staff_benefit_pay_candidate(p_staff integer, p_amount integer, p_paid_date date, p_reason text, p_request uuid, p_fingerprint text)
CREATE OR REPLACE FUNCTION public.staff_benefit_pay_candidate(p_staff integer, p_amount integer, p_paid_date date, p_reason text, p_request uuid, p_fingerprint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_person jsonb;v_previous public.staff_benefit_payments;v_cutoff date;v_id uuid:=gen_random_uuid();v_expense bigint;v_category bigint;v_name text;v_actor text;v_left numeric;v_alloc jsonb:='[]';v_month record;v_used numeric;v_take numeric;
BEGIN
 IF auth.uid() IS NULL OR NOT(public.is_owner() OR public.is_finance()) THEN RAISE EXCEPTION 'SETTLEMENT_FORBIDDEN' USING ERRCODE='42501';END IF;
 
 IF p_request IS NULL OR p_staff IS NULL OR p_amount IS NULL OR p_amount<=0 OR p_paid_date IS NULL OR p_paid_date>current_date OR length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'BENEFIT_INVALID_INPUT';END IF;
 PERFORM public.kpi_write_gate();
 SELECT * INTO v_previous FROM public.staff_benefit_payments WHERE request_id=p_request;
 IF FOUND THEN
  IF v_previous.staff_id<>p_staff OR v_previous.amount<>p_amount OR v_previous.paid_date<>p_paid_date OR v_previous.reason<>p_reason OR v_previous.actor<>auth.uid() THEN RAISE EXCEPTION 'BENEFIT_IDEMPOTENCY_CONFLICT';END IF;
  RETURN jsonb_build_object('paymentId',v_previous.id,'expenseId',v_previous.expense_id,'replayed',true);
 END IF;
 v_person:=public.staff_settlement_person(p_staff,current_date);v_cutoff:=(v_person->>'cutoff')::date;
 IF v_person->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'BENEFIT_STALE_BALANCE';END IF;
 IF v_cutoff IS NULL OR p_paid_date<(v_cutoff+interval '1 month - 1 day')::date OR p_amount>coalesce((v_person->>'finalPayable')::numeric,0) THEN RAISE EXCEPTION 'BENEFIT_INSUFFICIENT_FINAL_BALANCE';END IF;
 v_left:=p_amount;
 FOR v_month IN SELECT * FROM public.staff_settlement_months(p_staff,current_date) WHERE month<=v_cutoff ORDER BY month LOOP
  SELECT coalesce(sum((a->>'amount')::numeric),0) INTO v_used FROM public.staff_benefit_payments b CROSS JOIN LATERAL jsonb_array_elements(b.allocations) a WHERE b.staff_id=p_staff AND b.voided_at IS NULL AND (a->>'month')::date=v_month.month;
  v_take:=least(v_left,greatest(0,v_month.benefit-v_used));
  IF v_take>0 THEN v_alloc:=v_alloc||jsonb_build_array(jsonb_build_object('month',v_month.month,'amount',v_take));v_left:=v_left-v_take;END IF;
  EXIT WHEN v_left=0;
 END LOOP;
 IF v_left<>0 THEN RAISE EXCEPTION 'BENEFIT_ALLOCATION_MISMATCH';END IF;
 SELECT b.id INTO v_category FROM public.expense_categories b JOIN public.expense_categories m ON m.id=b.parent_id JOIN public.expense_categories t ON t.id=m.parent_id WHERE b.level='sub' AND b.name='BENEFIT' AND m.name='MANPOWER' AND t.name='EXPENSE' AND b.is_active;
 IF v_category IS NULL THEN RAISE EXCEPTION 'BENEFIT_CATEGORY_MISSING';END IF;
 SELECT pic_penjahit INTO v_name FROM public.register_penjahit WHERE id=p_staff;
 SELECT display_name INTO v_actor FROM public.profiles WHERE id=auth.uid();
 PERFORM set_config('staff.benefit_write','yes',true);
 INSERT INTO public.expense_entries(entry_date,category_id,item_id,type_name,main_category_name,sub_category_name,item_name,category_path,note,input_by,vendor_id,vendor_name,staff_id,quantity,unit_price,shipping_admin,discount_cashback,flow_transaction,nama_barang,pic,benefit_payment_id)
 VALUES(p_paid_date,v_category,NULL,'EXPENSE','MANPOWER','BENEFIT','','EXPENSE > MANPOWER > BENEFIT',p_reason,v_actor,NULL,v_name,p_staff,1,p_amount,0,0,'Cash','Benefit produksi',v_actor,v_id) RETURNING id INTO v_expense;
 INSERT INTO public.staff_benefit_payments(id,staff_id,expense_id,cutoff_month,paid_date,amount,reason,actor,request_id,allocations) VALUES(v_id,p_staff,v_expense,v_cutoff,p_paid_date,p_amount,p_reason,auth.uid(),p_request,v_alloc);
 PERFORM set_config('staff.benefit_write','',true);
 RETURN jsonb_build_object('paymentId',v_id,'expenseId',v_expense,'replayed',false);
END $function$;

-- staff_benefit_pay(p_staff integer, p_amount integer, p_paid_date date, p_reason text, p_request uuid, p_fingerprint text)
CREATE OR REPLACE FUNCTION public.staff_benefit_pay(p_staff integer, p_amount integer, p_paid_date date, p_reason text, p_request uuid, p_fingerprint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF auth.uid() IS NULL OR NOT(public.is_owner() OR public.is_finance()) THEN RAISE EXCEPTION 'SETTLEMENT_FORBIDDEN' USING ERRCODE='42501';END IF;
 IF NOT(SELECT enabled FROM public.staff_settlement_release WHERE id) THEN RAISE EXCEPTION 'BENEFIT_PAYMENT_PENDING_VERIFICATION';END IF;
 RETURN public.staff_benefit_pay_candidate(p_staff,p_amount,p_paid_date,p_reason,p_request,p_fingerprint);
END $function$;

-- staff_benefit_void(p_payment uuid, p_reason text)
CREATE OR REPLACE FUNCTION public.staff_benefit_void(p_payment uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v public.staff_benefit_payments;
BEGIN
 IF auth.uid() IS NULL OR NOT(public.is_owner() OR public.is_finance()) THEN RAISE EXCEPTION 'SETTLEMENT_FORBIDDEN' USING ERRCODE='42501';END IF;
 IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'BENEFIT_REASON_REQUIRED';END IF;
 PERFORM public.kpi_write_gate();SELECT * INTO v FROM public.staff_benefit_payments WHERE id=p_payment FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'BENEFIT_PAYMENT_NOT_FOUND';END IF;
 IF v.voided_at IS NOT NULL THEN RETURN;END IF;
 IF EXISTS(SELECT FROM public.expense_entries WHERE id=v.expense_id AND (proof_path IS NOT NULL OR proof_payment_path IS NOT NULL)) THEN RAISE EXCEPTION 'BENEFIT_PROOF_REQUIRES_CLEANUP';END IF;
 PERFORM set_config('staff.benefit_write','yes',true);PERFORM set_config('kpi.audit_reason',p_reason,true);
 UPDATE public.expense_entries SET benefit_payment_id=NULL WHERE id=v.expense_id;
 UPDATE public.staff_benefit_payments SET voided_at=now(),void_reason=p_reason,void_actor=auth.uid(),original_expense_id=expense_id,expense_id=NULL WHERE id=p_payment;
 DELETE FROM public.expense_entries WHERE id=v.expense_id;
 PERFORM set_config('staff.benefit_write','',true);
END $function$;

-- staff_settlement_read(p_staff integer)
CREATE OR REPLACE FUNCTION public.staff_settlement_read(p_staff integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT(public.is_owner() OR public.is_finance()) THEN RAISE EXCEPTION 'SETTLEMENT_FORBIDDEN' USING ERRCODE='42501';END IF;
 SELECT coalesce(jsonb_agg(public.staff_settlement_person(r.id,current_date) ORDER BY r.id),'[]') INTO result FROM public.register_penjahit r WHERE (p_staff IS NULL OR r.id=p_staff) AND (lower(coalesce(r.posisi,''))='penjahit' OR EXISTS(SELECT FROM public.target_jahit t WHERE t.nama=r.pic_penjahit) OR EXISTS(SELECT FROM public.staff_benefit_payments b WHERE b.staff_id=r.id));
 RETURN result;
END $function$;

-- ===== sampling_media_reserve / sampling_media_verify (dari repo, tidak ada di lokal) =====

-- sampling_media_reserve(p_input jsonb)
CREATE OR REPLACE FUNCTION public.sampling_media_reserve(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=public.sampling_require_role(false); rid uuid; aid uuid; p text; ct text; sz bigint; ext text; req public.sampling_requests%ROWTYPE; obj public.sampling_media_objects%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role IN ('owner','inventory','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.sampling_check_keys(p_input,ARRAY['requestId','attemptId','path','contentType','sizeBytes']);
 rid:=public.sampling_uuid(p_input->'requestId'); aid:=public.sampling_uuid(p_input->'attemptId'); p:=p_input->>'path'; ct:=p_input->>'contentType';
 IF jsonb_typeof(p_input->'sizeBytes') IS DISTINCT FROM 'number' OR (p_input->>'sizeBytes') !~ '^[1-9][0-9]{0,7}$' THEN RAISE EXCEPTION 'INVALID_INPUT: size'; END IF;
 sz:=(p_input->>'sizeBytes')::bigint;
 ext:=CASE ct WHEN 'image/jpeg' THEN 'jpe?g' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' WHEN 'video/mp4' THEN 'mp4' WHEN 'video/webm' THEN 'webm' END;
 IF jsonb_typeof(p_input->'path') IS DISTINCT FROM 'string' OR jsonb_typeof(p_input->'contentType') IS DISTINCT FROM 'string' OR ext IS NULL OR sz>20971520 OR p !~ ('^'||rid::text||'/'||aid::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.('||ext||')$') THEN RAISE EXCEPTION 'INVALID_INPUT: media'; END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.stage<>'PROGRESS' OR req.active_attempt_id IS DISTINCT FROM aid OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=aid AND request_id=rid AND stage='PROGRESS' AND decision IS NULL) THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 IF EXISTS(SELECT 1 FROM public.deletion_cleanup_jobs j,jsonb_array_elements(j.original_files) f WHERE f->>'bucket'='sampling-evidence' AND f->>'path'=p) THEN RAISE EXCEPTION 'MEDIA_KEY_RETIRED'; END IF;
 SELECT * INTO obj FROM public.sampling_media_objects WHERE path=p;
 IF FOUND THEN
  IF obj.request_id<>rid OR obj.attempt_id<>aid OR obj.actor_id<>actor OR obj.content_type<>ct OR obj.size_bytes<>sz THEN RAISE EXCEPTION 'MEDIA_RESERVATION_MISMATCH'; END IF;
 ELSE
  INSERT INTO public.sampling_media_objects(path,request_id,attempt_id,actor_id,content_type,size_bytes) VALUES(p,rid,aid,actor,ct,sz);
 END IF;
 RETURN jsonb_build_object('requestId',rid,'attemptId',aid,'path',p,'actorId',actor,'contentType',ct,'sizeBytes',sz);
END $$;

-- sampling_media_verify(p_actor uuid,p_path text,p_etag text,p_size_bytes bigint,p_content_type text)
CREATE OR REPLACE FUNCTION public.sampling_media_verify(p_actor uuid,p_path text,p_etag text,p_size_bytes bigint,p_content_type text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE obj public.sampling_media_objects%ROWTYPE; req public.sampling_requests%ROWTYPE;
BEGIN
 SELECT * INTO obj FROM public.sampling_media_objects WHERE path=p_path;
 IF NOT FOUND THEN RAISE EXCEPTION 'UNVERIFIED_MEDIA'; END IF;
 SELECT * INTO req FROM public.sampling_requests WHERE id=obj.request_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF req.stage<>'PROGRESS' OR req.active_attempt_id IS DISTINCT FROM obj.attempt_id OR NOT EXISTS(SELECT 1 FROM public.sampling_attempts WHERE id=obj.attempt_id AND request_id=req.id AND stage='PROGRESS' AND decision IS NULL) THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND role IN ('owner','inventory','finance')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_actor IS DISTINCT FROM obj.actor_id OR p_size_bytes IS DISTINCT FROM obj.size_bytes OR p_content_type IS DISTINCT FROM obj.content_type OR nullif(btrim(p_etag),'') IS NULL OR length(p_etag)>256 OR (obj.etag IS NOT NULL AND obj.etag<>p_etag) THEN RAISE EXCEPTION 'MEDIA_VERIFICATION_MISMATCH'; END IF;
 UPDATE public.sampling_media_objects SET etag=p_etag,verified_at=COALESCE(verified_at,clock_timestamp()) WHERE path=p_path;
 RETURN jsonb_build_object('requestId',obj.request_id,'attemptId',obj.attempt_id,'path',p_path,'actorId',p_actor,'contentType',obj.content_type,'sizeBytes',obj.size_bytes);
END $$;

-- ===== verifier-lock patch (2026-11-13-sampling-verifier-lock.sql verbatim) =====
-- Reread attestation after the shared parent lock, serializing concurrent ETags.
DO $$ DECLARE f text; anchor text:='IF req.stage<>''PROGRESS'''; BEGIN
 SELECT pg_get_functiondef('public.sampling_media_verify(uuid,text,text,bigint,text)'::regprocedure) INTO f;
 IF position(anchor IN f)=0 THEN RAISE EXCEPTION 'verifier lock anchor changed'; END IF;
 EXECUTE replace(f,anchor,'SELECT * INTO obj FROM public.sampling_media_objects WHERE path=p_path;
 IF NOT FOUND THEN RAISE EXCEPTION ''UNVERIFIED_MEDIA''; END IF;
 IF req.stage<>''PROGRESS''');
END $$;


-- ===== tambahan parent 2026-12-16: cancel_production_orders + price_register_last_price (efektif lokal, pg_get_functiondef) =====
CREATE OR REPLACE FUNCTION public.cancel_production_orders(p_production_order_ids text[], p_actor text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id text;
  v_po public.production_orders%ROWTYPE;
  v_cancelled integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_reason text;
BEGIN
  IF auth.uid() IS NULL AND session_user NOT IN ('postgres', 'service_role') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Authentication required';
  END IF;

  IF p_production_order_ids IS NULL OR array_length(p_production_order_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('cancelled', 0, 'skipped', v_skipped);
  END IF;

  FOREACH v_id IN ARRAY p_production_order_ids
  LOOP
    SELECT * INTO v_po
    FROM public.production_orders
    WHERE id = v_id
    FOR UPDATE;

    IF NOT FOUND THEN
      v_skipped := v_skipped || jsonb_build_object('id', v_id, 'reason', 'Order tidak ditemukan');
      CONTINUE;
    END IF;

    -- Alasan ditentukan dulu supaya pesannya spesifik, bukan generik.
    v_reason := CASE
      WHEN v_po.status = 'CANCELLED' THEN 'Sudah dibatalkan'
      WHEN v_po.status <> 'DRAFT' THEN 'Status bukan Draft'
      WHEN EXISTS (SELECT 1 FROM public.work_orders wo WHERE wo.source_order_id = v_po.id) THEN 'Sudah di-Pull'
      WHEN public.production_order_has_progress(v_po.id) THEN 'Sudah ada progres produksi atau invoice'
      ELSE NULL
    END;

    IF v_reason IS NOT NULL THEN
      v_skipped := v_skipped || jsonb_build_object(
        'id', v_po.id,
        'productionCode', v_po.product_note,
        'reason', v_reason
      );
      CONTINUE;
    END IF;

    UPDATE public.production_orders
    SET status = 'CANCELLED'
    WHERE id = v_po.id;

    -- audit_logs tidak punya kolom table_name/action: kolomnya adalah
    -- phase, record_id, field, old_value, new_value, changed_by, reason.
    -- Diverifikasi lewat information_schema sebelum ditulis.
    INSERT INTO public.audit_logs (phase, record_id, field, old_value, new_value, changed_by, reason)
    VALUES (
      'order_entry',
      v_po.id,
      'status',
      v_po.status,
      'CANCELLED',
      btrim(p_actor),
      'Pembatalan massal dari halaman Order Entry'
    );

    v_cancelled := v_cancelled + 1;
  END LOOP;

  RETURN jsonb_build_object('cancelled', v_cancelled, 'skipped', v_skipped);
END;
$function$;
CREATE OR REPLACE FUNCTION public.price_register_last_price(p_product_id text, p_brand text, p_product text, p_exclude_order_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_row public.register_harga%ROWTYPE;
  v_matched_by text := 'product_id';
BEGIN
  IF auth.uid() IS NULL AND session_user NOT IN ('postgres', 'service_role') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Authentication required';
  END IF;

  -- (a) Product ID sama persis setelah dinormalisasi.
  IF NULLIF(btrim(COALESCE(p_product_id, '')), '') IS NOT NULL THEN
    SELECT rh.* INTO v_row
    FROM public.register_harga rh
    WHERE upper(replace(btrim(COALESCE(rh.product_id, '')), ' ', ''))
        = upper(replace(btrim(p_product_id), ' ', ''))
      AND (
        NULLIF(btrim(COALESCE(p_exclude_order_id, '')), '') IS NULL
        OR rh.production_order_id <> p_exclude_order_id
      )
    ORDER BY rh.saved_at DESC, rh.id DESC
    LIMIT 1;
  END IF;

  -- (b) Fallback: Client + Nama Produk.
  -- Pemeriksaan pakai v_row.id IS NULL, bukan NOT FOUND: FOUND hanya bergeser
  -- bila statement SELECT benar-benar dijalankan, jadi nilainya tidak bisa
  -- dipakai ketika cabang (a) dilewati karena Product ID kosong.
  IF v_row.id IS NULL THEN
    v_matched_by := 'product';
    IF NULLIF(btrim(COALESCE(p_brand, '')), '') IS NOT NULL
       AND NULLIF(btrim(COALESCE(p_product, '')), '') IS NOT NULL THEN
      SELECT rh.* INTO v_row
      FROM public.register_harga rh
      WHERE lower(btrim(COALESCE(rh.brand, ''))) = lower(btrim(p_brand))
        AND lower(btrim(COALESCE(rh.product, ''))) = lower(btrim(p_product))
        AND (
          NULLIF(btrim(COALESCE(p_exclude_order_id, '')), '') IS NULL
          OR rh.production_order_id <> p_exclude_order_id
        )
      ORDER BY rh.saved_at DESC, rh.id DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_row.id IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'production_order_id', v_row.production_order_id,
    'production_code', v_row.production_code,
    'product_id', v_row.product_id,
    'product', v_row.product,
    'brand', v_row.brand,
    'total_per_piece', v_row.total_per_piece,
    'saved_at', v_row.saved_at,
    'matched_by', v_matched_by,
    'components', v_row.components
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_production_orders(p_production_order_ids text[], p_actor text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_production_orders(p_production_order_ids text[], p_actor text) TO authenticated;
REVOKE ALL ON FUNCTION public.price_register_last_price(p_product_id text, p_brand text, p_product text, p_exclude_order_id text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.price_register_last_price(p_product_id text, p_brand text, p_product text, p_exclude_order_id text) TO authenticated;



-- ===== tambahan parent 2026-12-16: pull_production_order_to_konveksi (efektif lokal; tidak memanggil order_entry_save/get) =====
CREATE OR REPLACE FUNCTION public.pull_production_order_to_konveksi(p_production_order_id text, p_pulled_by text)
 RETURNS SETOF work_orders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_po public.production_orders%ROWTYPE;
  v_variation public.production_order_variations%ROWTYPE;
  v_pulled_at timestamptz;
BEGIN
  IF auth.uid() IS NULL AND session_user NOT IN ('postgres', 'service_role') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Authentication required';
  END IF;

  SELECT * INTO v_po
  FROM public.production_orders
  WHERE id = p_production_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Order tidak ditemukan';
  END IF;

  IF v_po.status NOT IN ('DRAFT', 'PULLED') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Order tidak dapat dimulai dari status saat ini';
  END IF;

  IF NOT public.production_order_price_is_complete(v_po.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ORDER_PRICE_INCOMPLETE';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.production_order_variations pov
    WHERE pov.production_order_id = v_po.id
  ) OR EXISTS (
    SELECT 1 FROM public.production_order_variations pov
    WHERE pov.production_order_id = v_po.id
      AND pov.legacy_needs_review
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'ORDER_VARIATIONS_INCOMPLETE';
  END IF;

  PERFORM 1
  FROM public.work_orders
  WHERE source_order_id = v_po.id
  FOR UPDATE;

  v_pulled_at := COALESCE(v_po.pulled_at, now());

  FOR v_variation IN
    SELECT *
    FROM public.production_order_variations
    WHERE production_order_id = v_po.id
    ORDER BY sort_order, created_at
  LOOP
    INSERT INTO public.work_orders (
      id, work_code, source_order_id, source_variation_id, product_note,
      client_production_code, product, product_id, variation_id, information_variation, warna, size,
      brand, quantity, prod_status, invoice_status, created_by, created_at, pulled_at
    ) VALUES (
      'WO-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
      v_variation.work_code,
      v_po.id,
      v_variation.id,
      v_po.product_note,
      v_po.client_production_code,
      v_po.product,
      v_po.product_id,
      v_variation.variation_id,
      'Colour: ' || v_variation.color || ' Size: ' || v_variation.size,
      v_variation.color,
      v_variation.size,
      v_po.brand,
      v_variation.quantity,
      'NEW',
      'NONE',
      btrim(p_pulled_by),
      now(),
      v_pulled_at
    )
    ON CONFLICT (source_variation_id) WHERE source_variation_id IS NOT NULL
    DO NOTHING;
  END LOOP;

  UPDATE public.work_orders wo
  SET client_production_code = v_po.client_production_code
  WHERE wo.source_order_id = v_po.id
    AND wo.client_production_code IS NULL
    AND v_po.client_production_code IS NOT NULL;

  UPDATE public.production_orders
  SET status = 'PULLED', pulled_at = v_pulled_at, pulled_by = btrim(p_pulled_by)
  WHERE id = v_po.id;

  RETURN QUERY
  SELECT wo.*
  FROM public.work_orders wo
  WHERE wo.source_order_id = v_po.id
  ORDER BY wo.created_at, wo.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.pull_production_order_to_konveksi(p_production_order_id text, p_pulled_by text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pull_production_order_to_konveksi(p_production_order_id text, p_pulled_by text) TO authenticated;

-- ===== grants =====
REVOKE ALL ON FUNCTION public.is_finance() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_finance() TO authenticated;
REVOKE ALL ON FUNCTION public.is_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_owner() TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_can_view_team() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_can_view_team() TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_delete_blockers(p_rows jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_delete_blockers(p_rows jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_delete_blockers_before_benefit(p_rows jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_delete_blockers_before_benefit(p_rows jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_legacy_pribadi(p_dari date, p_sampai date, p_orang_id integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_legacy_pribadi(p_dari date, p_sampai date, p_orang_id integer) TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_person_entries(p_dari date, p_sampai date, p_orang_id integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_person_entries(p_dari date, p_sampai date, p_orang_id integer) TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_produksi_harian(p_dari date, p_sampai date, p_orang_id integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_produksi_harian(p_dari date, p_sampai date, p_orang_id integer) TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_resolve_rate(p_order text, p_date date, p_divisi text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_resolve_rate(p_order text, p_date date, p_divisi text) TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_save_price_version(p_order text, p_from date, p_components jsonb, p_reason text, p_id uuid, p_revision integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_save_price_version(p_order text, p_from date, p_components jsonb, p_reason text, p_id uuid, p_revision integer) TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_save_setting(p_kind text, p_data jsonb, p_reason text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_save_setting(p_kind text, p_data jsonb, p_reason text) TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_tarif_entries(p_dari date, p_sampai date, p_orang_id integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_tarif_entries(p_dari date, p_sampai date, p_orang_id integer) TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_upah_pribadi(p_dari date, p_sampai date, p_orang_id integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_upah_pribadi(p_dari date, p_sampai date, p_orang_id integer) TO authenticated;
REVOKE ALL ON FUNCTION public.kpi_write_gate() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_write_gate() TO authenticated;
REVOKE ALL ON FUNCTION public.material_catalog_list(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.material_catalog_list(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.material_catalog_project(p_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.material_catalog_project(p_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.material_catalog_save(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.material_catalog_save(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.order_entry_sample_action_get(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_entry_sample_action_get(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.order_entry_save_sample_once(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_entry_save_sample_once(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.order_entry_save_with_sample(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_entry_save_with_sample(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.order_entry_set_variation_photo(p_variation_id uuid, p_photo_path text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_entry_set_variation_photo(p_variation_id uuid, p_photo_path text) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_ack_cleanup(p_job_id uuid, p_lease_token uuid, p_deleted_files jsonb, p_error text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_ack_cleanup(p_job_id uuid, p_lease_token uuid, p_deleted_files jsonb, p_error text) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_allowed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_allowed() TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_attachment(p_module text, p_id text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_attachment(p_module text, p_id text) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_authorize_media(p_user_id uuid, p_bucket text, p_paths text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_authorize_media(p_user_id uuid, p_bucket text, p_paths text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_claim_cleanup(p_job_ids uuid[], p_user_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_claim_cleanup(p_job_ids uuid[], p_user_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_execute(p_module text, p_ids text[], p_fingerprint text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_execute(p_module text, p_ids text[], p_fingerprint text) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_file_referenced(p_bucket text, p_path text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_file_referenced(p_bucket text, p_path text) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_files(p_graph jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_files(p_graph jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_graph(p_module text, p_ids text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_graph(p_module text, p_ids text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_ids(p_rows jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_ids(p_rows jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_invoice_sequence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_invoice_sequence() TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_modules() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_modules() TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_pending_cleanup() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_pending_cleanup() TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_preview(p_module text, p_ids text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_preview(p_module text, p_ids text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_recompute(p_wo text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_recompute(p_wo text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.permanent_delete_rows(p_table text, p_ids text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_rows(p_table text, p_ids text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.production_preparation_save(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_preparation_save(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_action_get(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_action_get(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_audit(p_value jsonb, p_actor uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_audit(p_value jsonb, p_actor uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_billing_get(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_billing_get(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_confirm_bom(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_confirm_bom(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_create_request(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_create_request(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_date(p_value jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_date(p_value jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_get(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_get(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_int(p_value jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_int(p_value jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_invoice_get(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_invoice_get(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_invoice_issue(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_invoice_issue(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_invoice_project(p_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_invoice_project(p_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_media_reserve(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_media_reserve(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_media_verify(p_actor uuid,p_path text,p_etag text,p_size_bytes bigint,p_content_type text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_media_verify(p_actor uuid,p_path text,p_etag text,p_size_bytes bigint,p_content_type text) TO service_role;
REVOKE ALL ON FUNCTION public.sampling_mutate(p_action text, p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_mutate(p_action text, p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_project(p_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_project(p_id uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_record_decision(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_record_decision(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_request_delete(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_request_delete(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_save_bom_draft(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_save_bom_draft(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_start_attempt(p_input jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_start_attempt(p_input jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_uuid(p_value jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_uuid(p_value jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_validate_request_details(p_details jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_validate_request_details(p_details jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.sampling_validate_sourced_lines(p_lines jsonb, p_source text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sampling_validate_sourced_lines(p_lines jsonb, p_source text) TO authenticated;
REVOKE ALL ON FUNCTION public.staff_benefit_pay(p_staff integer, p_amount integer, p_paid_date date, p_reason text, p_request uuid, p_fingerprint text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_benefit_pay(p_staff integer, p_amount integer, p_paid_date date, p_reason text, p_request uuid, p_fingerprint text) TO authenticated;
REVOKE ALL ON FUNCTION public.staff_benefit_pay_candidate(p_staff integer, p_amount integer, p_paid_date date, p_reason text, p_request uuid, p_fingerprint text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_benefit_pay_candidate(p_staff integer, p_amount integer, p_paid_date date, p_reason text, p_request uuid, p_fingerprint text) TO authenticated;
REVOKE ALL ON FUNCTION public.staff_benefit_void(p_payment uuid, p_reason text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_benefit_void(p_payment uuid, p_reason text) TO authenticated;
REVOKE ALL ON FUNCTION public.staff_settlement_months(p_staff integer, p_until date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_settlement_months(p_staff integer, p_until date) TO authenticated;
REVOKE ALL ON FUNCTION public.staff_settlement_person(p_staff integer, p_until date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_settlement_person(p_staff integer, p_until date) TO authenticated;
REVOKE ALL ON FUNCTION public.staff_settlement_read(p_staff integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_settlement_read(p_staff integer) TO authenticated;
REVOKE ALL ON FUNCTION public.storage_object_exists(p_bucket text, p_name text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.storage_object_exists(p_bucket text, p_name text) TO authenticated;
DO $$
DECLARE v_missing text;
BEGIN
  SELECT string_agg(x, ', ') INTO v_missing FROM unnest(ARRAY['permanent_delete_attachment','permanent_delete_execute','permanent_delete_invoice_sequence','permanent_delete_pending_cleanup','permanent_delete_preview','permanent_delete_ack_cleanup','permanent_delete_claim_cleanup','permanent_delete_authorize_media','sampling_get','sampling_action_get','sampling_create_request','sampling_start_attempt','sampling_save_bom_draft','sampling_confirm_bom','sampling_record_decision','sampling_request_delete','sampling_billing_get','sampling_invoice_get','sampling_invoice_issue','sampling_media_reserve','sampling_media_verify','production_preparation_save','order_entry_sample_action_get','order_entry_save_sample_once','order_entry_set_variation_photo','material_catalog_list','material_catalog_save','kpi_legacy_pribadi','kpi_save_price_version','kpi_save_setting','kpi_tarif_entries','kpi_upah_pribadi','staff_benefit_pay','staff_benefit_void','staff_settlement_read','cancel_production_orders','price_register_last_price','pull_production_order_to_konveksi']) AS x WHERE NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname=x);
  IF v_missing IS NOT NULL THEN RAISE WARNING 'TRANCHE B BELUM LENGKAP, hilang: %', v_missing; ELSE RAISE NOTICE 'TRANCHE B OK: 38 nama fungsi terverifikasi ada'; END IF;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
