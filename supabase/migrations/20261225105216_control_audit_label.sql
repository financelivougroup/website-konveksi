-- Activity Log: referensi yang bisa dibaca untuk catatan yang merujuk ID internal.
-- control_events tidak diubah. Label dihitung saat dibaca, jadi berlaku juga untuk riwayat lama.
CREATE OR REPLACE FUNCTION public.control_ref_label(p_entity text, p_ref text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $fn$
  WITH k AS (
    SELECT CASE WHEN pg_input_is_valid(p_ref, 'uuid') THEN p_ref::uuid END AS u,
           CASE WHEN pg_input_is_valid(p_ref, 'bigint') THEN p_ref::bigint END AS n
  )
  SELECT CASE
    WHEN p_entity IN ('cutting_records', 'finishing_records')
      THEN (SELECT w.work_code FROM public.work_orders w WHERE w.id = p_ref)
    WHEN p_entity IN ('receive_deliveries', 'production_order_prices', 'production_material_receipt_lines', 'delivery_closures',
                      'kpi_price_versions', 'qr_operator_batch_approvals', 'qr_operator_enrolled_orders')
      THEN (SELECT o.product_note FROM public.production_orders o WHERE o.id = p_ref)
    WHEN p_entity = 'production_order_price_components'
      THEN (SELECT o.product_note FROM public.production_order_prices p JOIN public.production_orders o ON o.id = p.production_order_id WHERE p.id = k.u)
    WHEN p_entity = 'material_lots'
      THEN (SELECT o.product_note FROM public.production_orders o WHERE o.id = split_part(p_ref, '/', 1))
    WHEN p_entity IN ('material_movements', 'material_counts')
      THEN (SELECT concat_ws(' · ', l.material, (SELECT o.product_note FROM public.production_orders o WHERE o.id = split_part(l.lot, '/', 1)))
              FROM public.material_lots l WHERE l.id = k.u)
    WHEN p_entity = 'expense_approvals'
      THEN (SELECT coalesce(nullif(e.request_no, ''), e.payload->>'item_name') FROM public.expense_approvals e WHERE e.id = k.u)
    WHEN p_entity = 'expense_entries'
      THEN (SELECT concat_ws(' · ', e.item_name, e.vendor_name) FROM public.expense_entries e WHERE e.id = k.n)
    WHEN p_entity = 'expense_categories'
      THEN (SELECT c.name FROM public.expense_categories c WHERE c.id = k.n)
    WHEN p_entity IN ('profiles', 'dashboard_access_members')
      THEN (SELECT coalesce(nullif(p.display_name, ''), p.username) FROM public.profiles p WHERE p.id = k.u)
    WHEN p_entity = 'dashboard_access_roles'
      THEN (SELECT r.name FROM public.dashboard_access_roles r WHERE r.id = k.u)
    WHEN p_entity = 'delivery_receipts'
      THEN (SELECT d.number FROM public.delivery_notes d WHERE d.id = k.u)
    WHEN p_entity IN ('invoice_payments', 'payments')
      THEN (SELECT i.invoice_code FROM public.invoices i WHERE i.id = k.u)
    WHEN p_entity = 'sampling_bom_revisions'
      THEN (SELECT s.sample_code FROM public.sampling_requests s WHERE s.id = k.u)
    WHEN p_entity = 'register_penjahit'
      THEN (SELECT r.pic_penjahit FROM public.register_penjahit r WHERE r.id = k.n)
    WHEN p_entity = 'vendors'
      THEN (SELECT v.nama FROM public.vendors v WHERE v.id = k.n)
    WHEN p_entity = 'target_jahit'
      THEN (SELECT concat_ws(' · ', t.nama, t."bulanTahun") FROM public.target_jahit t WHERE t.id = k.n)
    WHEN p_entity = 'target_biaya'
      THEN (SELECT t.divisi FROM public.target_biaya t WHERE t.id = k.n)
  END
  FROM k
$fn$;

REVOKE ALL ON FUNCTION public.control_ref_label(text, text) FROM PUBLIC, anon, authenticated, service_role;

DO $migrasi$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.control_audit(jsonb)'::regprocedure);
  IF position('control_ref_label' in d) = 0 THEN
    n := replace(d, 'FROM (SELECT * FROM matched ORDER BY at DESC,id DESC LIMIT sz OFFSET (page_no-1)::bigint*sz) s)',
      'FROM (SELECT m.*,public.control_ref_label(m.entity,m.ref) AS label FROM (SELECT * FROM matched ORDER BY at DESC,id DESC LIMIT sz OFFSET (page_no-1)::bigint*sz) m) s)');
    IF n = d THEN RAISE EXCEPTION 'control_audit: halaman hasil tidak ditemukan'; END IF;
    d := n;
    n := replace(d, 'concat_ws('' '',actor,role,entity,ref,action,', 'concat_ws('' '',actor,role,entity,ref,public.control_ref_label(entity,ref),action,');
    IF n = d THEN RAISE EXCEPTION 'control_audit: pencarian tidak ditemukan'; END IF;
    EXECUTE n;
  END IF;
END $migrasi$;
