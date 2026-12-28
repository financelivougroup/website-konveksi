-- Run as the owner of qr_operator_finalize in the migration runner's transaction.
-- Old tabs may still finalize two videos. Only the new Finishing path omits one.
DO $guard$
BEGIN
  IF (SELECT proowner FROM pg_proc WHERE oid='public.qr_operator_finalize(uuid)'::regprocedure) <> current_user::regrole THEN
    RAISE EXCEPTION 'Run as the owner of qr_operator_finalize';
  END IF;
  IF EXISTS (SELECT FROM pg_proc WHERE oid=to_regprocedure('public.qr_operator_finish(uuid,uuid,integer)')
    AND (proowner <> current_user::regrole OR NOT prosecdef OR proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']
      OR prolang <> (SELECT oid FROM pg_language WHERE lanname='plpgsql')
      OR md5(prosrc) <> 'a6405b8db3c9a66a8a2d8980cd50f80a')) THEN
    RAISE EXCEPTION 'Unexpected QR definition: %', 'public.qr_operator_finish(uuid,uuid,integer)'::regprocedure;
  END IF;
END $guard$;

-- Install each CHECK before relaxing the column. Don't drop a same-named
-- constraint that may have been changed independently since this release.
DO $schema$
DECLARE
  spec record;
  existing text;
BEGIN
  FOR spec IN SELECT * FROM (VALUES
    ('public.qr_piece_stage_events'::regclass, 'qr_event_reservation_required',
      $check$CHECK (stage = 'finishing'::text OR reservation_id IS NOT NULL)$check$),
    ('public.qr_customer_publications'::regclass, 'qr_publication_finishing_pair',
      'CHECK ((finishing_reservation_id IS NULL) = (finishing_expires_at IS NULL))')
  ) AS checks(rel, name, expected)
  LOOP
    SELECT pg_get_constraintdef(oid,true) INTO existing FROM pg_constraint
      WHERE conrelid=spec.rel AND conname=spec.name;
    IF NOT FOUND THEN
      EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s',spec.rel,spec.name,spec.expected);
    ELSIF existing IS DISTINCT FROM spec.expected THEN
      RAISE EXCEPTION 'Unexpected QR constraint: %', spec.name;
    END IF;
  END LOOP;
END $schema$;
ALTER TABLE public.qr_piece_stage_events ALTER COLUMN reservation_id DROP NOT NULL;
ALTER TABLE public.qr_customer_publications
  ALTER COLUMN finishing_reservation_id DROP NOT NULL,
  ALTER COLUMN finishing_expires_at DROP NOT NULL;

-- Preserve each function's owner, grants and guards. Require one exact anchor
-- and the reviewed source, also on replay (undo just our edit for comparison).
DO $patch$
DECLARE
  change record;
  definition text;
  source text;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('public.qr_operator_write_projection(public.qr_operator_video_reservations,text,text,timestamptz,jsonb)'::regprocedure,
     'e5bf89b3a1eaa0d4077574b0f483e1af',
     $old$DECLARE projection_id text := 'QR-' || r.reservation_id::text;$old$,
     $new$DECLARE projection_id text := p_receipt->>'projectionId';$new$),

    -- The deployed Worker requires exactly two proofs with string expiresAt.
    -- With media.finishing null it keeps playback unavailable for that slot.
    ('public.qr_customer_get(uuid,uuid)'::regprocedure,
     '7866068d307f98efeae3593890fb5511',
     $old$jsonb_build_object('stage','finishing','state',CASE WHEN statement_timestamp() < pub.finishing_expires_at
          THEN 'published' ELSE 'expired' END,'expiresAt',pub.finishing_expires_at,'playback','unavailable')$old$,
     $new$jsonb_build_object('stage','finishing','state',CASE WHEN statement_timestamp() < coalesce(pub.finishing_expires_at,pub.sewing_expires_at)
          THEN 'published' ELSE 'expired' END,'expiresAt',coalesce(pub.finishing_expires_at,pub.sewing_expires_at),'playback','unavailable')$new$),

    -- Keep the verified video CTE intact. Only an event with NO reservation
    -- may take the second branch; a bad video must never count as an omission.
    ('public.qr_customer_publish_piece(uuid,uuid)'::regprocedure,
     'f3cd9dd271b2989048eb6822c5118e8b',
     $old$  FROM verified s JOIN verified f ON f.tailor_code = s.tailor_code AND f.tailor_token = s.tailor_token
    AND f.recorded_at >= s.recorded_at$old$,
     $new$  FROM verified s JOIN (
    SELECT * FROM verified
    UNION ALL
    SELECT e.stage, e.recorded_at, e.reservation_id, ti.tailor_code, ti.token, NULL::timestamptz
    FROM public.qr_piece_stage_events e
    JOIN public.qr_tailor_identities ti ON ti.tailor_code = e.sewing_tailor_code AND ti.tailor_id = e.sewing_tailor_id
    WHERE e.product_token = piece.token AND e.stage = 'finishing' AND e.reservation_id IS NULL
  ) f ON f.tailor_code = s.tailor_code AND f.tailor_token = s.tailor_token
    AND CASE WHEN f.reservation_id IS NULL THEN f.recorded_at > s.recorded_at
             ELSE f.recorded_at >= s.recorded_at END$new$)
  ) AS edits(fn, prior, anchor, replacement)
  LOOP
    SELECT pg_get_functiondef(oid), prosrc INTO definition, source FROM pg_proc
      WHERE oid=change.fn AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog'];
    IF NOT FOUND THEN RAISE EXCEPTION 'Unexpected QR definition: %', change.fn; END IF;
    IF cardinality(string_to_array(definition,change.anchor)) = 2 AND strpos(definition,change.replacement) = 0
       AND md5(source) = change.prior THEN
      EXECUTE replace(definition,change.anchor,change.replacement);
    ELSIF cardinality(string_to_array(definition,change.replacement)) <> 2 OR strpos(definition,change.anchor) <> 0
       OR md5(replace(source,change.replacement,change.anchor)) <> change.prior THEN
      RAISE EXCEPTION 'Unexpected QR definition: %', change.fn;
    END IF;
  END LOOP;
END $patch$;

CREATE OR REPLACE FUNCTION public.qr_operator_finish(p_product_token uuid, p_tailor_token uuid, p_finishing_pic_id integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := auth.uid();
  r public.qr_operator_video_reservations%ROWTYPE;
  target jsonb;
  receipt jsonb;
  pic text;
  t timestamptz;
BEGIN
  PERFORM public.dashboard_access_require('qr-operator','t');
  PERFORM FROM public.qr_operator_enrollment_epoch WHERE singleton FOR SHARE;
  PERFORM FROM public.qr_product_pieces p WHERE p.token = p_product_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_PAIR_DENIED' USING ERRCODE = '42501'; END IF;

  -- As in finalize, replay only the same completed intent. The immutable
  -- Sewing reservation pins the scanned sticker without exposing it in the receipt.
  SELECT f.finalize_receipt INTO receipt
    FROM public.qr_piece_stage_events f
    JOIN public.qr_piece_stage_events s ON s.product_token = f.product_token AND s.stage = 'sewing'
    JOIN public.qr_operator_video_reservations v ON v.reservation_id = s.reservation_id
      AND v.tailor_id = f.sewing_tailor_id AND v.tailor_code = f.sewing_tailor_code
   WHERE f.product_token = p_product_token AND f.stage = 'finishing' AND f.reservation_id IS NULL
     AND f.recorder_id = actor AND f.finishing_pic_id = p_finishing_pic_id AND v.tailor_token = p_tailor_token;
  IF FOUND THEN RETURN receipt; END IF;

  SELECT ti.tailor_id INTO r.tailor_id FROM public.qr_tailor_identities ti WHERE ti.token = p_tailor_token;
  PERFORM FROM public.register_penjahit worker
    WHERE worker.id IN (r.tailor_id,p_finishing_pic_id) ORDER BY worker.id FOR SHARE;
  target := public.qr_operator_target(actor,'finishing',p_product_token,p_tailor_token,p_finishing_pic_id);
  IF target IS NULL OR (target->>'tailorId')::integer IS DISTINCT FROM r.tailor_id THEN
    RAISE EXCEPTION 'QR_PAIR_DENIED' USING ERRCODE = '42501';
  END IF;
  SELECT worker.pic_penjahit INTO pic FROM public.register_penjahit worker WHERE worker.id = p_finishing_pic_id;
  IF nullif(btrim(pic),'') IS NULL THEN RAISE EXCEPTION 'QR_PROJECTION_PIC_REQUIRED'; END IF;

  -- Carry the validated pair to the private writer, never insert a reservation.
  r.reservation_id := NULL;
  r.product_token := p_product_token;
  r.station := 'finishing';
  r.actor_id := actor;
  r.order_id := target->>'orderId';
  r.work_order_id := target->>'workOrderId';
  r.variation_id := (target->>'variationId')::uuid;
  r.tailor_code := target->>'tailorCode';
  r.finishing_pic_id := p_finishing_pic_id;
  t := clock_timestamp();
  -- History treats QR-<uuid> as a playable reservation, not a plain report.
  receipt := jsonb_build_object('orderId',r.order_id,'workOrderId',r.work_order_id,'variationId',r.variation_id,
    'serial',target->>'serial','stage',r.station,'tailorCode',r.tailor_code,'tailorId',r.tailor_id,
    'finishingPicId',r.finishing_pic_id,'actorId',actor,'recordedAt',t,
    'projectionId','QR-FINISHING-' || gen_random_uuid(),'quantity',1);
  PERFORM public.qr_operator_write_projection(r,NULL,pic,t,receipt);
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.qr_operator_finish(uuid,uuid,integer) FROM PUBLIC, anon, service_role, postgres;
GRANT EXECUTE ON FUNCTION public.qr_operator_finish(uuid,uuid,integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
