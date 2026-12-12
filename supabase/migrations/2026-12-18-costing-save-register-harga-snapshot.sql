-- =============================================================================
-- Costing save -> Register Harga snapshot (+ backfill)
-- =============================================================================
-- User report: harga yang sudah disimpan lewat Costing tidak pernah muncul di
-- Register Harga. Penyebab: Register Harga membaca public.register_harga, tapi
-- RPC simpan Costing (production_order_price_save, definisi live dari
-- 2026-12-16-missing-rpc-tranche-a.sql) hanya menulis
-- production_order_prices + production_order_price_components — blok snapshot
-- register_harga yang dulu tinggal di order_entry_save hilang pada rewrite
-- tranche-A. Akibatnya register_harga kosong live dan prefill
-- price_register_last_price buta.
--
-- Perbaikan (tanpa mengubah kontrak klien sama sekali):
--   1. production_order_price_save diganti dengan salinan verbatim badan
--      live/tranche-A, ditambah blok snapshot register_harga tepat sebelum
--      RETURN, di transaksi yang sama. Semantik snapshot meniru blok historis
--      2026-09-07-register-harga.sql: komponen dibaca dari baris
--      production_order_price_components yang baru ditulis (bentuk
--      [{key,label,value}] urut sort_order); dibandingkan dengan baris
--      register_harga terakhir order ini — identik -> UPDATE identitas +
--      saved_at, berbeda/tidak ada -> INSERT baris riwayat baru (INSERT ini
--      memicu trigger kpi_capture_order_price -> kpi_price_versions).
--      Identitas diambil dari baris production_orders (production_code dari
--      product_note); actor = display_name profile pemanggil, fallback uuid
--      pemanggil sebagai teks. Simpan parsial (>= 1 komponen) tetap tercatat;
--      komponen kosong melewati snapshot seluruhnya.
--   2. Backfill idempoten: setiap order yang sudah punya harga dengan >= 1
--      komponen dan belum punya baris register_harga mendapat satu snapshot
--      (actor 'backfill-2026-12-18', saved_at = updated_at harga). Dijaga
--      NOT EXISTS sehingga menjalankan ulang menambahkan 0 baris.
--
-- Signatur live terverifikasi: production_order_price_save(p_input jsonb)
-- -> jsonb {orderId, totalPerPiece}; payload TS ({orderId, components})
-- sudah cocok, tidak perlu perubahan klien.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.production_order_price_save(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor uuid;
  v_actor_name text;
  v_order_id text;
  v_components jsonb;
  v_keys text[] := ARRAY[]::text[];
  v_price_id uuid;
  v_total bigint;
  v_label text;
  v_sort integer;
  v_value numeric;
  x jsonb;
  v_register_components jsonb;
  v_register_count integer;
  v_last_id bigint;
  v_last_total integer;
  v_last_components jsonb;
  v_order public.production_orders%ROWTYPE;
BEGIN
  v_actor := public.production_require_write();

  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_INPUT: input';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_input) AS k
    WHERE k NOT IN ('orderId', 'components')
  ) THEN
    RAISE EXCEPTION 'INVALID_INPUT: keys';
  END IF;

  v_order_id := btrim(COALESCE(p_input->>'orderId', ''));
  IF v_order_id = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: orderId';
  END IF;

  v_components := p_input->'components';
  IF jsonb_typeof(v_components) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_INPUT: components';
  END IF;
  IF jsonb_array_length(v_components) > 8 THEN
    RAISE EXCEPTION 'INVALID_INPUT: too many components';
  END IF;

  PERFORM 1 FROM public.production_orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  INSERT INTO public.production_order_prices (production_order_id, total_per_piece)
  VALUES (v_order_id, 0)
  ON CONFLICT (production_order_id) DO NOTHING;

  SELECT p.id INTO v_price_id
  FROM public.production_order_prices p
  WHERE p.production_order_id = v_order_id;

  FOR x IN SELECT value FROM jsonb_array_elements(v_components) LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_INPUT: component';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_object_keys(x) AS k
      WHERE k NOT IN ('key', 'value')
    ) THEN
      RAISE EXCEPTION 'INVALID_INPUT: component keys';
    END IF;
    IF COALESCE(x->>'key', '') NOT IN (
      'potong', 'jahit', 'obras', 'finishing',
      'operational', 'material_basic', 'margin', 'jasa_pasang_kancing'
    ) THEN
      RAISE EXCEPTION 'INVALID_INPUT: component key %', COALESCE(x->>'key', '');
    END IF;
    IF x->>'key' = ANY (v_keys) THEN
      RAISE EXCEPTION 'INVALID_INPUT: duplicate component %', x->>'key';
    END IF;
    IF jsonb_typeof(x->'value') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'INVALID_INPUT: component value %', x->>'key';
    END IF;
    v_value := (x->>'value')::numeric;
    IF v_value < 0 OR v_value > 2147483647 OR v_value <> trunc(v_value) THEN
      RAISE EXCEPTION 'INVALID_INPUT: component value %', x->>'key';
    END IF;

    v_keys := v_keys || (x->>'key');
    v_label := CASE x->>'key'
      WHEN 'potong' THEN 'Potong'
      WHEN 'jahit' THEN 'Jahit'
      WHEN 'obras' THEN 'Obras'
      WHEN 'finishing' THEN 'Finishing'
      WHEN 'operational' THEN 'Operational'
      WHEN 'material_basic' THEN 'Material Basic'
      WHEN 'margin' THEN 'Margin'
      WHEN 'jasa_pasang_kancing' THEN 'Jasa Pasang Kancing'
    END;
    v_sort := CASE x->>'key'
      WHEN 'potong' THEN 0
      WHEN 'jahit' THEN 1
      WHEN 'obras' THEN 2
      WHEN 'finishing' THEN 3
      WHEN 'operational' THEN 4
      WHEN 'material_basic' THEN 5
      WHEN 'margin' THEN 6
      WHEN 'jasa_pasang_kancing' THEN 7
    END;

    INSERT INTO public.production_order_price_components (
      order_price_id, component_key, label, amount_per_piece, sort_order
    )
    VALUES (v_price_id, x->>'key', v_label, v_value::integer, v_sort)
    ON CONFLICT (order_price_id, component_key) DO UPDATE
      SET amount_per_piece = EXCLUDED.amount_per_piece,
          label = EXCLUDED.label,
          sort_order = EXCLUDED.sort_order,
          updated_at = now();
  END LOOP;

  DELETE FROM public.production_order_price_components c
  WHERE c.order_price_id = v_price_id
    AND NOT (c.component_key = ANY (v_keys));

  SELECT COALESCE(sum(amount_per_piece), 0)
  INTO v_total
  FROM public.production_order_price_components c
  WHERE c.order_price_id = v_price_id;

  IF v_total > 2147483647 THEN
    RAISE EXCEPTION 'INVALID_INPUT: total overflow';
  END IF;

  UPDATE public.production_order_prices
  SET total_per_piece = v_total::integer,
      updated_at = now()
  WHERE id = v_price_id;

  -- Awal blok Register Harga ---------------------------------------------------
  -- Snapshot komponen yang baru saja ditulis ke Register Harga, meniru blok
  -- historis di order_entry_save (2026-09-07-register-harga.sql) yang terbuang
  -- saat rewrite tranche-A. Baris baru hanya dibuat bila total/komponen berubah
  -- dari baris terakhir order ini; bila sama, cukup identitas + saved_at yang
  -- diperbarui. INSERT di sini juga memicu kpi_capture_order_price ->
  -- kpi_price_versions. Simpan parsial (mis. baru satu komponen) tetap
  -- tercatat; komponen kosong tidak menulis apa pun (tidak ada baris nol).
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('key', pc.component_key, 'label', pc.label, 'value', pc.amount_per_piece)
    ORDER BY pc.sort_order
  ), '[]'::jsonb)
  INTO v_register_components
  FROM public.production_order_price_components pc
  WHERE pc.order_price_id = v_price_id;

  SELECT count(*) INTO v_register_count
  FROM public.production_order_price_components pc
  WHERE pc.order_price_id = v_price_id;

  IF v_register_count > 0 THEN
    SELECT * INTO v_order
    FROM public.production_orders
    WHERE id = v_order_id;

    SELECT COALESCE(NULLIF(btrim(pr.display_name), ''), v_actor::text)
    INTO v_actor_name
    FROM public.profiles pr
    WHERE pr.id = v_actor;
    IF v_actor_name IS NULL THEN
      v_actor_name := v_actor::text;
    END IF;

    SELECT rh.id, rh.total_per_piece, rh.components
    INTO v_last_id, v_last_total, v_last_components
    FROM public.register_harga rh
    WHERE rh.production_order_id = v_order_id
    ORDER BY rh.saved_at DESC, rh.id DESC
    LIMIT 1;

    IF v_last_id IS NOT NULL
       AND v_last_total = v_total::integer
       AND v_last_components = v_register_components THEN
      UPDATE public.register_harga
      SET production_code = v_order.product_note,
          client_production_code = v_order.client_production_code,
          product_id = v_order.product_id,
          product = v_order.product,
          brand = v_order.brand,
          actor = v_actor_name,
          saved_at = now()
      WHERE id = v_last_id;
    ELSE
      INSERT INTO public.register_harga (
        production_order_id, production_code, client_production_code, product_id,
        product, brand, total_per_piece, components, actor, saved_at
      ) VALUES (
        v_order_id,
        v_order.product_note,
        v_order.client_production_code,
        v_order.product_id,
        v_order.product,
        v_order.brand,
        v_total::integer,
        v_register_components,
        v_actor_name,
        now()
      );
    END IF;
  END IF;
  -- Akhir blok Register Harga --------------------------------------------------

  RETURN jsonb_build_object(
    'orderId', v_order_id,
    'totalPerPiece', v_total::integer
  );
END
$function$;

REVOKE ALL ON FUNCTION public.production_order_price_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_order_price_save(jsonb) TO authenticated;


-- ---------------------------------------------------------------------------
-- 2. Backfill: order yang sudah ter-costing tapi belum tercatat di Register
--    Harga. Idempoten (NOT EXISTS); actor menandai asal baris backfill.
-- ---------------------------------------------------------------------------
INSERT INTO public.register_harga (
  production_order_id, production_code, client_production_code, product_id,
  product, brand, total_per_piece, components, actor, saved_at
)
SELECT
  po.id,
  po.product_note,
  po.client_production_code,
  po.product_id,
  po.product,
  po.brand,
  p.total_per_piece,
  (
    SELECT jsonb_agg(
      jsonb_build_object('key', pc.component_key, 'label', pc.label, 'value', pc.amount_per_piece)
      ORDER BY pc.sort_order
    )
    FROM public.production_order_price_components pc
    WHERE pc.order_price_id = p.id
  ),
  'backfill-2026-12-18',
  p.updated_at
FROM public.production_order_prices p
JOIN public.production_orders po ON po.id = p.production_order_id
WHERE EXISTS (
  SELECT 1
  FROM public.production_order_price_components pc
  WHERE pc.order_price_id = p.id
)
  AND NOT EXISTS (
    SELECT 1 FROM public.register_harga rh WHERE rh.production_order_id = po.id
  );

COMMIT;

NOTIFY pgrst, 'reload schema';
