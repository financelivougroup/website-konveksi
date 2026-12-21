BEGIN;
SET LOCAL lock_timeout='4s';
CREATE OR REPLACE FUNCTION public.control_audit(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE q text:=trim(p_input->>'query'); sz int:=least(100,greatest(1,(p_input->>'size')::int)); page_no int:=greatest(1,(p_input->>'page')::int);
BEGIN
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=auth.uid() AND role IN ('owner','finance')) THEN RAISE insufficient_privilege; END IF;
 RETURN (WITH matched AS (SELECT id,at,actor,role,action,entity,ref,prev AS before,post AS after FROM public.control_events
 WHERE (NOT (p_input ? 'entities') OR entity IN (SELECT jsonb_array_elements_text(p_input->'entities')))
 AND (nullif(p_input->>'from','') IS NULL OR at >= (nullif(p_input->>'from','')::date::timestamp AT TIME ZONE 'Asia/Jakarta'))
 AND (nullif(p_input->>'to','') IS NULL OR at < ((nullif(p_input->>'to','')::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
 AND (nullif(p_input->>'action','') IS NULL OR action=p_input->>'action')
 AND (coalesce(q,'')='' OR strpos(lower(concat_ws(' ',actor,role,entity,ref,action,prev::text,post::text)),lower(q))>0))
 SELECT jsonb_build_object('total',(SELECT count(*) FROM matched),'rows',coalesce((SELECT jsonb_agg(s ORDER BY at DESC,id DESC) FROM (SELECT * FROM matched ORDER BY at DESC,id DESC LIMIT sz OFFSET (page_no-1)::bigint*sz) s),'[]')));
END $function$
;
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.master_products FOR EACH ROW EXECUTE FUNCTION public.control_capture('product,brand,category,status_product,design_revision,warning_stock','kode_produk');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.register_client FOR EACH ROW EXECUTE FUNCTION public.control_capture('nama_client,status','kode_client');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.vendors FOR EACH ROW EXECUTE FUNCTION public.control_capture('nama,status','id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.register_penjahit FOR EACH ROW EXECUTE FUNCTION public.control_capture('pic_penjahit,status,posisi','id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.planning_produksi FOR EACH ROW EXECUTE FUNCTION public.control_capture('product,warna,size,qty,bulan_target,status','product_note');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.target_jahit FOR EACH ROW EXECUTE FUNCTION public.control_capture('bulanTahun,target_monthly,target_daily,benefit_per_pcs,posisi','id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.target_jahit_detail FOR EACH ROW EXECUTE FUNCTION public.control_capture('qty_target,qty_realisasi,harga_jahit,harga_obras','product_note');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.expense_categories FOR EACH ROW EXECUTE FUNCTION public.control_capture('name,level,is_active,parent_id','id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.complain_penalti FOR EACH ROW EXECUTE FUNCTION public.control_capture('pcs,tanggal,status,tingkat,poin,potongan_per_pcs','work_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.material_catalog FOR EACH ROW EXECUTE FUNCTION public.control_capture('category,unit,active,revision,name','material_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.qr_operator_batch_approvals FOR EACH ROW EXECUTE FUNCTION public.control_capture('approved_at,batch_issued_at','order_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.qr_operator_enrolled_orders FOR EACH ROW EXECUTE FUNCTION public.control_capture('requires_kancing','order_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.pancake_stock_items FOR EACH ROW EXECUTE FUNCTION public.control_capture('variation_id,quantity,remain_quantity,gross_price','product_note');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.pancake_products FOR EACH ROW EXECUTE FUNCTION public.control_capture('name,brand_name,status_product,is_published,deleted_at','custom_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.daftar_libur FOR EACH ROW EXECUTE FUNCTION public.control_capture('hari,is_national','tanggal');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.selesai_jahit FOR EACH ROW EXECUTE FUNCTION public.control_capture('total_selesai_jahit,tanggal_laporan','work_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.target_biaya FOR EACH ROW EXECUTE FUNCTION public.control_capture('divisi,bulan,target_per_pcs','id');
NOTIFY pgrst,'reload schema';
COMMIT;
