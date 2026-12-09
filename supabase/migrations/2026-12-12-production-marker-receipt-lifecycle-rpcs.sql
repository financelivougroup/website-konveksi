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

BEGIN;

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
CREATE POLICY production_marker_gelar_rows_select ON public.production_marker_gelar_rows
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS production_marker_gelar_rows_insert ON public.production_marker_gelar_rows;
CREATE POLICY production_marker_gelar_rows_insert ON public.production_marker_gelar_rows
  FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS production_marker_gelar_rows_update ON public.production_marker_gelar_rows;
CREATE POLICY production_marker_gelar_rows_update ON public.production_marker_gelar_rows
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS production_marker_remnant_rows_select ON public.production_marker_remnant_rows;
CREATE POLICY production_marker_remnant_rows_select ON public.production_marker_remnant_rows
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS production_marker_remnant_rows_insert ON public.production_marker_remnant_rows;
CREATE POLICY production_marker_remnant_rows_insert ON public.production_marker_remnant_rows
  FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS production_marker_remnant_rows_update ON public.production_marker_remnant_rows;
CREATE POLICY production_marker_remnant_rows_update ON public.production_marker_remnant_rows
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS production_material_receipt_lines_select ON public.production_material_receipt_lines;
CREATE POLICY production_material_receipt_lines_select ON public.production_material_receipt_lines
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS production_material_receipt_lines_insert ON public.production_material_receipt_lines;
CREATE POLICY production_material_receipt_lines_insert ON public.production_material_receipt_lines
  FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS production_material_receipt_lines_update ON public.production_material_receipt_lines;
CREATE POLICY production_material_receipt_lines_update ON public.production_material_receipt_lines
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS production_accessory_photos_select ON public.production_accessory_photos;
CREATE POLICY production_accessory_photos_select ON public.production_accessory_photos
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS production_accessory_photos_insert ON public.production_accessory_photos;
CREATE POLICY production_accessory_photos_insert ON public.production_accessory_photos
  FOR INSERT TO authenticated WITH CHECK (true);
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

COMMIT;
