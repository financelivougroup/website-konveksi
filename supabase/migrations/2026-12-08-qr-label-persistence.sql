-- Additive QR labels. No backfill, legacy Cutting writes, operator writes, or public scan route.
-- Printing is a UI concern; a token is a random UUID, never a display serial.
-- RPC-only, authenticated with profiles.role owner/inventory. There is no per-client
-- principal on the verified schema; these are internal dashboard label-admin RPCs.
-- qr_tailor_label(tailor id, optional avatar, issue=false) returns
--   {tailorId,tailorCode,name,avatarKey,joinDate,token,issuedAt}.
--   No avatar + issue=false is read-only. First issue mints a single reusable stock
--   token; subsequent print quantities are presentation concerns. joinDate is source data.
-- qr_product_labels_issue(order id) explicitly issues (or replays) one batch and returns
--   {orderId,batchCode,product,quantity,issuedAt}; it does not accept counts or serials.
-- qr_product_labels_get(order id, after serial no=0, limit=100 [1..250]) returns null
--   before issue, or the above fields plus labels[] and nextAfterSerialNo (null at end).
--   Each label is {serialNo,serial,token,workOrderId,variationId,color,size}.
-- Full production code is the display prefix: G is per client, not globally unique.
-- QR_CUTTING_CHANGED means stop reprint and review; no reset/reissue exposed.
-- Rollout hold: konveksi_local currently grants authenticated roles direct legacy
-- writes and lacks the Cutting/lifecycle guards documented in older migrations.
-- The checks below validate persisted state; they cannot prove provenance of a
-- legacy row. Review/restore legacy ACL and stage/production guards before real
-- operator rollout. No changes to those older interfaces are included here.
BEGIN;

CREATE TABLE public.qr_tailor_identities (
  tailor_code text PRIMARY KEY CHECK (tailor_code ~ '^[A-Z0-9-]{1,24}$'),
  tailor_id integer UNIQUE REFERENCES public.register_penjahit(id) ON DELETE SET NULL,
  avatar_key text NOT NULL CHECK (avatar_key IN ('jingga','hijau','biru','ungu')),
  token uuid UNIQUE,
  issued_at timestamptz,
  issued_by uuid,
  CHECK ((token IS NULL) = (issued_at IS NULL) AND (token IS NULL) = (issued_by IS NULL))
);
-- Deleted staff leave a detached identity: neither their code nor stock UUID is recycled.

CREATE TABLE public.qr_product_batches (
  order_id text PRIMARY KEY REFERENCES public.production_orders(id) ON DELETE CASCADE,
  batch_code text NOT NULL CHECK (btrim(batch_code) <> ''),
  product text NOT NULL CHECK (btrim(product) <> ''),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 10000),
  cutting_manifest jsonb NOT NULL CHECK (jsonb_typeof(cutting_manifest) = 'array'),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  issued_by uuid NOT NULL
);
-- Keep display serials unambiguous even if a legacy order code is renamed and
-- reused while the original order's physical labels are still in circulation.
CREATE UNIQUE INDEX qr_product_batches_display_code_unique
  ON public.qr_product_batches (lower(btrim(batch_code)));

CREATE TABLE public.qr_product_pieces (
  token uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL REFERENCES public.qr_product_batches(order_id) ON DELETE CASCADE,
  serial_no integer NOT NULL CHECK (serial_no > 0),
  work_order_id text NOT NULL,
  variation_id uuid NOT NULL,
  UNIQUE (order_id, serial_no)
);
-- Work Order/Cutting IDs here are snapshots, not restrictive foreign keys. A legacy
-- child delete must not fail or silently issue another batch for the same order.

CREATE TABLE public.qr_piece_stage_events (
  product_token uuid NOT NULL REFERENCES public.qr_product_pieces(token) ON DELETE CASCADE,
  stage text NOT NULL CHECK (stage IN ('sewing','finishing')),
  recorder_id uuid NOT NULL,
  tailor_code text REFERENCES public.qr_tailor_identities(tailor_code),
  finishing_pic_id integer,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (product_token, stage),
  CHECK ((stage = 'sewing' AND tailor_code IS NOT NULL AND finishing_pic_id IS NULL)
      OR (stage = 'finishing' AND tailor_code IS NULL AND finishing_pic_id IS NOT NULL))
);
-- Storage contract only. No stage writer or media pointer is installed. A later
-- trusted worker must attest evidence before any operator-finalization RPC is added.

ALTER TABLE public.qr_tailor_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_product_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_product_pieces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_piece_stage_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.qr_tailor_identities, public.qr_product_batches,
  public.qr_product_pieces, public.qr_piece_stage_events FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.qr_require_label_admin() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR NOT EXISTS (
    SELECT FROM public.profiles p WHERE p.id = actor AND p.role IN ('owner','inventory')
  ) THEN RAISE EXCEPTION 'QR_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  RETURN actor;
END;
$$;

-- Existing Register Karyawan owns name, eligibility and tanggal_mulai_bekerja.
CREATE FUNCTION public.qr_tailor_label(p_tailor_id integer, p_avatar_key text DEFAULT NULL, p_issue boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := public.qr_require_label_admin();
  worker public.register_penjahit%ROWTYPE;
  identity_row public.qr_tailor_identities%ROWTYPE;
  v_code text;
BEGIN
  IF p_issue IS NULL OR (p_avatar_key IS NOT NULL AND p_avatar_key NOT IN ('jingga','hijau','biru','ungu')) THEN
    RAISE EXCEPTION 'QR_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  IF p_avatar_key IS NOT NULL OR p_issue THEN
    -- Serialize identity issuance with staff changes/deletion.
    SELECT * INTO worker FROM public.register_penjahit WHERE id = p_tailor_id FOR UPDATE;
  ELSE
    SELECT * INTO worker FROM public.register_penjahit WHERE id = p_tailor_id;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_TAILOR_NOT_FOUND'; END IF;
  IF lower(coalesce(worker.posisi,'')) <> 'penjahit' OR lower(coalesce(worker.status,'Aktif')) <> 'aktif' THEN
    RAISE EXCEPTION 'QR_TAILOR_INELIGIBLE';
  END IF;
  SELECT * INTO identity_row FROM public.qr_tailor_identities WHERE tailor_id = worker.id;
  IF NOT FOUND AND p_avatar_key IS NOT NULL THEN
    -- Register Karyawan IDs are already unique; use a minimum of two digits, never truncate.
    IF worker.id <= 0 THEN RAISE EXCEPTION 'QR_TAILOR_ID_INVALID'; END IF;
    v_code := 'PNJ-' || lpad(worker.id::text, greatest(2,length(worker.id::text)), '0');
    IF EXISTS (SELECT FROM public.qr_tailor_identities WHERE tailor_code = v_code) THEN
      RAISE EXCEPTION 'QR_TAILOR_CODE_RETIRED';
    END IF;
    INSERT INTO public.qr_tailor_identities (tailor_code,tailor_id,avatar_key)
    VALUES (v_code,worker.id,p_avatar_key) RETURNING * INTO identity_row;
  ELSIF FOUND AND p_avatar_key IS NOT NULL AND p_avatar_key IS DISTINCT FROM identity_row.avatar_key THEN
    UPDATE public.qr_tailor_identities SET avatar_key = p_avatar_key WHERE tailor_id = worker.id
    RETURNING * INTO identity_row;
  END IF;
  IF p_issue THEN
    IF identity_row.tailor_code IS NULL THEN RAISE EXCEPTION 'QR_TAILOR_AVATAR_REQUIRED'; END IF;
    IF identity_row.token IS NULL THEN
      UPDATE public.qr_tailor_identities SET token = gen_random_uuid(), issued_at = clock_timestamp(), issued_by = actor
      WHERE tailor_id = worker.id RETURNING * INTO identity_row;
    END IF;
  END IF;
  RETURN jsonb_build_object('tailorId',worker.id,'tailorCode',identity_row.tailor_code,
    'name',worker.pic_penjahit,'avatarKey',identity_row.avatar_key,'joinDate',worker.tanggal_mulai_bekerja,
    'token',identity_row.token,'issuedAt',identity_row.issued_at);
END;
$$;

-- One coherent read of the live sources. Each variation must have exactly one
-- matching Work Order and one positive locked Actual Cutting. No sums of
-- duplicate rows, no plan fallback for actuals, and no under-plan output until
-- the separate approved shortfall/finalization contract exists.
CREATE FUNCTION public.qr_cutting_manifest(p_order_id text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  WITH actuals AS (
    SELECT v.id AS variation_id, w.id AS work_order_id, c.id AS cutting_id,
      v.planned_quantity, c.total_cutting, c.locked, c.execution_date, c.input_at,
      c.evidence_path, c.execution_pic, c.planned_quantity AS recorded_plan,
      o.sampling_bom_snapshot IS NOT NULL AS sample_backed, v.color, v.size
    FROM public.production_order_variations v
    JOIN public.production_orders o ON o.id = v.production_order_id
    LEFT JOIN public.work_orders w ON w.source_variation_id = v.id AND w.source_order_id = v.production_order_id
    LEFT JOIN public.cutting_records c ON c.work_order_id = w.id
    WHERE v.production_order_id = p_order_id
  )
  SELECT CASE WHEN count(*) > 0
    AND count(*) = count(DISTINCT variation_id)
    AND count(*) = (SELECT count(*) FROM public.work_orders w WHERE w.source_order_id = p_order_id)
    AND bool_and((planned_quantity > 0 AND total_cutting >= planned_quantity AND locked IS TRUE
                  AND input_at IS NOT NULL AND execution_date IS NOT NULL AND cutting_id IS NOT NULL
                  AND (NOT sample_backed OR (recorded_plan = planned_quantity
                    AND nullif(btrim(evidence_path),'') IS NOT NULL
                    AND nullif(btrim(execution_pic),'') IS NOT NULL))) IS TRUE)
  THEN jsonb_agg(jsonb_build_object('variationId',variation_id,'workOrderId',work_order_id,
    'cuttingId',cutting_id,'cuttingInputAt',extract(epoch FROM input_at),'actual',total_cutting,
    'color',color,'size',size) ORDER BY variation_id)
  END FROM actuals;
$$;

-- Ignore presentation-only edits during reprint; compare the saved cut/variation/WO/count tuple.
CREATE FUNCTION public.qr_cutting_keys(p_manifest jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_agg(x.value - 'color' - 'size' ORDER BY x.ordinality)
  FROM jsonb_array_elements(p_manifest) WITH ORDINALITY AS x(value,ordinality);
$$;

CREATE FUNCTION public.qr_product_labels_issue(p_order_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := public.qr_require_label_admin();
  source_order public.production_orders%ROWTYPE;
  batch public.qr_product_batches%ROWTYPE;
  manifest jsonb;
  piece_count bigint;
BEGIN
  -- The parent lock serializes first/repeat issue and aggregate delete. The
  -- manifest is a single MVCC read; legacy edits remain possible afterwards.
  SELECT * INTO source_order FROM public.production_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_ORDER_NOT_FOUND'; END IF;
  SELECT * INTO batch FROM public.qr_product_batches WHERE order_id = p_order_id;
  manifest := public.qr_cutting_manifest(p_order_id);
  IF batch.order_id IS NOT NULL THEN
    IF public.qr_cutting_keys(manifest) IS DISTINCT FROM public.qr_cutting_keys(batch.cutting_manifest) THEN
      RAISE EXCEPTION 'QR_CUTTING_CHANGED';
    END IF;
  ELSE
    IF source_order.lifecycle_stage IS DISTINCT FROM 'CUTTING' THEN
      RAISE EXCEPTION 'QR_CUTTING_STAGE_REQUIRED';
    END IF;
    IF public.production_order_price_is_complete(p_order_id) IS NOT TRUE THEN
      RAISE EXCEPTION 'ORDER_PRICE_INCOMPLETE';
    END IF;
    -- The local replica has no lifecycle/cutting trigger installed. Recheck the
    -- stored preparation prerequisite rather than honoring the edit-all switch.
    -- Current Gelar format and prior finalized-marker format are both supported.
    IF NOT (
      (source_order.preparation_readiness->'marker'->'ready' = 'true'::jsonb
        AND CASE WHEN jsonb_typeof(source_order.finalized_marker->'composition') = 'array'
                 THEN jsonb_array_length(source_order.finalized_marker->'composition') > 0 ELSE false END) IS TRUE
      OR (
        nullif(btrim(source_order.marker_gelar->>'picId'),'') IS NOT NULL
        AND coalesce(source_order.marker_gelar->>'date','') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        AND pg_input_is_valid(source_order.marker_gelar->>'date','date')
        AND CASE WHEN jsonb_typeof(source_order.marker_gelar->'rows') = 'array' THEN EXISTS (
          SELECT FROM jsonb_array_elements(source_order.marker_gelar->'rows') AS r(value)
          WHERE nullif(btrim(r.value->>'color'),'') IS NOT NULL
            AND CASE WHEN jsonb_typeof(r.value->'panjangPerGelar') = 'number'
                      AND jsonb_typeof(r.value->'jumlahGelar') = 'number'
                     THEN (r.value->>'panjangPerGelar')::numeric > 0 AND (r.value->>'jumlahGelar')::numeric > 0
                     ELSE false END
        ) ELSE false END
      )
    ) THEN RAISE EXCEPTION 'PREPARATION_NOT_READY'; END IF;
    IF manifest IS NULL THEN RAISE EXCEPTION 'QR_CUTTING_INCOMPLETE'; END IF;
    SELECT sum((r.value->>'actual')::integer) INTO piece_count FROM jsonb_array_elements(manifest) AS r(value);
    IF piece_count > 10000 THEN RAISE EXCEPTION 'QR_BATCH_TOO_LARGE'; END IF;
    IF nullif(btrim(source_order.product_note),'') IS NULL OR nullif(btrim(source_order.product),'') IS NULL THEN
      RAISE EXCEPTION 'QR_BATCH_IDENTITY_REQUIRED';
    END IF;
    INSERT INTO public.qr_product_batches (order_id,batch_code,product,quantity,cutting_manifest,issued_by)
    VALUES (p_order_id,source_order.product_note,source_order.product,piece_count,manifest,actor)
    RETURNING * INTO batch;
    INSERT INTO public.qr_product_pieces (order_id,serial_no,work_order_id,variation_id)
    SELECT p_order_id,row_number() OVER (ORDER BY r.ordinality,g.piece),r.value->>'workOrderId',(r.value->>'variationId')::uuid
    FROM jsonb_array_elements(manifest) WITH ORDINALITY AS r(value,ordinality)
    CROSS JOIN LATERAL generate_series(1,(r.value->>'actual')::integer) g(piece);
  END IF;
  RETURN jsonb_build_object('orderId',batch.order_id,'batchCode',batch.batch_code,
    'product',batch.product,'quantity',batch.quantity,'issuedAt',batch.issued_at);
END;
$$;

-- Read-only, cursor-scoped reprint. Null means no issued batch; it never allocates.
CREATE FUNCTION public.qr_product_labels_get(p_order_id text, p_after_serial_no integer DEFAULT 0, p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  batch public.qr_product_batches%ROWTYPE;
  labels jsonb;
  last_serial integer;
BEGIN
  PERFORM public.qr_require_label_admin();
  IF p_after_serial_no IS NULL OR p_after_serial_no < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 250 THEN
    RAISE EXCEPTION 'QR_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO batch FROM public.qr_product_batches WHERE order_id = p_order_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF public.qr_cutting_keys(public.qr_cutting_manifest(p_order_id)) IS DISTINCT FROM public.qr_cutting_keys(batch.cutting_manifest) THEN
    RAISE EXCEPTION 'QR_CUTTING_CHANGED';
  END IF;
  WITH page AS (
    SELECT p.* FROM public.qr_product_pieces p WHERE p.order_id = p_order_id AND p.serial_no > p_after_serial_no
    ORDER BY p.serial_no LIMIT p_limit
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('serialNo',p.serial_no,
    'serial',batch.batch_code || '-' || lpad(p.serial_no::text,greatest(3,length(p.serial_no::text)),'0'),
    'token',p.token,'workOrderId',p.work_order_id,'variationId',p.variation_id,
    'color',v.value->>'color','size',v.value->>'size') ORDER BY p.serial_no),'[]'::jsonb),max(p.serial_no)
  INTO labels,last_serial FROM page p
  JOIN jsonb_array_elements(batch.cutting_manifest) AS v(value) ON (v.value->>'variationId')::uuid = p.variation_id;
  RETURN jsonb_build_object('orderId',batch.order_id,'batchCode',batch.batch_code,'product',batch.product,
    'quantity',batch.quantity,'issuedAt',batch.issued_at,'labels',labels,
    'nextAfterSerialNo',CASE WHEN last_serial < batch.quantity THEN last_serial END);
END;
$$;

REVOKE ALL ON FUNCTION public.qr_require_label_admin(), public.qr_cutting_manifest(text), public.qr_cutting_keys(jsonb),
  public.qr_tailor_label(integer,text,boolean), public.qr_product_labels_issue(text), public.qr_product_labels_get(text,integer,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.qr_tailor_label(integer,text,boolean), public.qr_product_labels_issue(text),
  public.qr_product_labels_get(text,integer,integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
