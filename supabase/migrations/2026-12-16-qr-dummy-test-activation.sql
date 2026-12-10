-- Dummy QR test setup (LOCAL dev only): enables the QR operator activation gate
-- via app_settings and seeds one clean dummy production order whose product
-- labels can be issued, enrolled, granted, and paired/scanned at Stasiun QR.
-- The dummy order has NO legacy sewing/kancing/finishing records, so (unlike
-- existing orders) it passes qr_operator_enroll_batch.
BEGIN;

-- 1) Activation gate: settings-driven instead of hardcoded false.
CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_settings
    WHERE key = 'qr_operator_activation_ready' AND value = 'true'::jsonb
  )
$$;

UPDATE public.app_settings SET value = 'true'::jsonb, updated_at = now()
WHERE key = 'qr_operator_activation_ready';
INSERT INTO public.app_settings(key, value)
SELECT 'qr_operator_activation_ready', 'true'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM public.app_settings WHERE key = 'qr_operator_activation_ready');

-- 2) Clean dummy order (5 pcs, 1 variation).
INSERT INTO public.production_orders (
  id, product_note, product, brand, status, lifecycle_stage, marker_gelar
) VALUES (
  'qr-dummy-test-001',
  'PDFF_DUMMY-QR-TEST_B-00_PRDN',
  'Dummy QR Test Product',
  'Livou',
  'DUMMY TEST',
  'CUTTING',
  jsonb_build_object(
    'picId','dummy-qr-test',
    'date', CURRENT_DATE::text,
    'rows', jsonb_build_array(jsonb_build_object('color','Dummy Black','panjangPerGelar',5,'jumlahGelar',1))
  )
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.production_order_variations (
  id, production_order_id, color, size, quantity, variation_id, work_code, sort_order, planned_quantity
) VALUES (
  gen_random_uuid(), 'qr-dummy-test-001', 'Dummy Black', 'M', 5, 'DUMMY-QR-TEST-M', 'DUMMY-QR-TEST-M', 1, 5
)
ON CONFLICT DO NOTHING;

INSERT INTO public.work_orders (
  id, work_code, source_order_id, product_note, product, variation_id,
  warna, size, brand, quantity, prod_status, invoice_status, source_variation_id
)
SELECT
  'qr-dummy-wo-001', 'DUMMY-QR-TEST-M', 'qr-dummy-test-001', 'PDFF_DUMMY-QR-TEST_B-00_PRDN',
  'Dummy QR Test Product', 'DUMMY-QR-TEST-M', 'Dummy Black', 'M', 'Livou', 5, 'NEW', 'NONE', v.id
FROM public.production_order_variations v
WHERE v.production_order_id = 'qr-dummy-test-001'
ON CONFLICT (id) DO NOTHING;

-- Cutting: locked, evidence + PIC filled (required by qr_operator_target).
-- Trigger cutting_sets_planned_quantity keeps variation planned_quantity = 5.
INSERT INTO public.cutting_records (
  id, work_order_id, total_cutting, sisa_cutting, input_by, input_at,
  locked, planned_quantity, evidence_path, execution_date, execution_pic
) VALUES (
  'qr-dummy-cr-001', 'qr-dummy-wo-001', 5, 0, 'dummy-qr-test', now(),
  true, 5, 'dummy/qr-test/cutting-evidence.jpg', CURRENT_DATE, 'Dummy QR Test'
)
ON CONFLICT (id) DO NOTHING;

-- 3) Complete price: copy the 8-component shape from the Gena Pants order.
WITH p AS (
  INSERT INTO public.production_order_prices(production_order_id, total_per_piece)
  SELECT 'qr-dummy-test-001', total_per_piece
  FROM public.production_order_prices
  WHERE production_order_id = 'xl2-d95276420b'
  RETURNING id
)
INSERT INTO public.production_order_price_components(order_price_id, component_key, label, amount_per_piece, sort_order)
SELECT p.id, c.component_key, c.label, c.amount_per_piece, c.sort_order
FROM p
JOIN public.production_order_price_components c
  ON c.order_price_id = (SELECT id FROM public.production_order_prices WHERE production_order_id = 'xl2-d95276420b')
ON CONFLICT DO NOTHING;

-- Sanity before issuing labels.
SELECT 'manifest_ok' AS step, public.qr_cutting_manifest('qr-dummy-test-001') IS NOT NULL AS ok,
       public.production_order_price_is_complete('qr-dummy-test-001') AS price_ok,
       public.qr_operator_activation_ready() AS activation_ok;

-- 4) Issue product labels as owner jan_chun_siong (label admin role).
SELECT set_config('request.jwt.claims',
  '{"sub":"eb334506-7c1c-450b-929a-6567ad9273a7","role":"authenticated","aud":"authenticated"}', true);
SELECT 'issued' AS step, public.qr_product_labels_issue('qr-dummy-test-001') AS result;

-- 5) Enroll batch into QR operator (trigger enforces activation + read committed).
INSERT INTO public.qr_operator_batch_approvals(order_id, batch_issued_at)
SELECT order_id, issued_at FROM public.qr_product_batches WHERE order_id = 'qr-dummy-test-001'
ON CONFLICT (order_id) DO NOTHING;

-- 6) Grant sewing + finishing station to the dev owner actor.
INSERT INTO public.qr_operator_station_grants(actor_id, station)
VALUES
  ('eb334506-7c1c-450b-929a-6567ad9273a7', 'sewing'),
  ('eb334506-7c1c-450b-929a-6567ad9273a7', 'finishing')
ON CONFLICT DO NOTHING;

-- 7) Verify: tailor identity readable + pair piece #1 with tailor PNJ-01.
SELECT 'tailor' AS step, public.qr_tailor_label(1, NULL, false) AS result;
SELECT 'pair' AS step, public.qr_operator_pair(
  'sewing',
  (SELECT token FROM public.qr_product_pieces WHERE order_id = 'qr-dummy-test-001' ORDER BY serial_no LIMIT 1),
  (SELECT token FROM public.qr_tailor_identities WHERE tailor_id = 1)
) AS result;

SELECT 'piece1' AS step, serial_no, token
FROM public.qr_product_pieces WHERE order_id = 'qr-dummy-test-001' ORDER BY serial_no;

COMMIT;
