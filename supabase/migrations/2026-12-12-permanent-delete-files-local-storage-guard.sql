-- Stack Supabase lokal tidak punya skema `storage` (media aplikasi ada di R2),
-- sehingga `public.permanent_delete_files` gagal dibuat dan membuat
-- `permanent_delete_execute` selalu error.
--
-- Ganti referensi langsung ke `storage.objects` dengan helper yang aman:
-- bila skema storage tidak ada, file dianggap hanya milik backend R2.
BEGIN;

CREATE OR REPLACE FUNCTION public.storage_object_exists(p_bucket text, p_name text)
RETURNS boolean
LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp
AS $$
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
$$;

CREATE OR REPLACE FUNCTION public.permanent_delete_files(p_graph jsonb)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
$$;

REVOKE ALL ON FUNCTION public.storage_object_exists(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.permanent_delete_files(jsonb) TO authenticated, service_role;

COMMIT;
