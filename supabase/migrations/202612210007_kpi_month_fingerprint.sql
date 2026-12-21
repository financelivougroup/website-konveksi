-- Fungsi fingerprint bulan KPI yang belum ada di live (dipakai
-- kpi_change_month_internal di 202612210004_internal_control.sql dan
-- kpi_final_snapshots). Definisi diambil dari lokal yang sudah memilikinya.
-- Internal (SECURITY DEFINER), hanya dipanggil dari fungsi lain.

BEGIN;
SET LOCAL lock_timeout='4s';

CREATE OR REPLACE FUNCTION public.kpi_month_fingerprint_before_settlement(p_month date)
RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT md5(jsonb_build_object(
 'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.entry_id,'date',v.tanggal,'source',v.divisi,'person',v.orang_id,'name',v.orang_nama,'pcs',v.pcs,'wo',v.work_order_id,'order',w.source_order_id,'position',r.posisi,'rate',rate.tarif,'provenance',rate.provenance) ORDER BY v.tanggal,v.divisi,v.entry_id)
 FROM public.v_produksi_harian v LEFT JOIN public.work_orders w ON w.id=v.work_order_id LEFT JOIN public.register_penjahit r ON r.id=v.orang_id LEFT JOIN LATERAL public.kpi_resolve_rate(w.source_order_id,v.tanggal,v.divisi) rate ON true WHERE date_trunc('month',v.tanggal)::date=p_month),'[]'::jsonb),
 'targets',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.target_jahit t WHERE t."bulanTahun"=to_char(p_month,'YYYY-MM')),'[]'::jsonb),
 'details',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM public.target_jahit_detail d JOIN public.target_jahit t ON t.id=d.target_jahit_id WHERE t."bulanTahun"=to_char(p_month,'YYYY-MM')),'[]'::jsonb),
 'holidays',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.daftar_libur l WHERE date_trunc('month',l.tanggal)::date=p_month),'[]'::jsonb),
 'costs',coalesce((SELECT jsonb_agg(jsonb_build_object('division',b.divisi,'value',b.target_per_pcs) ORDER BY b.divisi) FROM public.target_biaya b WHERE b.bulan=p_month),'[]'::jsonb),
 'people',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'name',r.pic_penjahit,'position',r.posisi) ORDER BY r.id) FROM public.register_penjahit r WHERE EXISTS(SELECT FROM public.target_jahit t WHERE t."bulanTahun"=to_char(p_month,'YYYY-MM') AND t.nama=r.pic_penjahit)),'[]'::jsonb)
 )::text)
$function$;

CREATE OR REPLACE FUNCTION public.kpi_month_fingerprint_before_ordering(p_month date)
RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT md5(public.kpi_month_fingerprint_before_settlement(p_month)||coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'staff',e.staff_id,'date',e.entry_date,'amount',e.total_payment,'category',e.sub_category_name) ORDER BY e.id)::text FROM public.expense_entries e WHERE e.staff_id IS NOT NULL AND e.sub_category_name='SALARY' AND e.benefit_payment_id IS NULL AND date_trunc('month',e.entry_date)::date=p_month),'[]'))
$function$;

CREATE OR REPLACE FUNCTION public.kpi_month_fingerprint(p_month date)
RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT md5(public.kpi_month_fingerprint_before_ordering(p_month)||coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'input_at',s.input_at) ORDER BY s.id)::text FROM public.sewing_records s WHERE date_trunc('month',s.tgl_laporan)::date=p_month),'[]'))
$function$;

REVOKE ALL ON FUNCTION public.kpi_month_fingerprint(date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.kpi_month_fingerprint_before_ordering(date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.kpi_month_fingerprint_before_settlement(date) FROM PUBLIC, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;