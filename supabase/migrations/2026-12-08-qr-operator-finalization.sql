-- Apply after qr-operator-evidence. This migration never enrolls a real batch.
-- RELEASE HOLD: restore/audit authorized lifecycle, price, staff and Actual Cutting
-- writes before enrollment; a reviewed manifest is not proof of historical provenance
-- (including genuine Cutting media). Legacy price/component and staff tables remain
-- writable and could still manufacture complete pricing or PIC eligibility. Resolve
-- the production Kancing → Finishing gate:
-- the QR predecessor is per-piece Sewing, while existing Kancing proof is only a
-- directly writable, per-WO aggregate. Neither a total nor this QR event proves that
-- the scanned piece passed Kancing. No live reservation/finalization is enabled here.
-- Enrollment permanently freezes order/variation/WO/Cutting/Sewing/Finishing rows
-- for that batch, even after approval revocation; no unfreeze or delete path is added.
-- Status/invoice lifecycle for enrolled batches needs a separately approved writer.
BEGIN;

CREATE ROLE qr_operator_projection_writer NOLOGIN NOINHERIT NOBYPASSRLS;

CREATE TABLE public.qr_operator_enrolled_orders (
  order_id text PRIMARY KEY REFERENCES public.qr_product_batches(order_id) ON DELETE RESTRICT
);
-- Every guarded legacy statement takes a shared row lock before touching any rows.
-- First approval advances this row while taking the exclusive lock. The row version
-- matters: an older repeatable-read writer fails serialization instead of missing a
-- newly committed enrollment in its snapshot. Ordinary legacy writers share the lock.
CREATE TABLE public.qr_operator_enrollment_epoch (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  epoch bigint NOT NULL DEFAULT 0
);
INSERT INTO public.qr_operator_enrollment_epoch DEFAULT VALUES;
ALTER TABLE public.qr_operator_enrolled_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_operator_enrollment_epoch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qr_operator_enrolled_orders, public.qr_operator_enrollment_epoch
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$ SELECT false $$;

CREATE FUNCTION public.qr_operator_enroll_batch() RETURNS trigger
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
                  OR EXISTS (SELECT FROM public.finishing_records f WHERE f.work_order_id = p.work_order_id AND left(f.id,3) <> 'QR-')))
  THEN RAISE EXCEPTION 'QR_BATCH_NOT_ENROLLABLE'; END IF;
  INSERT INTO public.qr_operator_enrolled_orders(order_id) VALUES (NEW.order_id)
  ON CONFLICT (order_id) DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER qr_operator_enroll_batch BEFORE INSERT OR UPDATE ON public.qr_operator_batch_approvals
  FOR EACH ROW EXECUTE FUNCTION public.qr_operator_enroll_batch();

CREATE FUNCTION public.qr_operator_lock_enrollment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM FROM public.qr_operator_enrollment_epoch WHERE singleton FOR SHARE;
  -- TRUNCATE has no row triggers. Permit legacy empty-enrollment behavior only.
  IF TG_OP = 'TRUNCATE' AND EXISTS (SELECT FROM public.qr_operator_enrolled_orders) THEN
    RAISE EXCEPTION 'QR_ENROLLED_TRUNCATE_DENIED' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.qr_operator_guard_legacy() RETURNS trigger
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
  IF (TG_TABLE_NAME IN ('sewing_records','finishing_records')
      AND (left(old_row->>'id',3) = 'QR-' OR left(new_row->>'id',3) = 'QR-'))
    OR EXISTS (SELECT FROM public.qr_operator_enrolled_orders q WHERE q.order_id = ANY(order_ids))
    OR EXISTS (SELECT FROM public.qr_product_pieces p JOIN public.qr_operator_enrolled_orders q USING (order_id)
               WHERE p.work_order_id = ANY(work_ids) OR p.variation_id = ANY(variation_ids))
  THEN RAISE EXCEPTION 'QR_ENROLLED_WRITE_DENIED' USING ERRCODE = '42501'; END IF;
  RETURN NULL;
END;
$$;

-- Take DDL locks before checking the reserved namespace, so a concurrent legacy
-- writer cannot claim an ID after the check but before the triggers are installed.
LOCK TABLE public.production_orders, public.production_order_variations, public.work_orders,
  public.cutting_records, public.sewing_records, public.finishing_records IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE rel text;
BEGIN
  -- Prefix chosen outside the legacy SR-/FR- allocator. Do not reinterpret existing rows.
  IF EXISTS (SELECT FROM public.sewing_records WHERE left(id,3) = 'QR-')
     OR EXISTS (SELECT FROM public.finishing_records WHERE left(id,3) = 'QR-')
  THEN RAISE EXCEPTION 'QR_PROJECTION_NAMESPACE_IN_USE'; END IF;
  FOREACH rel IN ARRAY ARRAY['production_orders','production_order_variations','work_orders',
                            'cutting_records','sewing_records','finishing_records'] LOOP
    EXECUTE format('CREATE TRIGGER qr_operator_enrollment_lock BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.qr_operator_lock_enrollment()',rel);
    EXECUTE format('CREATE TRIGGER qr_operator_legacy_guard AFTER UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.qr_operator_guard_legacy()',rel);
    -- Use invoker identity in WHEN, before entering the private SECURITY DEFINER
    -- function. No bypass for the owner of legacy SECURITY DEFINER RPCs.
    EXECUTE format('CREATE TRIGGER qr_operator_legacy_insert_guard AFTER INSERT ON public.%I FOR EACH ROW %s EXECUTE FUNCTION public.qr_operator_guard_legacy()',rel,
      CASE WHEN rel IN ('sewing_records','finishing_records') THEN 'WHEN (current_user <> ''qr_operator_projection_writer'')' ELSE '' END);
    EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER qr_operator_enrollment_lock, ENABLE ALWAYS TRIGGER qr_operator_legacy_guard, ENABLE ALWAYS TRIGGER qr_operator_legacy_insert_guard',rel);
    -- Live legacy ALL grants include TRIGGER, allowing guard replacement. This
    -- removes DDL privilege, not ordinary DML on unenrolled rows.
    EXECUTE format('REVOKE TRIGGER ON public.%I FROM PUBLIC, anon, authenticated, service_role',rel);
    IF has_table_privilege('anon',format('public.%I',rel),'TRIGGER')
       OR has_table_privilege('authenticated',format('public.%I',rel),'TRIGGER')
       OR has_table_privilege('service_role',format('public.%I',rel),'TRIGGER')
    THEN RAISE EXCEPTION 'QR_LEGACY_INHERITED_TRIGGER_PRIVILEGE: %',rel; END IF;
  END LOOP;
END;
$$;

-- No prior trusted writer exists. Abort rather than invent receipts/projections for
-- preexisting events. The reservation FK anchors each immutable receipt to one intent.
ALTER TABLE public.qr_piece_stage_events
  ADD COLUMN reservation_id uuid NOT NULL UNIQUE REFERENCES public.qr_operator_video_reservations(reservation_id),
  ADD COLUMN sewing_tailor_id integer NOT NULL,
  ADD COLUMN sewing_tailor_code text NOT NULL REFERENCES public.qr_tailor_identities(tailor_code),
  ADD COLUMN finalize_receipt jsonb NOT NULL CHECK (jsonb_typeof(finalize_receipt) = 'object'),
  ADD CHECK (stage <> 'sewing' OR tailor_code = sewing_tailor_code);

CREATE FUNCTION public.qr_operator_immutable_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'QR_EVENT_IMMUTABLE' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER qr_operator_event_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
  ON public.qr_piece_stage_events FOR EACH STATEMENT EXECUTE FUNCTION public.qr_operator_immutable_event();
CREATE TRIGGER qr_operator_event_writer BEFORE INSERT ON public.qr_piece_stage_events
  FOR EACH ROW WHEN (current_user <> 'qr_operator_projection_writer')
  EXECUTE FUNCTION public.qr_operator_immutable_event();
ALTER TABLE public.qr_piece_stage_events ENABLE ALWAYS TRIGGER qr_operator_event_append_only,
  ENABLE ALWAYS TRIGGER qr_operator_event_writer;

-- Change only the old helper's legacy-overlap predicates, not its lock order,
-- enrollment generations, station restrictions or upstream snapshot rechecks.
-- A prefix in either log is now authoritative because the guarded writer alone
-- creates it, and the migration refused any prior use of that prefix.
DO $$
DECLARE
  definition text := pg_get_functiondef('public.qr_operator_target(uuid,text,uuid,uuid,integer)'::regprocedure);
  old_predicate constant text := $old$AND NOT EXISTS (SELECT FROM public.sewing_records s WHERE s.work_order_id = w.id)
    AND NOT EXISTS (SELECT FROM public.finishing_records f WHERE f.work_order_id = w.id)$old$;
  new_predicate constant text := $new$AND public.qr_operator_activation_ready() IS TRUE
    AND EXISTS (SELECT FROM public.qr_operator_enrolled_orders q WHERE q.order_id = o.id)
    AND NOT EXISTS (SELECT FROM public.sewing_records s WHERE s.work_order_id = w.id AND left(s.id,3) <> 'QR-')
    AND NOT EXISTS (SELECT FROM public.finishing_records f WHERE f.work_order_id = w.id AND left(f.id,3) <> 'QR-')$new$;
BEGIN
  IF position(old_predicate IN definition) = 0 THEN RAISE EXCEPTION 'QR_OPERATOR_TARGET_CONTRACT_CHANGED'; END IF;
  EXECUTE replace(definition,old_predicate,new_predicate);
END;
$$;

GRANT USAGE ON SCHEMA public TO qr_operator_projection_writer;
GRANT INSERT (product_token,stage,recorder_id,tailor_code,finishing_pic_id,recorded_at,
  reservation_id,sewing_tailor_id,sewing_tailor_code,finalize_receipt)
  ON public.qr_piece_stage_events TO qr_operator_projection_writer;
CREATE POLICY qr_operator_event_insert ON public.qr_piece_stage_events FOR INSERT
  TO qr_operator_projection_writer WITH CHECK (true);
GRANT INSERT (id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan,input_by,input_at)
  ON public.sewing_records TO qr_operator_projection_writer;
GRANT INSERT (id,work_order_id,qty_finishing,tgl_import,synced_at,source,sync_status,input_by,pic_finishing)
  ON public.finishing_records TO qr_operator_projection_writer;
CREATE POLICY qr_operator_sewing_insert ON public.sewing_records FOR INSERT
  TO qr_operator_projection_writer WITH CHECK (true);
CREATE POLICY qr_operator_finishing_insert ON public.finishing_records FOR INSERT
  TO qr_operator_projection_writer WITH CHECK (true);

-- Private capability has only INSERT privileges and no membership for API roles.
-- No media key is placed in the legacy logs' publicly/readable image fields.
CREATE FUNCTION public.qr_operator_write_projection(r public.qr_operator_video_reservations,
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
  ELSE
    INSERT INTO public.finishing_records (id,work_order_id,qty_finishing,tgl_import,synced_at,source,sync_status,input_by,pic_finishing)
    VALUES (projection_id,r.work_order_id,1,business_date,p_recorded_at,'qr','OK',r.actor_id::text,p_pic);
  END IF;
END;
$$;
ALTER FUNCTION public.qr_operator_write_projection(public.qr_operator_video_reservations,text,text,timestamptz,jsonb)
  OWNER TO qr_operator_projection_writer;

-- Exact intent is the reservation UUID, scoped to auth.uid(). A completed retry
-- returns stored history even after revocation; it authorizes no new work or media.
-- New work follows piece -> grant -> approval -> reservation (same as the Worker).
CREATE FUNCTION public.qr_operator_finalize(p_reservation_id uuid) RETURNS jsonb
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
  IF r.station = 'finishing' AND NOT EXISTS (
    SELECT FROM public.qr_piece_stage_events e WHERE e.product_token = r.product_token
      AND e.stage = 'sewing' AND e.sewing_tailor_id = r.tailor_id AND e.sewing_tailor_code = r.tailor_code
  ) THEN RAISE EXCEPTION 'QR_SEWING_REQUIRED'; END IF;

  SELECT b.batch_code || '-' || lpad(p.serial_no::text,greatest(3,length(p.serial_no::text)),'0'),
         w.work_code, worker.pic_penjahit
  INTO serial,work_code,pic
  FROM public.qr_product_pieces p JOIN public.qr_product_batches b USING (order_id)
  JOIN public.work_orders w ON w.id = p.work_order_id
  JOIN public.register_penjahit worker ON worker.id = coalesce(r.finishing_pic_id,r.tailor_id)
  WHERE p.token = r.product_token AND lower(btrim(worker.status)) = 'aktif'
    AND lower(btrim(worker.posisi)) = CASE WHEN r.station = 'sewing' THEN 'penjahit' ELSE 'finishing' END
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

REVOKE ALL ON FUNCTION public.qr_operator_activation_ready(), public.qr_operator_enroll_batch(),
  public.qr_operator_lock_enrollment(), public.qr_operator_guard_legacy(), public.qr_operator_immutable_event(),
  public.qr_operator_finalize(uuid),
  public.qr_operator_write_projection(public.qr_operator_video_reservations,text,text,timestamptz,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
-- The migration executor owns the outer RPC, but not the private writer.
DO $$ BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.qr_operator_write_projection(public.qr_operator_video_reservations,text,text,timestamptz,jsonb) TO %I',current_user);
END $$;
GRANT EXECUTE ON FUNCTION public.qr_operator_finalize(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
