-- Apply after the complete Dec 8 QR sequence (label, evidence, finalization,
-- publication, playback). Do not reinterpret legacy Kancing logs as piece proof.
-- New enrollments require Sewing -> Kancing -> Finishing; preexisting enrollment
-- keeps its original rules without data backfill or retroactive stage events.
-- HOLD remains false: restore and audit source lifecycle/price/Actual Cutting/staff
-- guards and verify real private R2 end-to-end before approving operational batches.
-- `p_finishing_pic_id` / `finishingPicId` retain their wire names: for non-Sewing
-- stations they identify the actual station PIC, separately from the scanned tailor.
-- Customer SQL intentionally still publishes and resolves only Sewing and Finishing.
BEGIN;

-- Explicit predecessor check; do not install a replacement or a fabricated baseline.
DO $$ BEGIN
  PERFORM 'public.qr_customer_lookup_private(uuid,uuid)'::regprocedure;
END $$;

LOCK TABLE public.kancing_records IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.kancing_records WHERE left(id,3) = 'QR-') THEN
    RAISE EXCEPTION 'QR_PROJECTION_NAMESPACE_IN_USE';
  END IF;
END $$;

-- The constant missing-value default grandfathers existing rows without an UPDATE.
ALTER TABLE public.qr_operator_enrolled_orders ADD COLUMN requires_kancing boolean NOT NULL DEFAULT false;
ALTER TABLE public.qr_operator_enrolled_orders ALTER COLUMN requires_kancing SET DEFAULT true;

ALTER TABLE public.qr_operator_station_grants
  DROP CONSTRAINT qr_operator_station_grants_station_check,
  ADD CONSTRAINT qr_operator_station_grants_station_check CHECK (station IN ('sewing','kancing','finishing'));
ALTER TABLE public.qr_operator_video_reservations
  DROP CONSTRAINT qr_operator_video_reservations_station_check,
  DROP CONSTRAINT qr_operator_video_reservations_check1,
  ADD CONSTRAINT qr_operator_video_reservations_station_check CHECK (station IN ('sewing','kancing','finishing')),
  ADD CONSTRAINT qr_operator_video_reservations_station_pic_check CHECK (
    (station = 'sewing' AND finishing_pic_id IS NULL)
    OR (station IN ('kancing','finishing') AND finishing_pic_id IS NOT NULL AND finishing_pic_id <> tailor_id));
ALTER TABLE public.qr_piece_stage_events
  DROP CONSTRAINT qr_piece_stage_events_stage_check,
  DROP CONSTRAINT qr_piece_stage_events_check,
  ADD CONSTRAINT qr_piece_stage_events_stage_check CHECK (stage IN ('sewing','kancing','finishing')),
  ADD CONSTRAINT qr_piece_stage_events_stage_pic_check CHECK (
    (stage = 'sewing' AND tailor_code IS NOT NULL AND finishing_pic_id IS NULL)
    OR (stage IN ('kancing','finishing') AND tailor_code IS NULL AND finishing_pic_id IS NOT NULL
      AND finishing_pic_id <> sewing_tailor_id));

CREATE OR REPLACE FUNCTION public.qr_operator_enroll_batch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'QR_APPROVAL_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  IF public.qr_operator_activation_ready() IS NOT TRUE THEN
    RAISE EXCEPTION 'QR_ACTIVATION_HELD' USING ERRCODE = '42501';
  END IF;
  -- Enrollment must read a fresh snapshot after waiting for in-flight legacy DML.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'QR_ENROLLMENT_REQUIRES_READ_COMMITTED' USING ERRCODE = '25000';
  END IF;
  UPDATE public.qr_operator_enrollment_epoch SET epoch = epoch + 1;
  IF NOT EXISTS (SELECT FROM public.qr_product_batches b WHERE b.order_id = NEW.order_id
                 AND b.issued_at = NEW.batch_issued_at
                 AND public.qr_cutting_keys(public.qr_cutting_manifest(b.order_id)) = public.qr_cutting_keys(b.cutting_manifest))
     OR EXISTS (SELECT FROM public.qr_product_pieces p
                WHERE p.order_id = NEW.order_id AND (
                  EXISTS (SELECT FROM public.sewing_records s WHERE s.work_order_id = p.work_order_id AND left(s.id,3) <> 'QR-')
                  OR EXISTS (SELECT FROM public.finishing_records f WHERE f.work_order_id = p.work_order_id AND left(f.id,3) <> 'QR-')
                  OR (coalesce((SELECT q.requires_kancing FROM public.qr_operator_enrolled_orders q WHERE q.order_id = p.order_id),true)
                      AND EXISTS (SELECT FROM public.kancing_records k WHERE k.work_order_id = p.work_order_id AND left(k.id,3) <> 'QR-'))))
  THEN RAISE EXCEPTION 'QR_BATCH_NOT_ENROLLABLE'; END IF;
  INSERT INTO public.qr_operator_enrolled_orders(order_id,requires_kancing) VALUES (NEW.order_id,true)
  ON CONFLICT (order_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.qr_operator_guard_legacy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  old_row jsonb;
  new_row jsonb;
  order_ids text[];
  work_ids text[];
  variation_ids uuid[];
BEGIN
  IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;
  CASE TG_TABLE_NAME
    WHEN 'production_orders' THEN
      order_ids := ARRAY[old_row->>'id',new_row->>'id'];
    WHEN 'production_order_variations' THEN
      order_ids := ARRAY[old_row->>'production_order_id',new_row->>'production_order_id'];
      variation_ids := ARRAY[(old_row->>'id')::uuid,(new_row->>'id')::uuid];
    WHEN 'work_orders' THEN
      order_ids := ARRAY[old_row->>'source_order_id',new_row->>'source_order_id'];
      work_ids := ARRAY[old_row->>'id',new_row->>'id'];
      variation_ids := ARRAY[(old_row->>'source_variation_id')::uuid,(new_row->>'source_variation_id')::uuid];
    ELSE
      work_ids := ARRAY[old_row->>'work_order_id',new_row->>'work_order_id'];
  END CASE;
  IF (TG_TABLE_NAME IN ('sewing_records','kancing_records','finishing_records')
      AND (left(old_row->>'id',3) = 'QR-' OR left(new_row->>'id',3) = 'QR-'))
    OR EXISTS (SELECT FROM public.qr_operator_enrolled_orders q WHERE q.order_id = ANY(order_ids))
    OR EXISTS (SELECT FROM public.qr_product_pieces p JOIN public.qr_operator_enrolled_orders q USING (order_id)
               WHERE (p.work_order_id = ANY(work_ids) OR p.variation_id = ANY(variation_ids))
                 AND (TG_TABLE_NAME <> 'kancing_records' OR q.requires_kancing))
  THEN RAISE EXCEPTION 'QR_ENROLLED_WRITE_DENIED' USING ERRCODE = '42501'; END IF;
  RETURN NULL;
END;
$$;

-- Reuse the enrollment epoch and guard both directions of a legacy row move.
CREATE TRIGGER qr_operator_enrollment_lock BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
  ON public.kancing_records FOR EACH STATEMENT EXECUTE FUNCTION public.qr_operator_lock_enrollment();
CREATE TRIGGER qr_operator_legacy_guard AFTER UPDATE OR DELETE
  ON public.kancing_records FOR EACH ROW EXECUTE FUNCTION public.qr_operator_guard_legacy();
CREATE TRIGGER qr_operator_legacy_insert_guard AFTER INSERT ON public.kancing_records
  FOR EACH ROW WHEN (current_user <> 'qr_operator_projection_writer')
  EXECUTE FUNCTION public.qr_operator_guard_legacy();
ALTER TABLE public.kancing_records ENABLE ALWAYS TRIGGER qr_operator_enrollment_lock,
  ENABLE ALWAYS TRIGGER qr_operator_legacy_guard, ENABLE ALWAYS TRIGGER qr_operator_legacy_insert_guard;
REVOKE TRIGGER ON public.kancing_records FROM PUBLIC, anon, authenticated, service_role;
DO $$ BEGIN
  IF has_table_privilege('anon','public.kancing_records','TRIGGER')
     OR has_table_privilege('authenticated','public.kancing_records','TRIGGER')
     OR has_table_privilege('service_role','public.kancing_records','TRIGGER')
  THEN RAISE EXCEPTION 'QR_LEGACY_INHERITED_TRIGGER_PRIVILEGE: kancing_records'; END IF;
END $$;

GRANT INSERT (id,work_order_id,work_code,pic_kancing,qty_kancing,tgl_laporan,input_by,input_at)
  ON public.kancing_records TO qr_operator_projection_writer;
CREATE POLICY qr_operator_kancing_insert ON public.kancing_records FOR INSERT
  TO qr_operator_projection_writer WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.qr_operator_target(
  p_actor_id uuid, p_station text, p_product_token uuid, p_tailor_token uuid, p_finishing_pic_id integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  piece public.qr_product_pieces%ROWTYPE;
  v_grant uuid;
  v_approval uuid;
  v_batch_issued_at timestamptz;
  v_target jsonb;
BEGIN
  IF p_actor_id IS NULL OR p_station IS NULL OR p_station NOT IN ('sewing','kancing','finishing')
     OR p_product_token IS NULL OR p_tailor_token IS NULL OR p_product_token = p_tailor_token
     OR (p_station = 'sewing' AND p_finishing_pic_id IS NOT NULL)
     OR (p_station IN ('kancing','finishing') AND (p_finishing_pic_id IS NULL OR p_finishing_pic_id <= 0))
  THEN RETURN NULL; END IF;

  -- Reject unenrolled actors before locking any QR piece they may request.
  IF NOT EXISTS (SELECT FROM public.qr_operator_station_grants g
                   WHERE g.actor_id = p_actor_id AND g.station = p_station)
  THEN RETURN NULL; END IF;
  SELECT * INTO piece FROM public.qr_product_pieces p WHERE p.token = p_product_token FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT g.grant_id INTO v_grant FROM public.qr_operator_station_grants g
    WHERE g.actor_id = p_actor_id AND g.station = p_station FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT a.approval_id,a.batch_issued_at INTO v_approval,v_batch_issued_at
    FROM public.qr_operator_batch_approvals a WHERE a.order_id = piece.order_id FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT jsonb_build_object('grantId',v_grant,'approvalId',v_approval,
    'orderId',piece.order_id,'workOrderId',piece.work_order_id,'variationId',piece.variation_id,
    'serial',b.batch_code || '-' || lpad(piece.serial_no::text,greatest(3,length(piece.serial_no::text)),'0'),
    'stage',p_station,'tailorId',t.tailor_id,'tailorCode',t.tailor_code,'finishingPicId',p_finishing_pic_id)
  INTO v_target
  FROM public.qr_product_batches b
  JOIN public.qr_operator_enrolled_orders q ON q.order_id = b.order_id
  JOIN public.production_orders o ON o.id = b.order_id
  JOIN public.work_orders w ON w.id = piece.work_order_id AND w.source_order_id = o.id
    AND w.source_variation_id = piece.variation_id
  JOIN public.production_order_variations v ON v.id = w.source_variation_id AND v.production_order_id = o.id
  JOIN public.qr_tailor_identities t ON t.token = p_tailor_token AND t.issued_at IS NOT NULL
  JOIN public.register_penjahit tailor ON tailor.id = t.tailor_id
  WHERE b.order_id = piece.order_id AND b.issued_at = v_batch_issued_at
    AND o.lifecycle_stage IN ('CUTTING','PROGRESS')
    AND w.prod_status IN ('NEW','PROGRESS') AND w.invoice_status = 'NONE'
    AND lower(btrim(tailor.status)) = 'aktif' AND lower(btrim(tailor.posisi)) = 'penjahit'
    AND (p_station = 'sewing' OR (p_finishing_pic_id <> t.tailor_id AND EXISTS (
      SELECT FROM public.register_penjahit f WHERE f.id = p_finishing_pic_id
        AND lower(btrim(f.status)) = 'aktif'
        AND (lower(btrim(f.posisi)) = 'finishing' OR (p_station = 'kancing' AND lower(btrim(f.posisi)) = 'penjahit'))
        AND (p_station <> 'kancing' OR nullif(btrim(f.pic_penjahit),'') IS NOT NULL))))
    AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events e
      WHERE e.product_token = p_product_token AND e.stage = p_station)
    AND (p_station <> 'kancing' OR q.requires_kancing)
    -- Use the exact finalized predecessor for this piece and scanned tailor, not
    -- a Work Order total or a pending/attested-only reservation.
    AND (p_station = 'sewing' OR EXISTS (
      SELECT FROM public.qr_piece_stage_events e
      JOIN public.qr_operator_video_reservations r ON r.reservation_id = e.reservation_id
      WHERE e.product_token = p_product_token
        AND e.stage = CASE WHEN p_station = 'finishing' AND q.requires_kancing THEN 'kancing' ELSE 'sewing' END
        AND e.sewing_tailor_id = t.tailor_id AND e.sewing_tailor_code = t.tailor_code
        AND r.product_token = e.product_token AND r.station = e.stage AND r.tailor_token = t.token
        AND r.actor_id = e.recorder_id AND r.tailor_id = e.sewing_tailor_id AND r.tailor_code = e.sewing_tailor_code
        AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
        AND r.order_id = piece.order_id AND r.work_order_id = piece.work_order_id AND r.variation_id = piece.variation_id
        AND r.is_current AND r.attested_at <= e.recorded_at))
    AND public.qr_operator_activation_ready() IS TRUE
    AND NOT EXISTS (SELECT FROM public.sewing_records s WHERE s.work_order_id = w.id AND left(s.id,3) <> 'QR-')
    AND NOT EXISTS (SELECT FROM public.finishing_records f WHERE f.work_order_id = w.id AND left(f.id,3) <> 'QR-')
    AND (NOT q.requires_kancing OR NOT EXISTS (
      SELECT FROM public.kancing_records k WHERE k.work_order_id = w.id AND left(k.id,3) <> 'QR-'))
    AND public.production_order_price_is_complete(o.id) IS TRUE
    AND public.qr_cutting_keys(public.qr_cutting_manifest(o.id)) = public.qr_cutting_keys(b.cutting_manifest)
    AND EXISTS (SELECT FROM public.cutting_records c WHERE c.work_order_id = w.id
      AND c.planned_quantity = v.planned_quantity AND nullif(btrim(c.execution_pic),'') IS NOT NULL
      AND nullif(btrim(c.evidence_path),'') IS NOT NULL);
  RETURN v_target;
END;
$$;

CREATE OR REPLACE FUNCTION public.qr_operator_write_projection(r public.qr_operator_video_reservations,
  p_work_code text, p_pic text, p_recorded_at timestamptz, p_receipt jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE projection_id text := 'QR-' || r.reservation_id::text;
DECLARE business_date date := (p_recorded_at AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  INSERT INTO public.qr_piece_stage_events (product_token,stage,recorder_id,tailor_code,finishing_pic_id,
    recorded_at,reservation_id,sewing_tailor_id,sewing_tailor_code,finalize_receipt)
  VALUES (r.product_token,r.station,r.actor_id,CASE WHEN r.station = 'sewing' THEN r.tailor_code END,
    r.finishing_pic_id,p_recorded_at,r.reservation_id,r.tailor_id,r.tailor_code,p_receipt);
  IF r.station = 'sewing' THEN
    INSERT INTO public.sewing_records (id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan,input_by,input_at)
    VALUES (projection_id,r.work_order_id,p_work_code,p_pic,1,business_date,r.actor_id::text,p_recorded_at);
  ELSIF r.station = 'kancing' THEN
    INSERT INTO public.kancing_records (id,work_order_id,work_code,pic_kancing,qty_kancing,tgl_laporan,input_by,input_at)
    VALUES (projection_id,r.work_order_id,p_work_code,p_pic,1,business_date,r.actor_id::text,p_recorded_at);
  ELSIF r.station = 'finishing' THEN
    INSERT INTO public.finishing_records (id,work_order_id,qty_finishing,tgl_import,synced_at,source,sync_status,input_by,pic_finishing)
    VALUES (projection_id,r.work_order_id,1,business_date,p_recorded_at,'qr','OK',r.actor_id::text,p_pic);
  ELSE RAISE EXCEPTION 'QR_STATION_UNSUPPORTED';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.qr_operator_finalize(p_reservation_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := auth.uid();
  r public.qr_operator_video_reservations%ROWTYPE;
  receipt jsonb;
  serial text;
  work_code text;
  pic text;
  t timestamptz;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'QR_FINALIZE_DENIED' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.qr_operator_video_reservations res
  WHERE res.reservation_id = p_reservation_id AND res.actor_id = actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_FINALIZE_DENIED' USING ERRCODE = '42501'; END IF;

  PERFORM FROM public.qr_operator_enrollment_epoch WHERE singleton FOR SHARE;
  PERFORM FROM public.qr_product_pieces p WHERE p.token = r.product_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_FINALIZE_DENIED' USING ERRCODE = '42501'; END IF;
  SELECT e.finalize_receipt INTO receipt FROM public.qr_piece_stage_events e
    WHERE e.reservation_id = r.reservation_id AND e.recorder_id = actor;
  IF FOUND THEN RETURN receipt; END IF;

  -- Hold both staff identities through the existing eligibility recheck. Sorted
  -- locks avoid an inversion when simultaneous pieces use the same staff pair.
  PERFORM FROM public.register_penjahit worker
    WHERE worker.id IN (r.tailor_id,r.finishing_pic_id) ORDER BY worker.id FOR SHARE;
  r := public.qr_operator_video_check(actor,p_reservation_id);
  IF r.reservation_id IS NULL OR r.is_current IS NOT TRUE THEN
    RAISE EXCEPTION 'QR_FINALIZE_DENIED' USING ERRCODE = '42501';
  END IF;
  IF r.attested_at IS NULL THEN RAISE EXCEPTION 'QR_ATTESTATION_REQUIRED'; END IF;
  -- video_check already revalidated the station-specific predecessor under the piece lock.

  SELECT b.batch_code || '-' || lpad(p.serial_no::text,greatest(3,length(p.serial_no::text)),'0'),
         w.work_code, worker.pic_penjahit
  INTO serial,work_code,pic
  FROM public.qr_product_pieces p JOIN public.qr_product_batches b USING (order_id)
  JOIN public.work_orders w ON w.id = p.work_order_id
  JOIN public.register_penjahit worker ON worker.id = coalesce(r.finishing_pic_id,r.tailor_id)
  WHERE p.token = r.product_token AND lower(btrim(worker.status)) = 'aktif'
    AND CASE r.station
      WHEN 'sewing' THEN lower(btrim(worker.posisi)) = 'penjahit'
      WHEN 'kancing' THEN lower(btrim(worker.posisi)) IN ('penjahit','finishing')
      WHEN 'finishing' THEN lower(btrim(worker.posisi)) = 'finishing'
      ELSE false END
  FOR SHARE OF worker;
  IF NOT FOUND OR nullif(btrim(pic),'') IS NULL THEN RAISE EXCEPTION 'QR_PROJECTION_PIC_REQUIRED'; END IF;
  t := clock_timestamp();
  receipt := jsonb_build_object('reservationId',r.reservation_id,'orderId',r.order_id,
    'workOrderId',r.work_order_id,'variationId',r.variation_id,'serial',serial,'stage',r.station,
    'tailorCode',r.tailor_code,'tailorId',r.tailor_id,'finishingPicId',r.finishing_pic_id,
    'actorId',actor,'recordedAt',t,'projectionId','QR-' || r.reservation_id::text,'quantity',1);
  PERFORM public.qr_operator_write_projection(r,work_code,pic,t,receipt);
  RETURN receipt;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
