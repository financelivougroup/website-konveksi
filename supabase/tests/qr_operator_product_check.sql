-- Dev only. Run after the migration inside BEGIN ... ROLLBACK via Supabase MCP.
-- Seed immutable events with the projection role, without changing any guard.
DO $test$
<<probe>>
DECLARE
  actor uuid; blocked uuid; p public.qr_product_pieces%ROWTYPE; sibling uuid;
  tailor public.qr_tailor_identities%ROWTYPE; fin integer; station text;
  rid uuid; pic text; recorded timestamptz; enrolled boolean;
  denied constant jsonb := '{"status":"unavailable"}';
  ready constant jsonb := '{"status":"ready"}';
  missing constant jsonb := '{"status":"sewing_required"}';
BEGIN
  IF current_database() <> 'konveksi_local' THEN RAISE EXCEPTION 'dev only'; END IF;
  -- Keep all fixture writes in a subtransaction even if run standalone.
  IF has_function_privilege('anon','public.qr_operator_product_check(text,uuid)','execute')
    OR has_function_privilege('service_role','public.qr_operator_product_check(text,uuid)','execute')
    THEN RAISE EXCEPTION 'unexpected execute privilege'; END IF;
  SELECT pr.id INTO STRICT actor FROM public.profiles pr JOIN public.qr_operator_station_grants g ON g.actor_id=pr.id
    WHERE pr.role='owner' AND g.station IN ('sewing','finishing') GROUP BY pr.id HAVING count(*)=2 LIMIT 1;
  SELECT pr.id INTO STRICT blocked FROM public.profiles pr JOIN public.qr_operator_station_grants g ON g.actor_id=pr.id
    JOIN public.dashboard_access_roles dr ON dr.system_role AND dr.base=pr.role
    WHERE dr.rules->>'qr-operator' IN ('none','view') AND g.station='sewing' LIMIT 1;
  SELECT t.* INTO STRICT tailor FROM public.qr_tailor_identities t JOIN public.register_penjahit s ON s.id=t.tailor_id
    WHERE t.issued_at IS NOT NULL AND nullif(btrim(s.pic_penjahit),'') IS NOT NULL LIMIT 1;
  SELECT id INTO STRICT fin FROM public.register_penjahit WHERE lower(posisi)='finishing' AND id<>tailor.tailor_id
    AND nullif(btrim(pic_penjahit),'') IS NOT NULL LIMIT 1;
  FOREACH enrolled IN ARRAY ARRAY[true,false] LOOP
    SELECT pp.* INTO STRICT p FROM public.qr_product_pieces pp JOIN public.qr_operator_batch_approvals a USING(order_id)
      WHERE EXISTS (SELECT FROM public.qr_operator_enrolled_orders q WHERE q.order_id=pp.order_id) = enrolled
        AND NOT EXISTS (SELECT FROM public.qr_operator_video_reservations r WHERE r.product_token=pp.token)
        AND EXISTS (SELECT FROM public.qr_product_pieces s WHERE s.order_id=pp.order_id AND s.token<>pp.token)
      LIMIT 1;
    SELECT token INTO STRICT sibling FROM public.qr_product_pieces s WHERE s.order_id=p.order_id AND s.token<>p.token
      AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events e WHERE e.product_token=s.token) LIMIT 1;
    PERFORM set_config('request.jwt.claim.sub',actor::text,true);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    SET LOCAL ROLE authenticated;
    IF public.qr_operator_product_check('sewing',p.token) IS DISTINCT FROM ready
      OR public.qr_operator_product_check('finishing',p.token) IS DISTINCT FROM missing
      OR public.qr_operator_product_check(NULL,p.token) IS DISTINCT FROM denied
      OR public.qr_operator_product_check('kancing',p.token) IS DISTINCT FROM denied
      OR public.qr_operator_product_check('sewing',NULL) IS DISTINCT FROM denied
      OR public.qr_operator_product_check('sewing',gen_random_uuid()) IS DISTINCT FROM denied
      OR public.qr_operator_product_check('sewing',tailor.token) IS DISTINCT FROM denied
      THEN RAISE EXCEPTION 'initial states, enrolled=%',enrolled; END IF;
    RESET ROLE;
    FOREACH station IN ARRAY ARRAY['sewing','finishing'] LOOP
      rid := gen_random_uuid(); recorded := clock_timestamp();
      INSERT INTO public.qr_operator_video_reservations(reservation_id,actor_id,grant_id,approval_id,product_token,
        order_id,work_order_id,variation_id,station,tailor_token,tailor_code,tailor_id,finishing_pic_id,
        content_type,size_bytes,issued_at,expires_at,is_current,attested_at,etag,sha256)
      SELECT rid,actor,g.grant_id,a.approval_id,p.token,p.order_id,p.work_order_id,p.variation_id,g.station,
        tailor.token,tailor.tailor_code,tailor.tailor_id,CASE WHEN g.station='finishing' THEN fin END,
        'video/webm',100,recorded,recorded+interval '15 minutes',true,recorded,'fixture',repeat('a',64)
      FROM public.qr_operator_station_grants g CROSS JOIN public.qr_operator_batch_approvals a
      WHERE g.actor_id=actor AND g.station=probe.station AND a.order_id=p.order_id;
      IF public.qr_operator_product_check('finishing',p.token) IS DISTINCT FROM
        (CASE WHEN station='sewing' THEN missing ELSE ready END) THEN RAISE EXCEPTION 'reservation counted as event'; END IF;
      SET LOCAL ROLE qr_operator_projection_writer;
      INSERT INTO public.qr_piece_stage_events(product_token,stage,recorder_id,tailor_code,finishing_pic_id,
        recorded_at,reservation_id,sewing_tailor_id,sewing_tailor_code,finalize_receipt)
      VALUES(p.token,station,actor,CASE WHEN station='sewing' THEN tailor.tailor_code END,
        CASE WHEN station='finishing' THEN fin END,recorded,rid,tailor.tailor_id,tailor.tailor_code,'{}');
      RESET ROLE;
      SELECT btrim(pic_penjahit) INTO STRICT pic FROM public.register_penjahit WHERE id=CASE WHEN station='sewing' THEN tailor.tailor_id ELSE fin END;
      SET LOCAL ROLE authenticated;
      IF public.qr_operator_product_check(station,p.token) IS DISTINCT FROM
          jsonb_build_object('status','already_recorded','picName',pic,'recordedAt',recorded)
        OR public.qr_operator_product_check('finishing',sibling) IS DISTINCT FROM missing
        OR (station='sewing' AND public.qr_operator_product_check('finishing',p.token) IS DISTINCT FROM ready)
        THEN RAISE EXCEPTION 'stage isolation %, enrolled=%',station,enrolled; END IF;
      RESET ROLE;
    END LOOP;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub',blocked::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',blocked,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  IF public.qr_operator_product_check('sewing',p.token) IS DISTINCT FROM denied THEN RAISE EXCEPTION 'module denial'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  UPDATE public.app_settings SET value='false' WHERE key='qr_operator_activation_ready';
  IF public.qr_operator_product_check('sewing',p.token) IS DISTINCT FROM denied THEN RAISE EXCEPTION 'activation'; END IF;
  UPDATE public.app_settings SET value='true' WHERE key='qr_operator_activation_ready';
  DELETE FROM public.qr_operator_station_grants g WHERE g.actor_id=actor AND g.station='sewing';
  IF public.qr_operator_product_check('sewing',p.token) IS DISTINCT FROM denied
    OR public.qr_operator_product_check('finishing',p.token)->>'status' IS DISTINCT FROM 'already_recorded'
    THEN RAISE EXCEPTION 'station denial'; END IF;
  DELETE FROM public.qr_operator_batch_approvals WHERE order_id=p.order_id;
  IF public.qr_operator_product_check('finishing',p.token) IS DISTINCT FROM denied THEN RAISE EXCEPTION 'legacy approval'; END IF;
  SET CONSTRAINTS ALL IMMEDIATE;
  RAISE SQLSTATE 'ZX001' USING MESSAGE='rollback product check fixtures';
EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
END;
$test$;
