-- Retire the production step only. Keep BOM and price components. Backup before applying.
-- The schema must match the reviewed operators; never discard QR evidence or messages.
DO $retire$
DECLARE d text; f oid;
BEGIN
 SET LOCAL search_path = public, pg_catalog;
 SET LOCAL lock_timeout = '5s';
 IF to_regclass('public.kancing_records') IS NULL THEN RETURN; END IF;
 LOCK TABLE public.kancing_records, public.qr_operator_station_grants, public.production_discussions, public.qr_operator_enrolled_orders, public.finishing_records IN ACCESS EXCLUSIVE MODE;
 IF EXISTS (SELECT FROM public.qr_piece_stage_events WHERE stage='kancing') OR EXISTS (SELECT FROM public.qr_operator_video_reservations WHERE station='kancing') OR EXISTS (SELECT FROM public.production_discussions WHERE stage='kancing') THEN RAISE EXCEPTION 'Archive QR evidence/discussion first'; END IF;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='dashboard_access_tables';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$    ('production-monitoring','production_orders production_order_variations production_order_prices production_order_price_components production_discussions work_orders cutting_records sewing_records kancing_records finishing_records production_code_sequence raw_product_monitoring master_imports'),
$old$)=0 THEN RAISE EXCEPTION 'Review drift: dashboard_access_tables'; END IF;
  d:=replace(d,$old$    ('production-monitoring','production_orders production_order_variations production_order_prices production_order_price_components production_discussions work_orders cutting_records sewing_records kancing_records finishing_records production_code_sequence raw_product_monitoring master_imports'),
$old$,$new$    ('production-monitoring','production_orders production_order_variations production_order_prices production_order_price_components production_discussions work_orders cutting_records sewing_records finishing_records production_code_sequence raw_product_monitoring master_imports'),
$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='delivery_read';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$ RETURN jsonb_build_object('lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('woId',b.wo,'orderId',b.po,'code',b.code,'client',coalesce(b.client,''),'address',public.delivery_client_address(b.client),'product',b.product,'color',b.color,'size',b.size,'plan',b.plan,'cutting',b.c,'sewing',b.s,'kancing',b.k,'finished',b.f,'delivered',b.sent,'received',b.received,'available',b.available,'reason',b.reason,
$old$)=0 THEN RAISE EXCEPTION 'Review drift: delivery_read'; END IF;
  d:=replace(d,$old$ RETURN jsonb_build_object('lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('woId',b.wo,'orderId',b.po,'code',b.code,'client',coalesce(b.client,''),'address',public.delivery_client_address(b.client),'product',b.product,'color',b.color,'size',b.size,'plan',b.plan,'cutting',b.c,'sewing',b.s,'kancing',b.k,'finished',b.f,'delivered',b.sent,'received',b.received,'available',b.available,'reason',b.reason,
$old$,$new$ RETURN jsonb_build_object('lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('woId',b.wo,'orderId',b.po,'code',b.code,'client',coalesce(b.client,''),'address',public.delivery_client_address(b.client),'product',b.product,'color',b.color,'size',b.size,'plan',b.plan,'cutting',b.c,'sewing',b.s,'finished',b.f,'delivered',b.sent,'received',b.received,'available',b.available,'reason',b.reason,
$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='permanent_delete_execute';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$ public.invoice_payment_files,public.invoice_payments,public.invoices,public.kancing_records,
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_execute'; END IF;
  d:=replace(d,$old$ public.invoice_payment_files,public.invoice_payments,public.invoices,public.kancing_records,
$old$,$new$ public.invoice_payment_files,public.invoice_payments,public.invoices,
$new$);
  IF strpos(d,$old$ IF p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records') THEN
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_execute'; END IF;
  d:=replace(d,$old$ IF p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records') THEN
$old$,$new$ IF p_module IN ('cutting_records','sewing_records','finishing_records') THEN
$new$);
  IF strpos(d,$old$  'complain_files','complain_penalti','cutting_records','sewing_records','kancing_records','finishing_records',
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_execute'; END IF;
  d:=replace(d,$old$  'complain_files','complain_penalti','cutting_records','sewing_records','kancing_records','finishing_records',
$old$,$new$  'complain_files','complain_penalti','cutting_records','sewing_records','finishing_records',
$new$);
  IF strpos(d,$old$ IF p_module IN ('invoices','cutting_records','sewing_records','kancing_records','finishing_records') THEN
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_execute'; END IF;
  d:=replace(d,$old$ IF p_module IN ('invoices','cutting_records','sewing_records','kancing_records','finishing_records') THEN
$old$,$new$ IF p_module IN ('invoices','cutting_records','sewing_records','finishing_records') THEN
$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='permanent_delete_graph';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$ ELSIF p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records') THEN
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_graph'; END IF;
  d:=replace(d,$old$ ELSIF p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records') THEN
$old$,$new$ ELSIF p_module IN ('cutting_records','sewing_records','finishing_records') THEN
$new$);
  IF strpos(d,$old$ IF p_module IN ('invoices','cutting_records','sewing_records','kancing_records','finishing_records') THEN
  FOREACH v_table IN ARRAY ARRAY['cutting_records','sewing_records','kancing_records','finishing_records'] LOOP
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_graph'; END IF;
  d:=replace(d,$old$ IF p_module IN ('invoices','cutting_records','sewing_records','kancing_records','finishing_records') THEN
  FOREACH v_table IN ARRAY ARRAY['cutting_records','sewing_records','kancing_records','finishing_records'] LOOP
$old$,$new$ IF p_module IN ('invoices','cutting_records','sewing_records','finishing_records') THEN
  FOREACH v_table IN ARRAY ARRAY['cutting_records','sewing_records','finishing_records'] LOOP
$new$);
  IF strpos(d,$old$ IF v_po_graph OR p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records') THEN
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_graph'; END IF;
  d:=replace(d,$old$ IF v_po_graph OR p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records') THEN
$old$,$new$ IF v_po_graph OR p_module IN ('cutting_records','sewing_records','finishing_records') THEN
$new$);
  IF strpos(d,$old$  FOREACH v_table IN ARRAY ARRAY['cutting_records','sewing_records','kancing_records','finishing_records'] LOOP
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_graph'; END IF;
  d:=replace(d,$old$  FOREACH v_table IN ARRAY ARRAY['cutting_records','sewing_records','kancing_records','finishing_records'] LOOP
$old$,$new$  FOREACH v_table IN ARRAY ARRAY['cutting_records','sewing_records','finishing_records'] LOOP
$new$);
  IF strpos(d,$old$  IF (v_po_graph OR p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records')) AND EXISTS(
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_graph'; END IF;
  d:=replace(d,$old$  IF (v_po_graph OR p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records')) AND EXISTS(
$old$,$new$  IF (v_po_graph OR p_module IN ('cutting_records','sewing_records','finishing_records')) AND EXISTS(
$new$);
  IF strpos(d,$old$    OR EXISTS(SELECT FROM public.kancing_records WHERE lower(btrim(pic_kancing))=v_norm)
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_graph'; END IF;
  d:=replace(d,$old$    OR EXISTS(SELECT FROM public.kancing_records WHERE lower(btrim(pic_kancing))=v_norm)
$old$,$new$$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='permanent_delete_modules';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$ 'kancing_records','finishing_records','invoices','invoice_payments','payments',
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_modules'; END IF;
  d:=replace(d,$old$ 'kancing_records','finishing_records','invoices','invoice_payments','payments',
$old$,$new$ 'finishing_records','invoices','invoice_payments','payments',
$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='permanent_delete_recompute';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$    AND coalesce((SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=w.id),0)>=w.quantity
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_recompute'; END IF;
  d:=replace(d,$old$    AND coalesce((SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=w.id),0)>=w.quantity
$old$,$new$$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='permanent_delete_writer_guard';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$  ('staff',lower(btrim(r->>'pic_penjahit'))),('staff',lower(btrim(r->>'pic_kancing'))),
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_writer_guard'; END IF;
  d:=replace(d,$old$  ('staff',lower(btrim(r->>'pic_penjahit'))),('staff',lower(btrim(r->>'pic_kancing'))),
$old$,$new$  ('staff',lower(btrim(r->>'pic_penjahit'))),
$new$);
  IF strpos(d,$old$    OR coalesce((SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=wo.id),0)<wo.quantity
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_writer_guard'; END IF;
  d:=replace(d,$old$    OR coalesce((SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=wo.id),0)<wo.quantity
$old$,$new$$new$);
  IF strpos(d,$old$    OR coalesce((SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=NEW.id),0)<NEW.quantity
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_writer_guard'; END IF;
  d:=replace(d,$old$    OR coalesce((SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=NEW.id),0)<NEW.quantity
$old$,$new$$new$);
  IF strpos(d,$old$ ELSIF TG_TABLE_NAME IN ('cutting_records','sewing_records','kancing_records','finishing_records') AND TG_OP='INSERT' THEN
$old$)=0 THEN RAISE EXCEPTION 'Review drift: permanent_delete_writer_guard'; END IF;
  d:=replace(d,$old$ ELSIF TG_TABLE_NAME IN ('cutting_records','sewing_records','kancing_records','finishing_records') AND TG_OP='INSERT' THEN
$old$,$new$ ELSIF TG_TABLE_NAME IN ('cutting_records','sewing_records','finishing_records') AND TG_OP='INSERT' THEN
$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='production_invoice_guard';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$    (SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=w.id) k,
$old$)=0 THEN RAISE EXCEPTION 'Review drift: production_invoice_guard'; END IF;
  d:=replace(d,$old$    (SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=w.id) k,
$old$,$new$$new$);
  IF strpos(d,$old$   AND c>=s AND s>=k AND k>=f AND f>=quantity AND EXISTS(
$old$)=0 THEN RAISE EXCEPTION 'Review drift: production_invoice_guard'; END IF;
  d:=replace(d,$old$   AND c>=s AND s>=k AND k>=f AND f>=quantity AND EXISTS(
$old$,$new$   AND c>=s AND s>=f AND f>=quantity AND EXISTS(
$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='production_order_has_progress';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$        OR EXISTS (SELECT 1 FROM public.kancing_records kr WHERE kr.work_order_id = wo.id)
$old$)=0 THEN RAISE EXCEPTION 'Review drift: production_order_has_progress'; END IF;
  d:=replace(d,$old$        OR EXISTS (SELECT 1 FROM public.kancing_records kr WHERE kr.work_order_id = wo.id)
$old$,$new$$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='production_quantity_guard';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$  parent_order text; no_button boolean;
$old$)=0 THEN RAISE EXCEPTION 'Review drift: production_quantity_guard'; END IF;
  d:=replace(d,$old$  parent_order text; no_button boolean;
$old$,$new$  parent_order text;
$new$);
  IF strpos(d,$old$  SELECT EXISTS(SELECT FROM public.qr_operator_enrolled_orders WHERE order_id=parent_order AND requires_kancing IS FALSE) INTO no_button;
$old$)=0 THEN RAISE EXCEPTION 'Review drift: production_quantity_guard'; END IF;
  d:=replace(d,$old$  SELECT EXISTS(SELECT FROM public.qr_operator_enrolled_orders WHERE order_id=parent_order AND requires_kancing IS FALSE) INTO no_button;
$old$,$new$$new$);
  IF strpos(d,$old$    (SELECT coalesce(sum(qty_kancing),0) FROM public.kancing_records WHERE work_order_id=w),
$old$)=0 THEN RAISE EXCEPTION 'Review drift: production_quantity_guard'; END IF;
  d:=replace(d,$old$    (SELECT coalesce(sum(qty_kancing),0) FROM public.kancing_records WHERE work_order_id=w),
$old$,$new$$new$);
  IF strpos(d,$old$    IF qty[stage]+delta>qty[CASE WHEN stage=4 AND no_button THEN 2 ELSE stage-1 END] THEN
$old$)=0 THEN RAISE EXCEPTION 'Review drift: production_quantity_guard'; END IF;
  d:=replace(d,$old$    IF qty[stage]+delta>qty[CASE WHEN stage=4 AND no_button THEN 2 ELSE stage-1 END] THEN
$old$,$new$    IF qty[stage]+delta>qty[stage-1] THEN
$new$);
  IF strpos(d,$old$  IF (stage<4 AND qty[stage]<qty[stage+1] AND NOT(stage=3 AND no_button))
     OR (stage=2 AND no_button AND qty[4]>qty[2]) THEN
$old$)=0 THEN RAISE EXCEPTION 'Review drift: production_quantity_guard'; END IF;
  d:=replace(d,$old$  IF (stage<4 AND qty[stage]<qty[stage+1] AND NOT(stage=3 AND no_button))
     OR (stage=2 AND no_button AND qty[4]>qty[2]) THEN
$old$,$new$  IF stage<3 AND qty[stage]<qty[stage+1] THEN
$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='qr_operator_enroll_batch';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$                  OR (coalesce((SELECT q.requires_kancing FROM public.qr_operator_enrolled_orders q WHERE q.order_id = p.order_id),true)
                      AND EXISTS (SELECT FROM public.kancing_records k WHERE k.work_order_id = p.work_order_id AND left(k.id,3) <> 'QR-'))))
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_enroll_batch'; END IF;
  d:=replace(d,$old$                  OR (coalesce((SELECT q.requires_kancing FROM public.qr_operator_enrolled_orders q WHERE q.order_id = p.order_id),true)
                      AND EXISTS (SELECT FROM public.kancing_records k WHERE k.work_order_id = p.work_order_id AND left(k.id,3) <> 'QR-'))))
$old$,$new$  ))
$new$);
  IF strpos(d,$old$  INSERT INTO public.qr_operator_enrolled_orders(order_id,requires_kancing) VALUES (NEW.order_id,true)
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_enroll_batch'; END IF;
  d:=replace(d,$old$  INSERT INTO public.qr_operator_enrolled_orders(order_id,requires_kancing) VALUES (NEW.order_id,true)
$old$,$new$  INSERT INTO public.qr_operator_enrolled_orders(order_id) VALUES (NEW.order_id)
$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='qr_operator_finalize';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$      WHEN 'kancing' THEN lower(btrim(worker.posisi)) IN ('penjahit','finishing')
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_finalize'; END IF;
  d:=replace(d,$old$      WHEN 'kancing' THEN lower(btrim(worker.posisi)) IN ('penjahit','finishing')
$old$,$new$$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='qr_operator_guard_legacy';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$  IF (TG_TABLE_NAME IN ('sewing_records','kancing_records','finishing_records')
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_guard_legacy'; END IF;
  d:=replace(d,$old$  IF (TG_TABLE_NAME IN ('sewing_records','kancing_records','finishing_records')
$old$,$new$  IF (TG_TABLE_NAME IN ('sewing_records','finishing_records')
$new$);
  IF strpos(d,$old$                 AND (TG_TABLE_NAME <> 'kancing_records' OR q.requires_kancing))
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_guard_legacy'; END IF;
  d:=replace(d,$old$                 AND (TG_TABLE_NAME <> 'kancing_records' OR q.requires_kancing))
$old$,$new$    )
$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='qr_operator_target';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$  v_requires_kancing boolean := false;
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$  v_requires_kancing boolean := false;
$old$,$new$$new$);
  IF strpos(d,$old$  IF p_actor_id IS NULL OR p_station IS NULL OR p_station NOT IN ('sewing','kancing','finishing')
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$  IF p_actor_id IS NULL OR p_station IS NULL OR p_station NOT IN ('sewing','kancing','finishing')
$old$,$new$  IF p_actor_id IS NULL OR p_station IS NULL OR p_station NOT IN ('sewing','finishing')
$new$);
  IF strpos(d,$old$     OR (p_station IN ('kancing','finishing') AND (p_finishing_pic_id IS NULL OR p_finishing_pic_id <= 0))
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$     OR (p_station IN ('kancing','finishing') AND (p_finishing_pic_id IS NULL OR p_finishing_pic_id <= 0))
$old$,$new$     OR (p_station IN ('finishing') AND (p_finishing_pic_id IS NULL OR p_finishing_pic_id <= 0))
$new$);
  IF strpos(d,$old$  SELECT coalesce(q.requires_kancing,false) INTO v_requires_kancing
    FROM public.qr_operator_enrolled_orders q WHERE q.order_id = piece.order_id;
  v_requires_kancing := coalesce(v_requires_kancing,false);
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$  SELECT coalesce(q.requires_kancing,false) INTO v_requires_kancing
    FROM public.qr_operator_enrolled_orders q WHERE q.order_id = piece.order_id;
  v_requires_kancing := coalesce(v_requires_kancing,false);
$old$,$new$$new$);
  IF strpos(d,$old$    -- Existing labels always follow Sewing -> Kancing -> Finishing: an
    -- enrolled_orders flag does not exist for these orders, and inventing
    -- one is out of scope. Finishing therefore requires the finalized
    -- kancing predecessor for this piece (checked below), never sewing alone.
    v_requires_kancing := true;
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$    -- Existing labels always follow Sewing -> Kancing -> Finishing: an
    -- enrolled_orders flag does not exist for these orders, and inventing
    -- one is out of scope. Finishing therefore requires the finalized
    -- kancing predecessor for this piece (checked below), never sewing alone.
    v_requires_kancing := true;
$old$,$new$$new$);
  IF strpos(d,$old$          AND (lower(btrim(f.posisi)) = 'finishing' OR (p_station = 'kancing' AND lower(btrim(f.posisi)) = 'penjahit'))
          AND (p_station <> 'kancing' OR nullif(btrim(f.pic_penjahit),'') IS NOT NULL))))
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$          AND (lower(btrim(f.posisi)) = 'finishing' OR (p_station = 'kancing' AND lower(btrim(f.posisi)) = 'penjahit'))
          AND (p_station <> 'kancing' OR nullif(btrim(f.pic_penjahit),'') IS NOT NULL))))
$old$,$new$      AND lower(btrim(f.posisi)) = 'finishing')))
$new$);
  IF strpos(d,$old$      AND (p_station <> 'kancing' OR v_requires_kancing)
      -- Exact finalized predecessor for this piece and scanned tailor, same
      -- reservation join as the live guard. For finishing on existing orders
      -- this resolves to the kancing event because v_requires_kancing is true.
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$      AND (p_station <> 'kancing' OR v_requires_kancing)
      -- Exact finalized predecessor for this piece and scanned tailor, same
      -- reservation join as the live guard. For finishing on existing orders
      -- this resolves to the kancing event because v_requires_kancing is true.
$old$,$new$    -- Require finalized sewing for this piece and tailor.
$new$);
  IF strpos(d,$old$          AND e.stage = CASE WHEN p_station = 'finishing' AND v_requires_kancing THEN 'kancing' ELSE 'sewing' END
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$          AND e.stage = CASE WHEN p_station = 'finishing' AND v_requires_kancing THEN 'kancing' ELSE 'sewing' END
$old$,$new$        AND e.stage = 'sewing'
$new$);
  IF strpos(d,$old$      -- lifecycle, WO status/invoice, legacy sewing/finishing/kancing records
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$      -- lifecycle, WO status/invoice, legacy sewing/finishing/kancing records
$old$,$new$      -- lifecycle, WO status/invoice, legacy sewing/finishing records
$new$);
  IF strpos(d,$old$      AND (p_station <> 'kancing' OR v_requires_kancing)
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$      AND (p_station <> 'kancing' OR v_requires_kancing)
$old$,$new$$new$);
  IF strpos(d,$old$      AND (NOT v_requires_kancing OR NOT EXISTS (
        SELECT FROM public.kancing_records k WHERE k.work_order_id = w.id AND left(k.id,3) <> 'QR-'))
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_target'; END IF;
  d:=replace(d,$old$      AND (NOT v_requires_kancing OR NOT EXISTS (
        SELECT FROM public.kancing_records k WHERE k.work_order_id = w.id AND left(k.id,3) <> 'QR-'))
$old$,$new$$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='qr_operator_write_projection';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$  ELSIF r.station = 'kancing' THEN
    INSERT INTO public.kancing_records (id,work_order_id,work_code,pic_kancing,qty_kancing,tgl_laporan,input_by,input_at)
    VALUES (projection_id,r.work_order_id,p_work_code,p_pic,1,business_date,r.actor_id::text,p_recorded_at);
$old$)=0 THEN RAISE EXCEPTION 'Review drift: qr_operator_write_projection'; END IF;
  d:=replace(d,$old$  ELSIF r.station = 'kancing' THEN
    INSERT INTO public.kancing_records (id,work_order_id,work_code,pic_kancing,qty_kancing,tgl_laporan,input_by,input_at)
    VALUES (projection_id,r.work_order_id,p_work_code,p_pic,1,business_date,r.actor_id::text,p_recorded_at);
$old$,$new$$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  SELECT oid INTO STRICT f FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='delivery_close';
  d := pg_get_functiondef(f);
  IF strpos(d,$old$ IF memo IS NULL AND EXISTS(SELECT FROM public.delivery_balance WHERE po=p_order AND (f<>plan OR c<>f OR s<>f OR (NOT no_buttons AND k<>f))) THEN RAISE EXCEPTION 'DELIVERY_REASON';END IF;
$old$)=0 THEN RAISE EXCEPTION 'Review drift: delivery_close'; END IF;
  d:=replace(d,$old$ IF memo IS NULL AND EXISTS(SELECT FROM public.delivery_balance WHERE po=p_order AND (f<>plan OR c<>f OR s<>f OR (NOT no_buttons AND k<>f))) THEN RAISE EXCEPTION 'DELIVERY_REASON';END IF;
$old$,$new$ IF memo IS NULL AND EXISTS(SELECT FROM public.delivery_balance WHERE po=p_order AND (f<>plan OR c<>f OR s<>f)) THEN RAISE EXCEPTION 'DELIVERY_REASON';END IF;
$new$);
  IF d ILIKE '%kancing%' THEN RAISE EXCEPTION 'Stage dependency remains: %',f::regprocedure; END IF;
  EXECUTE d;
  DROP VIEW public.delivery_balance;
  EXECUTE $view$CREATE VIEW public.delivery_balance AS  WITH totals AS (
         SELECT w.id AS wo,
            w.source_order_id AS po,
            COALESCE(NULLIF(o.product_note, ''::text), o.id) AS code,
            TRIM(BOTH FROM o.brand) AS client,
            COALESCE(w.product, o.product, ''::text) AS product,
            COALESCE(w.warna, v.color, ''::text) AS color,
            COALESCE(w.size, v.size, ''::text) AS size,
            COALESCE(v.planned_quantity, w.quantity, 0) AS plan,
            o.created_at,
            COALESCE(( SELECT sum(cutting_records.total_cutting) AS sum
                   FROM cutting_records
                  WHERE (cutting_records.work_order_id = w.id)), (0)::bigint) AS c,
            COALESCE(( SELECT sum(sewing_records.qty_selesai) AS sum
                   FROM sewing_records
                  WHERE (sewing_records.work_order_id = w.id)), (0)::bigint) AS s,
            COALESCE(( SELECT sum(finishing_records.qty_finishing) AS sum
                   FROM finishing_records
                  WHERE (finishing_records.work_order_id = w.id)), (0)::bigint) AS f,
            d.sent,
            d.reserved,
            d.received,
            cl.reason,
            ((cl.order_id IS NOT NULL) OR (NOT (o.lifecycle_stage IS DISTINCT FROM 'COMPLETED'::text))) AS closed,
            ((o.lifecycle_stage = 'PROGRESS'::text) OR ((COALESCE(o.created_by, ''::text) ~~* '%excel%'::text) AND (o.lifecycle_stage = ANY (ARRAY['PREPARE'::text, 'CUTTING'::text]))) OR (o.lifecycle_stage IS NULL)) AS eligible
           FROM ((((work_orders w
             JOIN production_orders o ON ((o.id = w.source_order_id)))
             LEFT JOIN production_order_variations v ON (((v.id = w.source_variation_id) AND (v.production_order_id = o.id))))
             LEFT JOIN delivery_closures cl ON ((cl.order_id = o.id)))
             CROSS JOIN LATERAL ( SELECT COALESCE(sum(i.qty) FILTER (WHERE (n.dispatched_date IS NOT NULL)), (0)::bigint) AS sent,
                    COALESCE(sum(i.qty) FILTER (WHERE (n.dispatched_date IS NULL)), (0)::bigint) AS reserved,
                    COALESCE(sum(i.qty) FILTER (WHERE (n.received_date IS NOT NULL)), (0)::bigint) AS received
                   FROM (delivery_items i
                     JOIN delivery_notes n ON ((n.id = i.note_id)))
                  WHERE (i.wo_id = w.id)) d)
          WHERE (o.status = 'PULLED'::text)
        )
 SELECT wo,
    po,
    code,
    client,
    product,
    color,
    size,
    plan,
    created_at,
    c,
    s,
    f,
    sent,
    received,
    reason,
    closed,
    eligible,
    ((c >= s) AND (s >= f) AND (f >= sent)) AS sane,
        CASE
            WHEN ((NOT closed) AND eligible) THEN GREATEST((0)::bigint, ((f - sent) - reserved))
            ELSE (0)::bigint
        END AS available,
    reserved
   FROM totals;$view$;
  REVOKE ALL ON public.delivery_balance FROM PUBLIC,anon,authenticated,service_role;
  DROP TRIGGER production_quantity_limit ON public.finishing_records;
  DROP TRIGGER production_quantity_reduction ON public.finishing_records;
  CREATE TRIGGER production_quantity_limit BEFORE INSERT OR DELETE OR UPDATE ON public.finishing_records FOR EACH ROW EXECUTE FUNCTION public.production_quantity_guard('3','qty_finishing');
  CREATE CONSTRAINT TRIGGER production_quantity_reduction AFTER DELETE OR UPDATE ON public.finishing_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.production_quantity_guard('3','qty_finishing');
  DELETE FROM public.qr_operator_station_grants WHERE station='kancing';
  ALTER TABLE public.qr_operator_station_grants DROP CONSTRAINT qr_operator_station_grants_station_check, ADD CONSTRAINT qr_operator_station_grants_station_check CHECK (station IN ('sewing','finishing'));
  ALTER TABLE public.production_discussions DROP CONSTRAINT production_discussions_stage_check, ADD CONSTRAINT production_discussions_stage_check CHECK (stage IN ('general','cutting','sewing','finishing'));
  CREATE OR REPLACE TRIGGER control_log AFTER INSERT OR DELETE OR UPDATE ON public.qr_operator_enrolled_orders FOR EACH ROW EXECUTE FUNCTION public.control_capture('order_id','order_id');
  ALTER TABLE public.qr_operator_enrolled_orders DROP COLUMN requires_kancing;
  ALTER TABLE public.master_raw_data DROP COLUMN IF EXISTS kancing;
  DROP TABLE public.kancing_records RESTRICT;
  NOTIFY pgrst,'reload schema';
END $retire$;
