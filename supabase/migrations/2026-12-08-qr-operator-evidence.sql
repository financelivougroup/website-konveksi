-- Apply after 2026-12-08-qr-label-persistence.sql. No enrollment/backfill.
-- HOLD: fixture-only until legacy source grants, reassignment/deletion, and stage /
-- Cutting and manual projection write guards are restored and audited. On the
-- current local replica authenticated has unguarded writes to order, variation,
-- Work Order, staff, pricing, Cutting, Sewing and Finishing. A manifest match and
-- nonblank Cutting metadata are consistency checks, not proof of source provenance.
-- Do not enroll real operators or batches on that replica. This migration never
-- writes a stage event, projection, invoice or status; there is no finalize RPC.
-- Production Finishing remains unavailable until there is a trusted Sewing event
-- writer. The rehearsal seeds a synthetic predecessor as database admin only.
--
-- Enrollment is migration-admin DML only: explicitly insert an actor/station row
-- and an approval for the reviewed issued batch, pinning its issued_at. Revoke by
-- deleting that row; re-enroll by inserting a new row with a fresh default id.
-- Never update/recycle grant or approval ids. Reservation rows are tombstones:
-- do not delete/reuse their UUIDs. Any private abandoned object is handled by the
-- dedicated R2 lifecycle; no delete, publication, or playback is exposed here.
BEGIN;

CREATE TABLE public.qr_operator_station_grants (
  grant_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  station text NOT NULL CHECK (station IN ('sewing','finishing')),
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (actor_id,station)
);

CREATE TABLE public.qr_operator_batch_approvals (
  approval_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  order_id text PRIMARY KEY REFERENCES public.qr_product_batches(order_id) ON DELETE CASCADE,
  batch_issued_at timestamptz NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.qr_operator_video_reservations (
  reservation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Identity snapshots, not restrictive business FKs. Keep tombstones after aggregate deletion.
  actor_id uuid NOT NULL,
  grant_id uuid NOT NULL,
  approval_id uuid NOT NULL,
  product_token uuid NOT NULL,
  order_id text NOT NULL,
  work_order_id text NOT NULL,
  variation_id uuid NOT NULL,
  station text NOT NULL CHECK (station IN ('sewing','finishing')),
  tailor_token uuid NOT NULL,
  tailor_code text NOT NULL,
  tailor_id integer NOT NULL,
  finishing_pic_id integer,
  content_type text NOT NULL CHECK (content_type IN ('video/mp4','video/webm')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 20971520),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at = issued_at + interval '15 minutes'),
  is_current boolean NOT NULL DEFAULT true,
  attested_at timestamptz,
  etag text,
  sha256 text,
  CHECK ((station = 'sewing' AND finishing_pic_id IS NULL)
      OR (station = 'finishing' AND finishing_pic_id IS NOT NULL AND finishing_pic_id <> tailor_id)),
  CHECK ((attested_at IS NULL AND etag IS NULL AND sha256 IS NULL)
      OR (attested_at >= issued_at AND attested_at < expires_at AND attested_at IS NOT NULL
          AND etag IS NOT NULL AND etag COLLATE "C" ~ '^[A-Za-z0-9_-]{1,128}$'
          AND sha256 IS NOT NULL AND sha256 COLLATE "C" ~ '^[0-9a-f]{64}$'))
);
-- A unique current slot also closes an old-snapshot insert race at stricter
-- isolation levels. Expired rows leave the slot but retain their UUID/intent.
CREATE UNIQUE INDEX qr_operator_video_reservations_current_target_idx
  ON public.qr_operator_video_reservations (product_token,station) WHERE is_current;
ALTER TABLE public.qr_operator_video_reservations
  ADD CHECK (is_current OR attested_at IS NULL);

ALTER TABLE public.qr_operator_station_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_operator_batch_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_operator_video_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.qr_operator_station_grants, public.qr_operator_batch_approvals,
  public.qr_operator_video_reservations FROM PUBLIC, anon, authenticated, service_role;

-- Private lock-and-check helper. Lock order: piece -> grant -> approval -> (caller)
-- reservation. A QR piece lock serializes competing reservations/attestations;
-- grant/approval row locks serialize explicit revocations against eligibility.
-- Legacy rows are checked in one snapshot, not made immutable by this helper.
CREATE FUNCTION public.qr_operator_target(
  p_actor_id uuid, p_station text, p_product_token uuid, p_tailor_token uuid, p_finishing_pic_id integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  piece public.qr_product_pieces%ROWTYPE;
  v_grant uuid;
  v_approval uuid;
  v_batch_issued_at timestamptz;
  v_target jsonb;
BEGIN
  IF p_actor_id IS NULL OR p_station IS NULL OR p_station NOT IN ('sewing','finishing')
     OR p_product_token IS NULL OR p_tailor_token IS NULL OR p_product_token = p_tailor_token
     OR (p_station = 'sewing' AND p_finishing_pic_id IS NOT NULL)
     OR (p_station = 'finishing' AND (p_finishing_pic_id IS NULL OR p_finishing_pic_id <= 0))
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
        AND lower(btrim(f.posisi)) = 'finishing' AND lower(btrim(f.status)) = 'aktif')))
    AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events e
      WHERE e.product_token = p_product_token AND e.stage = p_station)
    AND (p_station = 'sewing' OR EXISTS (SELECT FROM public.qr_piece_stage_events e
      WHERE e.product_token = p_product_token AND e.stage = 'sewing' AND e.tailor_code = t.tailor_code))
    -- Legacy quantities do not identify a piece. Conservatively reject any legacy
    -- Sewing or Finishing row on this Work Order, even an incomplete/zero row.
    AND NOT EXISTS (SELECT FROM public.sewing_records s WHERE s.work_order_id = w.id)
    AND NOT EXISTS (SELECT FROM public.finishing_records f WHERE f.work_order_id = w.id)
    AND public.production_order_price_is_complete(o.id) IS TRUE
    AND public.qr_cutting_keys(public.qr_cutting_manifest(o.id)) = public.qr_cutting_keys(b.cutting_manifest)
    AND EXISTS (SELECT FROM public.cutting_records c WHERE c.work_order_id = w.id
      AND c.planned_quantity = v.planned_quantity AND nullif(btrim(c.execution_pic),'') IS NOT NULL
      AND nullif(btrim(c.evidence_path),'') IS NOT NULL);
  RETURN v_target;
END;
$$;

-- Pair preview does not allocate evidence and never reveals station grant, approval,
-- or input QR tokens. Sewing may pair an eligible uncompleted piece with an eligible
-- issued tailor; no per-piece preassignment source exists. Finishing must match
-- the previously saved Sewing tailor and records a separate active Finishing PIC.
CREATE FUNCTION public.qr_operator_pair(
  p_station text, p_product_token uuid, p_tailor_token uuid, p_finishing_pic_id integer DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE target jsonb;
BEGIN
  target := public.qr_operator_target(auth.uid(),p_station,p_product_token,p_tailor_token,p_finishing_pic_id);
  IF target IS NULL THEN RAISE EXCEPTION 'QR_PAIR_DENIED' USING ERRCODE = '42501'; END IF;
  RETURN target - ARRAY['grantId','approvalId'];
END;
$$;

-- Reservation is bound to the signed-in actor and revalidates the full pair.
-- At most one live intent per piece/station. Same intent recovers its reservation
-- without extending expiry, changed intent is refused. A genuinely expired pending
-- intent releases the slot; an attested intent never silently releases it.
CREATE FUNCTION public.qr_operator_reserve_video(
  p_station text, p_product_token uuid, p_tailor_token uuid, p_finishing_pic_id integer,
  p_content_type text, p_size_bytes integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := auth.uid();
  target jsonb;
  r public.qr_operator_video_reservations%ROWTYPE;
  t timestamptz;
BEGIN
  target := public.qr_operator_target(actor,p_station,p_product_token,p_tailor_token,p_finishing_pic_id);
  IF target IS NULL THEN RAISE EXCEPTION 'QR_PAIR_DENIED' USING ERRCODE = '42501'; END IF;
  IF p_content_type IS NULL OR p_content_type NOT IN ('video/mp4','video/webm')
     OR p_size_bytes IS NULL OR p_size_bytes NOT BETWEEN 1 AND 20971520
  THEN RAISE EXCEPTION 'QR_INVALID_VIDEO_INPUT' USING ERRCODE = '22023'; END IF;

  t := clock_timestamp();
  UPDATE public.qr_operator_video_reservations e SET is_current = false
    WHERE e.product_token = p_product_token AND e.station = p_station AND e.is_current
      AND e.attested_at IS NULL AND e.expires_at <= t;
  SELECT * INTO r FROM public.qr_operator_video_reservations e
    WHERE e.product_token = p_product_token AND e.station = p_station AND e.is_current FOR UPDATE;
  IF FOUND THEN
    IF r.actor_id <> actor OR r.tailor_token <> p_tailor_token OR r.finishing_pic_id IS DISTINCT FROM p_finishing_pic_id
       OR r.content_type <> p_content_type OR r.size_bytes <> p_size_bytes
       OR target->>'grantId' <> r.grant_id::text OR target->>'approvalId' <> r.approval_id::text
       OR target->>'orderId' <> r.order_id OR target->>'workOrderId' <> r.work_order_id
       OR target->>'variationId' <> r.variation_id::text OR target->>'tailorCode' <> r.tailor_code
       OR target->>'tailorId' <> r.tailor_id::text
    THEN RAISE EXCEPTION 'QR_RESERVATION_CONFLICT' USING ERRCODE = '23505'; END IF;
  ELSE
    INSERT INTO public.qr_operator_video_reservations (actor_id,grant_id,approval_id,product_token,order_id,
      work_order_id,variation_id,station,tailor_token,tailor_code,tailor_id,finishing_pic_id,content_type,size_bytes,issued_at,expires_at)
    VALUES (actor,(target->>'grantId')::uuid,(target->>'approvalId')::uuid,p_product_token,
      target->>'orderId',target->>'workOrderId',(target->>'variationId')::uuid,p_station,p_tailor_token,
      target->>'tailorCode',(target->>'tailorId')::integer,p_finishing_pic_id,p_content_type,p_size_bytes,t,t + interval '15 minutes')
    RETURNING * INTO r;
  END IF;
  RETURN jsonb_build_object('reservationId',r.reservation_id,'contentType',r.content_type,
    'sizeBytes',r.size_bytes,'expiresAt',r.expires_at,'state',CASE WHEN r.attested_at IS NULL THEN 'pending' ELSE 'attested' END);
END;
$$;

-- Private helpers shared by the Worker-only RPCs. No caller-selected key is stored.
CREATE FUNCTION public.qr_operator_video_receipt(r public.qr_operator_video_reservations)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('actorId',r.actor_id,'reservationId',r.reservation_id,
    'objectKey','qr-evidence-video/v1/' || r.reservation_id::text || CASE r.content_type WHEN 'video/mp4' THEN '.mp4' ELSE '.webm' END,
    'contentType',r.content_type,'sizeBytes',r.size_bytes,
    'state',CASE WHEN r.attested_at IS NULL THEN 'pending' ELSE 'attested' END,'etag',r.etag,'sha256',r.sha256);
$$;

CREATE FUNCTION public.qr_operator_video_check(p_actor_id uuid, p_reservation_id uuid)
RETURNS public.qr_operator_video_reservations LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.qr_operator_video_reservations%ROWTYPE;
  target jsonb;
BEGIN
  SELECT * INTO r FROM public.qr_operator_video_reservations e WHERE e.reservation_id = p_reservation_id AND e.actor_id = p_actor_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  target := public.qr_operator_target(p_actor_id,r.station,r.product_token,r.tailor_token,r.finishing_pic_id);
  IF target IS NULL OR target->>'grantId' <> r.grant_id::text OR target->>'approvalId' <> r.approval_id::text
     OR target->>'orderId' <> r.order_id OR target->>'workOrderId' <> r.work_order_id
     OR target->>'variationId' <> r.variation_id::text OR target->>'tailorCode' <> r.tailor_code
     OR target->>'tailorId' <> r.tailor_id::text
  THEN RETURN NULL; END IF;
  -- Immutable intent was checked under the piece/grant/approval locks. Reread
  -- receipt and expiry after waiting; a concurrent exact retry may have attested.
  SELECT * INTO r FROM public.qr_operator_video_reservations e
    WHERE e.reservation_id = p_reservation_id AND e.actor_id = p_actor_id FOR UPDATE;
  IF NOT FOUND OR (r.attested_at IS NULL AND r.expires_at <= clock_timestamp()) THEN RETURN NULL; END IF;
  RETURN r;
END;
$$;

CREATE FUNCTION public.qr_evidence_video_authorize_upload(p_actor_id uuid, p_reservation_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE r public.qr_operator_video_reservations%ROWTYPE;
BEGIN
  r := public.qr_operator_video_check(p_actor_id,p_reservation_id);
  IF r.reservation_id IS NULL THEN RETURN NULL; END IF;
  RETURN public.qr_operator_video_receipt(r);
END;
$$;

CREATE FUNCTION public.qr_evidence_video_attest(
  p_actor_id uuid, p_reservation_id uuid, p_object_key text, p_content_type text,
  p_size_bytes integer, p_etag text, p_sha256 text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.qr_operator_video_reservations%ROWTYPE;
  receipt jsonb;
  t timestamptz;
BEGIN
  r := public.qr_operator_video_check(p_actor_id,p_reservation_id);
  IF r.reservation_id IS NULL THEN RAISE EXCEPTION 'QR_UPLOAD_DENIED' USING ERRCODE = '42501'; END IF;
  receipt := public.qr_operator_video_receipt(r);
  IF p_object_key IS DISTINCT FROM receipt->>'objectKey' OR p_content_type IS DISTINCT FROM r.content_type
     OR p_size_bytes IS DISTINCT FROM r.size_bytes OR p_etag IS NULL OR p_etag COLLATE "C" !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_sha256 IS NULL OR p_sha256 COLLATE "C" !~ '^[0-9a-f]{64}$'
  THEN RAISE EXCEPTION 'QR_INVALID_ATTESTATION' USING ERRCODE = '22023'; END IF;
  IF r.attested_at IS NOT NULL THEN
    IF r.etag IS DISTINCT FROM p_etag OR r.sha256 IS DISTINCT FROM p_sha256
    THEN RAISE EXCEPTION 'QR_ATTESTATION_CONFLICT' USING ERRCODE = '23505'; END IF;
    RETURN receipt;
  END IF;
  t := clock_timestamp();
  IF t >= r.expires_at THEN RAISE EXCEPTION 'QR_UPLOAD_DENIED' USING ERRCODE = '42501'; END IF;
  UPDATE public.qr_operator_video_reservations e SET attested_at = t,etag = p_etag,sha256 = p_sha256
    WHERE e.reservation_id = p_reservation_id RETURNING * INTO r;
  RETURN public.qr_operator_video_receipt(r);
END;
$$;

REVOKE ALL ON FUNCTION public.qr_operator_target(uuid,text,uuid,uuid,integer),
  public.qr_operator_pair(text,uuid,uuid,integer), public.qr_operator_reserve_video(text,uuid,uuid,integer,text,integer),
  public.qr_operator_video_receipt(public.qr_operator_video_reservations), public.qr_operator_video_check(uuid,uuid),
  public.qr_evidence_video_authorize_upload(uuid,uuid), public.qr_evidence_video_attest(uuid,uuid,text,text,integer,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.qr_operator_pair(text,uuid,uuid,integer),
  public.qr_operator_reserve_video(text,uuid,uuid,integer,text,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qr_evidence_video_authorize_upload(uuid,uuid),
  public.qr_evidence_video_attest(uuid,uuid,text,text,integer,text,text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
