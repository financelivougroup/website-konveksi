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
BEGIN;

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
  ADD COLUMN client_id bigint REFERENCES public.register_client(id),
  ADD COLUMN photo_path text,
  ADD COLUMN pic text,
  ADD COLUMN sampling_attempt_id uuid REFERENCES public.sampling_attempts(id);

ALTER TABLE public.master_products
  ADD CONSTRAINT master_products_client_id_kode_produk_key UNIQUE (client_id, kode_produk),
  ADD CONSTRAINT master_products_sampling_attempt_key UNIQUE (sampling_attempt_id);

CREATE INDEX master_products_client_id_idx ON public.master_products (client_id);

CREATE TABLE public.client_product_counters (
  client_id bigint PRIMARY KEY REFERENCES public.register_client(id),
  last_seq integer NOT NULL DEFAULT 0 CHECK (last_seq >= 0)
);
ALTER TABLE public.client_product_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_product_counters FROM PUBLIC, anon, authenticated;

-- Registry is RPC-only; previous direct grants on master_products are removed.
ALTER TABLE public.master_products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.master_products FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.master_product_require_role(p_write boolean) RETURNS uuid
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
CREATE FUNCTION public.master_product_field(p_input jsonb, p_key text, p_required boolean, p_max integer)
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

CREATE FUNCTION public.master_product_client(p_input jsonb) RETURNS bigint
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
CREATE FUNCTION public.master_product_approval_date(p_decision jsonb) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN (p_decision->'audit'->>'clientReportedDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    THEN (p_decision->'audit'->>'clientReportedDate')::date
  END;
$$;

CREATE FUNCTION public.master_product_approval_at(p_decision jsonb) RETURNS timestamptz
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN (p_decision->'audit'->>'recordedAt') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
    THEN (p_decision->'audit'->>'recordedAt')::timestamptz
  END;
$$;

CREATE FUNCTION public.master_product_project(p public.master_products) RETURNS jsonb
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
CREATE FUNCTION public.master_product_allocate(p_client_id bigint) RETURNS text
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
CREATE FUNCTION public.master_product_register_attempt(p_attempt_id uuid) RETURNS jsonb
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
CREATE FUNCTION public.master_product_on_sampling_approval() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.master_product_register_attempt(NEW.id);
  RETURN NEW;
END $$;

CREATE TRIGGER master_product_sampling_approval_insert
  AFTER INSERT ON public.sampling_attempts
  FOR EACH ROW WHEN (NEW.decision->>'value' = 'APPROVED')
  EXECUTE FUNCTION public.master_product_on_sampling_approval();

CREATE TRIGGER master_product_sampling_approval_update
  AFTER UPDATE OF decision ON public.sampling_attempts
  FOR EACH ROW WHEN (NEW.decision->>'value' = 'APPROVED'
                     AND OLD.decision->>'value' IS DISTINCT FROM 'APPROVED')
  EXECUTE FUNCTION public.master_product_on_sampling_approval();

-- Public auto path for callers that already hold an approved attempt.
CREATE FUNCTION public.master_product_create_from_sampling(p_attempt_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM public.master_product_require_role(true);
  RETURN public.master_product_register_attempt(p_attempt_id);
END $$;

-- Catch-up path: registers every approved attempt that has no product yet, in
-- approval order, so codes follow the approval date rather than insertion order.
CREATE FUNCTION public.master_product_sync_sampling(p_client_id bigint DEFAULT NULL) RETURNS jsonb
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
CREATE FUNCTION public.master_product_create(p_input jsonb) RETURNS jsonb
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

CREATE FUNCTION public.master_product_update(p_input jsonb) RETURNS jsonb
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

CREATE FUNCTION public.master_product_list(p_client_id bigint DEFAULT NULL) RETURNS jsonb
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

COMMIT;
