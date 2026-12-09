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
BEGIN;

ALTER TABLE public.master_products
  ADD COLUMN label_issued_at timestamptz,
  ADD COLUMN label_issued_by uuid REFERENCES public.profiles(id),
  ADD COLUMN kode_tertunda boolean NOT NULL DEFAULT false,
  ADD COLUMN kode_tertunda_alasan text;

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

COMMIT;
