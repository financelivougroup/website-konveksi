-- Marker bersama (1 marker untuk beberapa design) + sisa kain per marker
-- (dikembalikan ke client / disimpan di konveksi) + ringkasan material client.
--
-- Model:
--   production_markers        = satu marker fisik (warna, panjang 1 gelar, jumlah gelar)
--   production_marker_members = order yang ikut marker + pcs per gelar order itu
--     total pcs per gelar = SUM(members.pcs_per_gelar)
--     m/pcs               = panjang_per_gelar / total pcs per gelar
--     kain satu marker    = panjang_per_gelar * jumlah_gelar (dihitung SEKALI)
--     konsumsi order      = pcs_per_gelar(order) / total pcs per gelar * kain marker
--   production_marker_remnants = sisa kain per marker (m, foto, status RETURNED/KEPT, PIC, tanggal)
--   production_orders.marker_gelar tetap diproyeksikan dari marker (gates lama tetap jalan).

BEGIN;
SET LOCAL lock_timeout='4s';

-- ---------------------------------------------------------------------------
-- 1. Tabel marker bersama
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.production_markers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  work_code text,
  color text NOT NULL,
  panjang_per_gelar numeric NOT NULL CHECK (panjang_per_gelar > 0),
  jumlah_gelar numeric NOT NULL CHECK (jumlah_gelar > 0),
  sisa_kain numeric CHECK (sisa_kain IS NULL OR sisa_kain >= 0),
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS production_markers_owner_idx ON public.production_markers(owner_order_id);

CREATE TABLE IF NOT EXISTS public.production_marker_members (
  marker_id uuid NOT NULL REFERENCES public.production_markers(id) ON DELETE CASCADE,
  order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  pcs_per_gelar numeric NOT NULL CHECK (pcs_per_gelar > 0),
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (marker_id, order_id)
);
CREATE INDEX IF NOT EXISTS production_marker_members_order_idx ON public.production_marker_members(order_id);

ALTER TABLE public.production_marker_gelar_rows
  ADD COLUMN IF NOT EXISTS marker_id uuid REFERENCES public.production_markers(id) ON DELETE SET NULL;
DROP INDEX IF EXISTS public.production_marker_gelar_rows_order_color;
CREATE INDEX IF NOT EXISTS production_marker_gelar_rows_order_idx ON public.production_marker_gelar_rows(order_id);

-- RLS mengikuti tabel marker lama (akses tulis/validasi lewat RPC SECURITY DEFINER).
ALTER TABLE public.production_markers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_marker_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS production_markers_select ON public.production_markers;
DROP POLICY IF EXISTS production_markers_insert ON public.production_markers;
DROP POLICY IF EXISTS production_markers_update ON public.production_markers;
DROP POLICY IF EXISTS production_markers_delete ON public.production_markers;
CREATE POLICY production_markers_select ON public.production_markers FOR SELECT TO authenticated USING (true);
CREATE POLICY production_markers_insert ON public.production_markers FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY production_markers_update ON public.production_markers FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY production_markers_delete ON public.production_markers FOR DELETE TO authenticated USING (true);
DROP POLICY IF EXISTS production_marker_members_select ON public.production_marker_members;
DROP POLICY IF EXISTS production_marker_members_insert ON public.production_marker_members;
DROP POLICY IF EXISTS production_marker_members_update ON public.production_marker_members;
DROP POLICY IF EXISTS production_marker_members_delete ON public.production_marker_members;
CREATE POLICY production_marker_members_select ON public.production_marker_members FOR SELECT TO authenticated USING (true);
CREATE POLICY production_marker_members_insert ON public.production_marker_members FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY production_marker_members_update ON public.production_marker_members FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY production_marker_members_delete ON public.production_marker_members FOR DELETE TO authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.production_markers, public.production_marker_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.production_markers, public.production_marker_members TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Tabel sisa kain per marker (pengganti production_marker_remnant_rows)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.production_marker_remnants (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  marker_id uuid NOT NULL UNIQUE REFERENCES public.production_markers(id) ON DELETE CASCADE,
  order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  color text NOT NULL,
  quantity_m numeric NOT NULL DEFAULT 0 CHECK (quantity_m >= 0),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','RETURNED','KEPT')),
  photo_path text,
  pic_id text,
  remnant_date date,
  notes text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS production_marker_remnants_order_idx ON public.production_marker_remnants(order_id);
ALTER TABLE public.production_marker_remnants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS production_marker_remnants_select ON public.production_marker_remnants;
DROP POLICY IF EXISTS production_marker_remnants_insert ON public.production_marker_remnants;
DROP POLICY IF EXISTS production_marker_remnants_update ON public.production_marker_remnants;
DROP POLICY IF EXISTS production_marker_remnants_delete ON public.production_marker_remnants;
CREATE POLICY production_marker_remnants_select ON public.production_marker_remnants FOR SELECT TO authenticated USING (true);
CREATE POLICY production_marker_remnants_insert ON public.production_marker_remnants FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY production_marker_remnants_update ON public.production_marker_remnants FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY production_marker_remnants_delete ON public.production_marker_remnants FOR DELETE TO authenticated USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.production_marker_remnants TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.production_marker_remnants TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
-- Default privilege Supabase memberi SELECT ke anon; cabut supaya tabel marker
-- baru sama seperti tabel marker lama (anon tidak bisa membaca langsung).
REVOKE ALL ON public.production_markers, public.production_marker_members, public.production_marker_remnants FROM anon;
REVOKE ALL ON public.production_markers, public.production_marker_members, public.production_marker_remnants FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.production_marker_remnants_id_seq FROM anon;
REVOKE ALL ON SEQUENCE public.production_marker_remnants_id_seq FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 3. Helper: rencana pcs satu warna pada satu order
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_marker_plan_pcs(p_order text, p_color text)
RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
  SELECT COALESCE(sum(COALESCE(v.planned_quantity, 0)), 0)::numeric
  FROM public.production_order_variations v
  WHERE v.production_order_id = p_order
    AND lower(btrim(v.color)) = lower(btrim(p_color));
$function$;
REVOKE ALL ON FUNCTION public.production_marker_plan_pcs(text, text) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 4. Backfill: setiap baris gelar lama menjadi marker 1 order
-- ---------------------------------------------------------------------------
DO $backfill$
DECLARE r record; v_marker uuid; v_planned numeric; v_pcs numeric;
BEGIN
  FOR r IN SELECT * FROM public.production_marker_gelar_rows g WHERE g.marker_id IS NULL ORDER BY g.id LOOP
    v_planned := public.production_marker_plan_pcs(r.order_id, r.color);
    v_pcs := CASE WHEN v_planned > 0 AND r.jumlah_gelar > 0 THEN round(v_planned / r.jumlah_gelar, 4) ELSE 1 END;
    IF v_pcs <= 0 THEN v_pcs := 1; END IF;
    INSERT INTO public.production_markers(owner_order_id, work_code, color, panjang_per_gelar, jumlah_gelar, sisa_kain, notes)
      VALUES (r.order_id, r.work_code, r.color, r.panjang_per_gelar, r.jumlah_gelar, r.sisa_kain, r.notes)
      RETURNING id INTO v_marker;
    INSERT INTO public.production_marker_members(marker_id, order_id, pcs_per_gelar, sort_order)
      VALUES (v_marker, r.order_id, v_pcs, COALESCE(r.sort_order, 0))
      ON CONFLICT (marker_id, order_id) DO NOTHING;
    UPDATE public.production_marker_gelar_rows SET marker_id = v_marker WHERE id = r.id;
  END LOOP;
END $backfill$;

-- Sisa kain lama (kolom sisa_kain di gelar) dimigrasikan ke tabel sisa kain
-- dengan status PENDING supaya harus ditentukan (RETURNED / KEPT) oleh user.
INSERT INTO public.production_marker_remnants(marker_id, order_id, color, quantity_m, status)
SELECT m.id, m.owner_order_id, m.color, m.sisa_kain, 'PENDING'
FROM public.production_markers m
WHERE m.sisa_kain IS NOT NULL AND m.sisa_kain > 0
ON CONFLICT (marker_id) DO NOTHING;

DROP TABLE IF EXISTS public.production_marker_remnant_rows;

-- ---------------------------------------------------------------------------
-- 5. Proyeksi marker -> production_orders.marker_gelar (gates lama)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_marker_project(p_order_id text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_rows jsonb;
  v_order public.production_orders%ROWTYPE;
  v_pic text; v_date text; v_mp text; v_of text; v_cr text;
  v_src record;
BEGIN
  SELECT * INTO v_order FROM public.production_orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'color', btrim(m.color),
      'workCode', m.work_code,
      'panjangPerGelar', m.panjang_per_gelar,
      'jumlahGelar', m.jumlah_gelar,
      'sisaKain', m.sisa_kain,
      'notes', m.notes,
      'markerId', m.id
    ) ORDER BY mm.sort_order, m.created_at, m.id), '[]'::jsonb)
    INTO v_rows
  FROM public.production_marker_members mm
  JOIN public.production_markers m ON m.id = mm.marker_id
  WHERE mm.order_id = p_order_id;

  v_pic := NULLIF(btrim(COALESCE(v_order.marker_gelar ->> 'picId', '')), '');
  v_date := NULLIF(btrim(COALESCE(v_order.marker_gelar ->> 'date', '')), '');
  v_mp := v_order.marker_photo_path;
  v_of := v_order.marker_on_fabric_photo_path;
  v_cr := v_order.cut_result_photo_path;

  -- Order yang ikut marker milik order lain mewarisi PIC/tanggal/foto marker
  -- pemilik bila field tersebut masih kosong.
  IF v_pic IS NULL OR v_date IS NULL OR v_mp IS NULL OR v_of IS NULL OR v_cr IS NULL THEN
    SELECT
      NULLIF(btrim(COALESCE(o.marker_gelar ->> 'picId', '')), '') AS pic,
      NULLIF(btrim(COALESCE(o.marker_gelar ->> 'date', '')), '') AS dt,
      o.marker_photo_path AS mp, o.marker_on_fabric_photo_path AS of_, o.cut_result_photo_path AS cr
    INTO v_src
    FROM public.production_marker_members mm
    JOIN public.production_markers m ON m.id = mm.marker_id
    JOIN public.production_orders o ON o.id = m.owner_order_id
    WHERE mm.order_id = p_order_id AND m.owner_order_id <> p_order_id
    ORDER BY (o.marker_photo_path IS NOT NULL) DESC, m.created_at
    LIMIT 1;
    IF FOUND THEN
      v_pic := COALESCE(v_pic, v_src.pic);
      v_date := COALESCE(v_date, v_src.dt);
      v_mp := COALESCE(v_mp, v_src.mp);
      v_of := COALESCE(v_of, v_src.of_);
      v_cr := COALESCE(v_cr, v_src.cr);
    END IF;
  END IF;

  IF v_pic IS NULL AND v_date IS NULL AND jsonb_array_length(v_rows) = 0 THEN
    UPDATE public.production_orders
       SET marker_gelar = NULL,
           marker_photo_path = v_mp, marker_on_fabric_photo_path = v_of, cut_result_photo_path = v_cr
     WHERE id = p_order_id;
  ELSE
    UPDATE public.production_orders
       SET marker_gelar = jsonb_build_object('picId', v_pic, 'date', v_date, 'rows', v_rows),
           marker_photo_path = v_mp, marker_on_fabric_photo_path = v_of, cut_result_photo_path = v_cr
     WHERE id = p_order_id;
  END IF;

  DELETE FROM public.production_marker_gelar_rows WHERE order_id = p_order_id;
  INSERT INTO public.production_marker_gelar_rows
    (order_id, color, work_code, panjang_per_gelar, jumlah_gelar, sisa_kain, notes, sort_order, marker_id)
  SELECT p_order_id,
         btrim(r.value ->> 'color'),
         NULLIF(btrim(COALESCE(r.value ->> 'workCode', '')), ''),
         (r.value ->> 'panjangPerGelar')::numeric,
         (r.value ->> 'jumlahGelar')::numeric,
         CASE WHEN jsonb_typeof(r.value -> 'sisaKain') = 'number' THEN (r.value ->> 'sisaKain')::numeric ELSE NULL END,
         NULLIF(btrim(COALESCE(r.value ->> 'notes', '')), ''),
         r.ord::integer,
         (r.value ->> 'markerId')::uuid
  FROM jsonb_array_elements(v_rows) WITH ORDINALITY r(value, ord);
END $function$;
REVOKE ALL ON FUNCTION public.production_marker_project(text) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 6. RPC baca gelar (baris diperkaya info marker bersama)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_marker_gelar_get(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_order public.production_orders%ROWTYPE;
  v_rows jsonb;
BEGIN
  perform public.dashboard_access_require('production-monitoring', false);
  PERFORM public.sampling_require_role(false);
  SELECT * INTO v_order FROM public.production_orders WHERE id = btrim(COALESCE(p_order_id, ''));
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'color', btrim(m.color),
      'workCode', m.work_code,
      'panjangPerGelar', m.panjang_per_gelar,
      'jumlahGelar', m.jumlah_gelar,
      'sisaKain', m.sisa_kain,
      'notes', m.notes,
      'markerId', m.id,
      'ownerOrderId', m.owner_order_id,
      'isOwner', (m.owner_order_id = v_order.id),
      'pcsPerGelar', mm.pcs_per_gelar,
      'totalPcsPerGelar', (SELECT sum(x.pcs_per_gelar) FROM public.production_marker_members x WHERE x.marker_id = m.id),
      'metresPerPiece', round(m.panjang_per_gelar / NULLIF((SELECT sum(x.pcs_per_gelar) FROM public.production_marker_members x WHERE x.marker_id = m.id), 0), 6),
      'members', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'orderId', x.order_id, 'product', o2.product,
            'clientProductionCode', o2.client_production_code,
            'pcsPerGelar', x.pcs_per_gelar
          ) ORDER BY x.sort_order, x.order_id), '[]'::jsonb)
        FROM public.production_marker_members x
        LEFT JOIN public.production_orders o2 ON o2.id = x.order_id
        WHERE x.marker_id = m.id)
    ) ORDER BY mm.sort_order, m.created_at, m.id), '[]'::jsonb)
    INTO v_rows
  FROM public.production_marker_members mm
  JOIN public.production_markers m ON m.id = mm.marker_id
  WHERE mm.order_id = v_order.id;

  IF jsonb_array_length(v_rows) = 0
     AND v_order.marker_gelar IS NULL
     AND v_order.marker_photo_path IS NULL
     AND v_order.marker_on_fabric_photo_path IS NULL
     AND v_order.cut_result_photo_path IS NULL THEN
    RETURN NULL;
  END IF;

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
END $function$;
REVOKE ALL ON FUNCTION public.production_marker_gelar_get(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_marker_gelar_get(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. RPC simpan gelar (mendukung marker bersama)
--    input rows: { color, workCode, panjangPerGelar, jumlahGelar, notes,
--                  markerId?, pcsPerGelar?, sharedWith?: [{orderId, pcsPerGelar}] }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_marker_gelar_save(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor uuid;
  v_order text; v_pic text; v_date text; v_photos jsonb;
  v_rows jsonb; v_row jsonb; v_mem jsonb; v_src record;
  v_marker text; v_on_fabric text; v_cut text;
  v_stage text; v_seen text[] := '{}';
  v_color text; v_work_code text; v_notes text;
  v_panjang numeric; v_jumlah numeric; v_sisa numeric;
  v_marker_id uuid; v_owner text;
  v_row_ord integer;
  v_shared jsonb; v_shared_ids text[] := '{}';
  v_owner_pcs numeric; v_planned numeric;
  v_keep uuid[] := '{}';
  v_affected text[] := '{}';
  v_existing text;
  v_dup uuid;
BEGIN
  perform public.dashboard_access_require('production-monitoring', true);
  v_actor := public.production_require_write();
  PERFORM public.sampling_check_keys(p_input, ARRAY['orderId','picId','date','rows','photos']::text[]);

  v_order := btrim(COALESCE(p_input ->> 'orderId', ''));
  IF v_order = '' THEN RAISE EXCEPTION 'INVALID_INPUT: orderId'; END IF;

  IF COALESCE(jsonb_typeof(p_input -> 'picId'), 'null') = 'null' THEN v_pic := NULL;
  ELSIF jsonb_typeof(p_input -> 'picId') IN ('string','number') THEN v_pic := NULLIF(btrim(p_input ->> 'picId'), '');
  ELSE RAISE EXCEPTION 'INVALID_INPUT: picId'; END IF;

  IF COALESCE(jsonb_typeof(p_input -> 'date'), 'null') = 'null' THEN v_date := NULL;
  ELSE
    v_date := btrim(COALESCE(p_input ->> 'date', ''));
    IF v_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR NOT pg_input_is_valid(v_date, 'date') THEN
      RAISE EXCEPTION 'INVALID_INPUT: date';
    END IF;
  END IF;

  v_rows := COALESCE(p_input -> 'rows', '[]'::jsonb);
  IF jsonb_typeof(v_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_INPUT: rows'; END IF;

  FOR v_row IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
    IF jsonb_typeof(v_row) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_INPUT: row'; END IF;
    IF NOT (v_row ?& ARRAY['color','workCode','panjangPerGelar','jumlahGelar','notes'])
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_row) AS k
                   WHERE k NOT IN ('color','workCode','panjangPerGelar','jumlahGelar','sisaKain','notes','markerId','pcsPerGelar','sharedWith')) THEN
      RAISE EXCEPTION 'INVALID_INPUT: row keys';
    END IF;
    v_color := btrim(COALESCE(v_row ->> 'color', ''));
    IF v_color = '' THEN RAISE EXCEPTION 'INVALID_INPUT: color'; END IF;
    IF lower(v_color) = ANY(v_seen) THEN RAISE EXCEPTION 'INVALID_INPUT: duplicate color'; END IF;
    v_seen := array_append(v_seen, lower(v_color));

    IF COALESCE(jsonb_typeof(v_row -> 'workCode'), 'null') NOT IN ('string','null') THEN RAISE EXCEPTION 'INVALID_INPUT: workCode'; END IF;
    IF COALESCE(jsonb_typeof(v_row -> 'panjangPerGelar'), '') <> 'number' THEN RAISE EXCEPTION 'INVALID_INPUT: panjangPerGelar'; END IF;
    v_panjang := (v_row ->> 'panjangPerGelar')::numeric;
    IF v_panjang <= 0 OR v_panjang > 9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT: panjangPerGelar'; END IF;
    IF COALESCE(jsonb_typeof(v_row -> 'jumlahGelar'), '') <> 'number' THEN RAISE EXCEPTION 'INVALID_INPUT: jumlahGelar'; END IF;
    v_jumlah := (v_row ->> 'jumlahGelar')::numeric;
    IF v_jumlah <= 0 OR v_jumlah > 9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT: jumlahGelar'; END IF;
    IF COALESCE(jsonb_typeof(v_row -> 'sisaKain'), 'null') = 'null' THEN v_sisa := NULL;
    ELSIF jsonb_typeof(v_row -> 'sisaKain') = 'number' THEN
      v_sisa := (v_row ->> 'sisaKain')::numeric;
      IF v_sisa < 0 OR v_sisa > 9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT: sisaKain'; END IF;
    ELSE RAISE EXCEPTION 'INVALID_INPUT: sisaKain'; END IF;
    IF COALESCE(jsonb_typeof(v_row -> 'notes'), 'null') NOT IN ('string','null') THEN RAISE EXCEPTION 'INVALID_INPUT: notes'; END IF;
    IF COALESCE(jsonb_typeof(v_row -> 'markerId'), 'null') NOT IN ('string','null') THEN RAISE EXCEPTION 'INVALID_INPUT: markerId'; END IF;
    IF NULLIF(btrim(COALESCE(v_row ->> 'markerId', '')), '') IS NOT NULL
       AND NOT pg_input_is_valid(btrim(v_row ->> 'markerId'), 'uuid') THEN
      RAISE EXCEPTION 'INVALID_INPUT: markerId';
    END IF;
    IF COALESCE(jsonb_typeof(v_row -> 'pcsPerGelar'), 'null') NOT IN ('number','null') THEN RAISE EXCEPTION 'INVALID_INPUT: pcsPerGelar'; END IF;
    IF jsonb_typeof(v_row -> 'pcsPerGelar') = 'number' AND (v_row ->> 'pcsPerGelar')::numeric <= 0 THEN
      RAISE EXCEPTION 'INVALID_INPUT: pcsPerGelar';
    END IF;
    IF COALESCE(jsonb_typeof(v_row -> 'sharedWith'), 'null') NOT IN ('array','null') THEN RAISE EXCEPTION 'INVALID_INPUT: sharedWith'; END IF;

    IF jsonb_typeof(v_row -> 'sharedWith') = 'array' THEN
      v_shared_ids := '{}';
      IF jsonb_array_length(v_row -> 'sharedWith') > 0 AND COALESCE(jsonb_typeof(v_row -> 'pcsPerGelar'), 'null') <> 'number' THEN
        RAISE EXCEPTION 'INVALID_INPUT: pcsPerGelar';
      END IF;
      FOR v_mem IN SELECT value FROM jsonb_array_elements(v_row -> 'sharedWith') LOOP
        IF jsonb_typeof(v_mem) IS DISTINCT FROM 'object'
           OR NOT (v_mem ?& ARRAY['orderId','pcsPerGelar'])
           OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_mem) AS k WHERE k NOT IN ('orderId','pcsPerGelar')) THEN
          RAISE EXCEPTION 'INVALID_INPUT: sharedWith';
        END IF;
        IF jsonb_typeof(v_mem -> 'orderId') <> 'string' OR btrim(COALESCE(v_mem ->> 'orderId', '')) = '' THEN
          RAISE EXCEPTION 'INVALID_INPUT: sharedWith';
        END IF;
        IF jsonb_typeof(v_mem -> 'pcsPerGelar') <> 'number' OR (v_mem ->> 'pcsPerGelar')::numeric <= 0 THEN
          RAISE EXCEPTION 'INVALID_INPUT: sharedWith';
        END IF;
        IF btrim(v_mem ->> 'orderId') = v_order THEN RAISE EXCEPTION 'INVALID_INPUT: sharedWith'; END IF;
        IF btrim(v_mem ->> 'orderId') = ANY(v_shared_ids) THEN RAISE EXCEPTION 'INVALID_INPUT: sharedWith'; END IF;
        v_shared_ids := array_append(v_shared_ids, btrim(v_mem ->> 'orderId'));
        IF NOT EXISTS (SELECT 1 FROM public.production_orders o WHERE o.id = btrim(v_mem ->> 'orderId')) THEN
          RAISE EXCEPTION 'INVALID_INPUT: sharedWith';
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  v_photos := COALESCE(p_input -> 'photos', '{}'::jsonb);
  IF jsonb_typeof(v_photos) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_INPUT: photos'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_photos) AS k WHERE k NOT IN ('marker','onFabric','cutResult')) THEN
    RAISE EXCEPTION 'INVALID_INPUT: photos keys';
  END IF;
  v_marker := public.production_media_path_value(v_photos -> 'marker');
  v_on_fabric := public.production_media_path_value(v_photos -> 'onFabric');
  v_cut := public.production_media_path_value(v_photos -> 'cutResult');

  PERFORM pg_advisory_xact_lock(hashtextextended(v_order, 0));
  PERFORM 1 FROM public.production_orders WHERE id = v_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;

  v_stage := public.production_effective_stage(v_order);
  IF NOT public.production_edit_all_stages()
     AND v_stage NOT IN ('REQUEST','COSTING','RECEIVE','PREPARE') THEN
    RAISE EXCEPTION 'INVALID_STATE: marker locked';
  END IF;

  UPDATE public.production_orders
     SET marker_gelar = jsonb_build_object('picId', v_pic, 'date', v_date, 'rows', '[]'::jsonb),
         marker_photo_path = v_marker,
         marker_on_fabric_photo_path = v_on_fabric,
         cut_result_photo_path = v_cut
   WHERE id = v_order;

  FOR v_src IN SELECT value, ord FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS r(value, ord) LOOP
    v_row_ord := v_src.ord;
    v_color := btrim(v_src.value ->> 'color');
    v_work_code := NULLIF(btrim(COALESCE(v_src.value ->> 'workCode', '')), '');
    v_notes := NULLIF(btrim(COALESCE(v_src.value ->> 'notes', '')), '');
    v_panjang := (v_src.value ->> 'panjangPerGelar')::numeric;
    v_jumlah := (v_src.value ->> 'jumlahGelar')::numeric;
    v_sisa := CASE WHEN jsonb_typeof(v_src.value -> 'sisaKain') = 'number' THEN (v_src.value ->> 'sisaKain')::numeric ELSE NULL END;
    v_marker_id := NULLIF(btrim(COALESCE(v_src.value ->> 'markerId', '')), '')::uuid;
    v_shared := COALESCE(v_src.value -> 'sharedWith', '[]'::jsonb);

    IF v_marker_id IS NOT NULL THEN
      SELECT owner_order_id INTO v_owner FROM public.production_markers WHERE id = v_marker_id;
      IF NOT FOUND OR v_owner <> v_order THEN RAISE EXCEPTION 'INVALID_INPUT: markerId'; END IF;
      UPDATE public.production_markers
         SET work_code = v_work_code, color = v_color, panjang_per_gelar = v_panjang,
             jumlah_gelar = v_jumlah, sisa_kain = v_sisa, notes = v_notes, updated_at = now()
       WHERE id = v_marker_id;
    ELSE
      INSERT INTO public.production_markers(owner_order_id, work_code, color, panjang_per_gelar, jumlah_gelar, sisa_kain, notes, created_by)
      VALUES (v_order, v_work_code, v_color, v_panjang, v_jumlah, v_sisa, v_notes, v_actor)
      RETURNING id INTO v_marker_id;
    END IF;
    v_keep := array_append(v_keep, v_marker_id);

    -- Members: owner + shared orders.
    v_affected := array_append(v_affected, v_order);
    FOR v_existing IN SELECT order_id FROM public.production_marker_members WHERE marker_id = v_marker_id LOOP
      v_affected := array_append(v_affected, v_existing);
    END LOOP;
    DELETE FROM public.production_marker_members WHERE marker_id = v_marker_id;

    IF jsonb_array_length(v_shared) > 0 THEN
      v_owner_pcs := (v_src.value ->> 'pcsPerGelar')::numeric;
    ELSE
      v_planned := public.production_marker_plan_pcs(v_order, v_color);
      v_owner_pcs := CASE WHEN v_planned > 0 THEN round(v_planned / v_jumlah, 4) ELSE 1 END;
      IF v_owner_pcs <= 0 THEN v_owner_pcs := 1; END IF;
    END IF;
    INSERT INTO public.production_marker_members(marker_id, order_id, pcs_per_gelar, sort_order)
    VALUES (v_marker_id, v_order, v_owner_pcs, v_row_ord);

    IF jsonb_array_length(v_shared) > 0 THEN
      FOR v_mem IN SELECT value FROM jsonb_array_elements(v_shared) LOOP
        INSERT INTO public.production_marker_members(marker_id, order_id, pcs_per_gelar, sort_order)
        VALUES (v_marker_id, btrim(v_mem ->> 'orderId'), (v_mem ->> 'pcsPerGelar')::numeric, v_row_ord);
        v_affected := array_append(v_affected, btrim(v_mem ->> 'orderId'));

        SELECT m2.id INTO v_dup
          FROM public.production_marker_members mm2
          JOIN public.production_markers m2 ON m2.id = mm2.marker_id
         WHERE mm2.order_id = btrim(v_mem ->> 'orderId')
           AND lower(btrim(m2.color)) = lower(v_color)
           AND m2.id <> v_marker_id
         LIMIT 1;
        IF FOUND THEN RAISE EXCEPTION 'INVALID_INPUT: duplicate color in shared order'; END IF;
      END LOOP;
    END IF;
  END LOOP;

  -- Marker milik order ini yang dihapus dari tabel.
  FOR v_existing IN SELECT DISTINCT mm.order_id
      FROM public.production_marker_members mm
      JOIN public.production_markers m ON m.id = mm.marker_id
     WHERE m.owner_order_id = v_order AND NOT (m.id = ANY(v_keep)) LOOP
    v_affected := array_append(v_affected, v_existing);
  END LOOP;
  DELETE FROM public.production_markers WHERE owner_order_id = v_order AND NOT (id = ANY(v_keep));

  -- Proyeksikan ulang semua order terdampak.
  FOR v_existing IN SELECT DISTINCT oid FROM unnest(v_affected) AS oid LOOP
    PERFORM public.production_marker_project(v_existing);
  END LOOP;

  RETURN public.production_marker_gelar_get(v_order);
END $function$;
REVOKE ALL ON FUNCTION public.production_marker_gelar_save(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_marker_gelar_save(jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. RPC sisa kain per marker (get/save)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_marker_remnants_get(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_order public.production_orders%ROWTYPE;
  v_rows jsonb;
BEGIN
  perform public.dashboard_access_require('production-monitoring', false);
  PERFORM public.sampling_require_role(false);
  SELECT * INTO v_order FROM public.production_orders WHERE id = btrim(COALESCE(p_order_id, ''));
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'markerId', m.id,
      'color', btrim(m.color),
      'workCode', m.work_code,
      'ownerOrderId', m.owner_order_id,
      'isOwner', (m.owner_order_id = v_order.id),
      'quantityM', COALESCE(r.quantity_m, 0),
      'status', r.status,
      'photoPath', r.photo_path,
      'picId', r.pic_id,
      'date', r.remnant_date::text,
      'notes', r.notes
    ) ORDER BY mm.sort_order, m.created_at, m.id), '[]'::jsonb)
    INTO v_rows
  FROM public.production_marker_members mm
  JOIN public.production_markers m ON m.id = mm.marker_id
  LEFT JOIN public.production_marker_remnants r ON r.marker_id = m.id
  WHERE mm.order_id = v_order.id;

  RETURN jsonb_build_object('orderId', v_order.id, 'rows', v_rows);
END $function$;
REVOKE ALL ON FUNCTION public.production_marker_remnants_get(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_marker_remnants_get(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.production_marker_remnants_save(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_order text;
  v_rows jsonb; v_row jsonb;
  v_stage text;
  v_marker uuid; v_owner text;
  v_qty numeric; v_status text; v_photo text; v_pic text; v_date date; v_notes text;
  v_keep uuid[] := '{}';
BEGIN
  perform public.dashboard_access_require('production-monitoring', true);
  PERFORM public.production_require_write();
  PERFORM public.sampling_check_keys(p_input, ARRAY['orderId','rows']::text[]);

  v_order := btrim(COALESCE(p_input ->> 'orderId', ''));
  IF v_order = '' THEN RAISE EXCEPTION 'INVALID_INPUT: orderId'; END IF;

  v_rows := COALESCE(p_input -> 'rows', '[]'::jsonb);
  IF jsonb_typeof(v_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_INPUT: rows'; END IF;

  FOR v_row IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
    IF jsonb_typeof(v_row) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_INPUT: row'; END IF;
    IF NOT (v_row ?& ARRAY['markerId','quantityM','status'])
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_row) AS k
                   WHERE k NOT IN ('markerId','quantityM','status','photoPath','picId','date','notes')) THEN
      RAISE EXCEPTION 'INVALID_INPUT: row keys';
    END IF;
    IF jsonb_typeof(v_row -> 'markerId') <> 'string' OR NOT pg_input_is_valid(btrim(v_row ->> 'markerId'), 'uuid') THEN
      RAISE EXCEPTION 'INVALID_INPUT: markerId';
    END IF;
    v_marker := btrim(v_row ->> 'markerId')::uuid;
    IF v_marker = ANY(v_keep) THEN RAISE EXCEPTION 'INVALID_INPUT: duplicate markerId'; END IF;
    v_keep := array_append(v_keep, v_marker);

    IF jsonb_typeof(v_row -> 'quantityM') <> 'number' THEN RAISE EXCEPTION 'INVALID_INPUT: quantityM'; END IF;
    v_qty := (v_row ->> 'quantityM')::numeric;
    IF v_qty < 0 OR v_qty > 9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT: quantityM'; END IF;

    IF jsonb_typeof(v_row -> 'status') <> 'string' OR (v_row ->> 'status') NOT IN ('RETURNED','KEPT') THEN
      RAISE EXCEPTION 'INVALID_INPUT: status';
    END IF;

    IF COALESCE(jsonb_typeof(v_row -> 'date'), 'null') NOT IN ('string','null') THEN RAISE EXCEPTION 'INVALID_INPUT: date'; END IF;
    IF NULLIF(btrim(COALESCE(v_row ->> 'date', '')), '') IS NOT NULL
       AND (btrim(v_row ->> 'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR NOT pg_input_is_valid(btrim(v_row ->> 'date'), 'date')) THEN
      RAISE EXCEPTION 'INVALID_INPUT: date';
    END IF;
    IF COALESCE(jsonb_typeof(v_row -> 'notes'), 'null') NOT IN ('string','null') THEN RAISE EXCEPTION 'INVALID_INPUT: notes'; END IF;
    IF COALESCE(jsonb_typeof(v_row -> 'picId'), 'null') NOT IN ('string','number','null') THEN RAISE EXCEPTION 'INVALID_INPUT: picId'; END IF;
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_order, 0));
  PERFORM 1 FROM public.production_orders WHERE id = v_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;

  v_stage := public.production_effective_stage(v_order);
  IF NOT public.production_edit_all_stages()
     AND v_stage NOT IN ('REQUEST','COSTING','RECEIVE','PREPARE') THEN
    RAISE EXCEPTION 'INVALID_STATE: marker locked';
  END IF;

  DELETE FROM public.production_marker_remnants WHERE order_id = v_order AND NOT (marker_id = ANY(v_keep));

  FOR v_row IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
    v_marker := btrim(v_row ->> 'markerId')::uuid;
    SELECT owner_order_id INTO v_owner FROM public.production_markers WHERE id = v_marker;
    IF NOT FOUND OR v_owner <> v_order THEN RAISE EXCEPTION 'INVALID_INPUT: markerId'; END IF;

    v_qty := (v_row ->> 'quantityM')::numeric;
    v_status := v_row ->> 'status';
    v_photo := public.production_media_path_value(v_row -> 'photoPath');
    v_pic := NULLIF(btrim(COALESCE(v_row ->> 'picId', '')), '');
    v_date := NULLIF(btrim(COALESCE(v_row ->> 'date', '')), '')::date;
    v_notes := NULLIF(btrim(COALESCE(v_row ->> 'notes', '')), '');

    INSERT INTO public.production_marker_remnants(marker_id, order_id, color, quantity_m, status, photo_path, pic_id, remnant_date, notes, updated_at)
    SELECT v_marker, v_order, m.color, v_qty, v_status, v_photo, v_pic, v_date, v_notes, now()
      FROM public.production_markers m WHERE m.id = v_marker
    ON CONFLICT (marker_id) DO UPDATE
      SET quantity_m = EXCLUDED.quantity_m,
          status = EXCLUDED.status,
          photo_path = EXCLUDED.photo_path,
          pic_id = EXCLUDED.pic_id,
          remnant_date = EXCLUDED.remnant_date,
          notes = EXCLUDED.notes,
          color = EXCLUDED.color,
          updated_at = now();
  END LOOP;

  RETURN public.production_marker_remnants_get(v_order);
END $function$;
REVOKE ALL ON FUNCTION public.production_marker_remnants_save(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_marker_remnants_save(jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- 9. Ringkasan Material Client per order
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_material_client_summary(p_order_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_order public.production_orders%ROWTYPE;
  v_receipts jsonb := '[]'::jsonb;
  v_received numeric := 0;
  v_unknown boolean := false;
  v_has_receipt boolean := false;
  v_consumed numeric := 0;
  v_remnant numeric := 0;
  v_returned numeric := 0;
  v_kept numeric := 0;
  v_pending numeric := 0;
  v_markers jsonb := '[]'::jsonb;
  r record;
  v_factor numeric;
  v_qty numeric;
  v_unit text;
  v_m numeric;
  v_share numeric;
  v_consumed_m numeric;
  v_remnant_m numeric;
BEGIN
  perform public.dashboard_access_require('production-monitoring', false);
  PERFORM public.sampling_require_role(false);
  SELECT * INTO v_order FROM public.production_orders WHERE id = btrim(COALESCE(p_order_id, ''));
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;

  IF jsonb_typeof(v_order.material_receipt) = 'array' THEN
    FOR r IN SELECT value AS v FROM jsonb_array_elements(v_order.material_receipt) LOOP
      IF btrim(COALESCE(r.v ->> 'material', '')) = '' THEN CONTINUE; END IF;
      v_qty := COALESCE((r.v ->> 'qty')::numeric, 0);
      v_unit := btrim(COALESCE(r.v ->> 'unit', ''));
      v_factor := CASE lower(v_unit)
        WHEN 'm' THEN 1 WHEN 'meter' THEN 1 WHEN 'metre' THEN 1 WHEN 'meters' THEN 1
        WHEN 'yard' THEN 0.9144 WHEN 'yards' THEN 0.9144 WHEN 'yd' THEN 0.9144 WHEN 'y' THEN 0.9144
        ELSE NULL END;
      IF v_factor IS NULL THEN
        v_unknown := true;
        v_m := NULL;
      ELSE
        v_m := round(v_qty * v_factor, 2);
        v_received := v_received + v_m;
      END IF;
      v_has_receipt := true;
      v_receipts := v_receipts || jsonb_build_array(jsonb_build_object(
        'material', btrim(r.v ->> 'material'), 'qty', v_qty, 'unit', v_unit, 'qtyM', v_m));
    END LOOP;
  END IF;

  FOR r IN SELECT m.id, btrim(m.color) AS color, m.work_code, m.panjang_per_gelar, m.jumlah_gelar,
             (SELECT sum(x.pcs_per_gelar) FROM public.production_marker_members x WHERE x.marker_id = m.id) AS total_pcs,
             mm.pcs_per_gelar AS my_pcs,
             COALESCE(rm.quantity_m, 0) AS remnant_m, rm.status
      FROM public.production_marker_members mm
      JOIN public.production_markers m ON m.id = mm.marker_id
      LEFT JOIN public.production_marker_remnants rm ON rm.marker_id = m.id
      WHERE mm.order_id = v_order.id
      ORDER BY mm.sort_order, m.created_at LOOP
    v_share := CASE WHEN COALESCE(r.total_pcs, 0) > 0 THEN r.my_pcs / r.total_pcs ELSE 0 END;
    v_consumed_m := round(v_share * r.panjang_per_gelar * r.jumlah_gelar, 2);
    v_remnant_m := round(v_share * r.remnant_m, 2);
    v_consumed := v_consumed + v_share * r.panjang_per_gelar * r.jumlah_gelar;
    v_remnant := v_remnant + v_share * r.remnant_m;
    IF r.status = 'RETURNED' THEN v_returned := v_returned + v_share * r.remnant_m;
    ELSIF r.status = 'KEPT' THEN v_kept := v_kept + v_share * r.remnant_m;
    ELSIF r.status = 'PENDING' THEN v_pending := v_pending + v_share * r.remnant_m;
    END IF;
    v_markers := v_markers || jsonb_build_array(jsonb_build_object(
      'markerId', r.id, 'color', r.color, 'workCode', r.work_code,
      'consumedM', v_consumed_m, 'remnantM', v_remnant_m, 'status', r.status));
  END LOOP;

  RETURN jsonb_build_object(
    'orderId', v_order.id,
    'hasReceipt', v_has_receipt,
    'unknownUnits', v_unknown,
    'receivedM', CASE WHEN v_has_receipt AND NOT v_unknown THEN round(v_received, 2) ELSE NULL END,
    'consumedM', round(v_consumed, 2),
    'remnantM', round(v_remnant, 2),
    'returnedM', round(v_returned, 2),
    'keptM', round(v_kept, 2),
    'pendingM', round(v_pending, 2),
    'balanceM', CASE WHEN v_has_receipt AND NOT v_unknown THEN round(v_received - v_consumed - v_remnant, 2) ELSE NULL END,
    'receipts', v_receipts,
    'markers', v_markers
  );
END $function$;
REVOKE ALL ON FUNCTION public.production_material_client_summary(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_material_client_summary(text) TO authenticated;

-- Perbaikan grant yang hilang: RPC penerimaan material belum bisa dipanggil
-- role authenticated di lokal maupun live (save dari layar Receive gagal).
GRANT EXECUTE ON FUNCTION public.production_material_receipt_save(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_material_receipt_save(jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;