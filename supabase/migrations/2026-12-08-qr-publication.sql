-- Apply after 2026-12-08-qr-operator-finalization.sql. No backfill or auto-publication.
-- RELEASE HOLD inherited from qr_operator_activation_ready(): no real publication
-- while operator provenance/activation is held. Do not expose public PostgREST for
-- this feature: the inspected legacy API grants anon access to private tables.
-- Customer route must proxy only qr_customer_get via a server-held credential,
-- accept exact typed QR tokens only (no serial lookup/list), redact tokens from
-- logs/referrers, rate limit, and use no-store. Never return the service credential.
-- Playback stays unavailable: SQL proof does not establish object availability,
-- footage privacy/consent, or permission to read any object from R2.
BEGIN;

CREATE TABLE public.qr_customer_publications (
  product_token uuid PRIMARY KEY REFERENCES public.qr_product_pieces(token) ON DELETE CASCADE,
  -- Explicitly published snapshot, never re-read live order free-text fields.
  product text NOT NULL,
  color text,
  size text,
  sewing_reservation_id uuid NOT NULL REFERENCES public.qr_piece_stage_events(reservation_id),
  finishing_reservation_id uuid NOT NULL REFERENCES public.qr_piece_stage_events(reservation_id),
  sewing_expires_at timestamptz NOT NULL,
  finishing_expires_at timestamptz NOT NULL,
  published_at timestamptz NOT NULL,
  published_by uuid NOT NULL,
  revoked_at timestamptz,
  revoked_by uuid,
  CHECK (sewing_reservation_id <> finishing_reservation_id),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);

-- Independent opt-in. Never copy the Register name, operator avatar setting, or
-- any other identity metadata. Absence means no public display.
CREATE TABLE public.qr_customer_tailor_displays (
  tailor_token uuid PRIMARY KEY REFERENCES public.qr_tailor_identities(token) ON DELETE CASCADE,
  alias text CHECK (alias IS NULL OR (length(alias) BETWEEN 1 AND 40
    AND alias ~ '^[[:alnum:]][[:alnum:] ._''-]*$')),
  avatar_key text CHECK (avatar_key IN ('jingga','hijau','biru','ungu')),
  consented_at timestamptz NOT NULL,
  consented_by uuid NOT NULL,
  CHECK (alias IS NOT NULL OR avatar_key IS NOT NULL)
);
ALTER TABLE public.qr_customer_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_customer_tailor_displays ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.qr_customer_publications, public.qr_customer_tailor_displays
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.qr_customer_require_publisher() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  -- Publishing employee-associated proof is separate from printing labels and
  -- finishing work. Only the existing Owner role is allowed (not all staff).
  IF actor IS NULL OR NOT EXISTS (SELECT FROM public.profiles p WHERE p.id = actor AND p.role = 'owner') THEN
    RAISE EXCEPTION 'QR_PUBLICATION_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN actor;
END;
$$;

-- Owner RPC; true after one explicit item publication or exact active replay.
-- Piece lock matches finalize order and serializes publication with revocation.
CREATE FUNCTION public.qr_customer_publish(p_product_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := public.qr_customer_require_publisher();
  piece public.qr_product_pieces%ROWTYPE;
  batch public.qr_product_batches%ROWTYPE;
  approval uuid;
  old_revocation timestamptz;
BEGIN
  IF public.qr_operator_activation_ready() IS NOT TRUE THEN
    RAISE EXCEPTION 'QR_PUBLICATION_HELD' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO piece FROM public.qr_product_pieces WHERE token = p_product_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_PUBLICATION_PROOF_REQUIRED'; END IF;
  SELECT revoked_at INTO old_revocation FROM public.qr_customer_publications WHERE product_token = piece.token;
  IF FOUND THEN
    IF old_revocation IS NOT NULL THEN RAISE EXCEPTION 'QR_PUBLICATION_REVOKED'; END IF;
    RETURN true;
  END IF;

  SELECT * INTO batch FROM public.qr_product_batches WHERE order_id = piece.order_id;
  SELECT a.approval_id INTO approval FROM public.qr_operator_batch_approvals a
    JOIN public.qr_operator_enrolled_orders q USING (order_id)
    WHERE a.order_id = piece.order_id AND a.batch_issued_at = batch.issued_at FOR SHARE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_PUBLICATION_PROOF_REQUIRED'; END IF;

  -- Consume only append-only finalized events with the exact private attestation
  -- and enrollment generation, not receipts supplied by the caller or WO totals.
  -- 2184 hours = 91 elapsed days (not a timezone/calendar-dependent interval).
  WITH verified AS (
    SELECT e.stage, e.recorded_at, r.reservation_id, r.tailor_code, r.tailor_token, r.attested_at
    FROM public.qr_piece_stage_events e
    JOIN public.qr_operator_video_reservations r ON r.reservation_id = e.reservation_id
      AND r.product_token = e.product_token AND r.station = e.stage AND r.actor_id = e.recorder_id
      AND r.tailor_id = e.sewing_tailor_id AND r.tailor_code = e.sewing_tailor_code
      AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
    JOIN public.qr_tailor_identities ti ON ti.tailor_code = r.tailor_code AND ti.token = r.tailor_token
    WHERE e.product_token = piece.token AND r.order_id = piece.order_id
      AND r.work_order_id = piece.work_order_id AND r.variation_id = piece.variation_id
      AND r.approval_id = approval AND r.is_current AND r.attested_at <= e.recorded_at
  )
  INSERT INTO public.qr_customer_publications (product_token,product,color,size,
    sewing_reservation_id,finishing_reservation_id,sewing_expires_at,finishing_expires_at,published_at,published_by)
  SELECT piece.token,batch.product,attrs.value->>'color',attrs.value->>'size',
    s.reservation_id,f.reservation_id,s.attested_at + interval '2184 hours',f.attested_at + interval '2184 hours',
    clock_timestamp(),actor
  FROM verified s JOIN verified f ON f.tailor_code = s.tailor_code AND f.tailor_token = s.tailor_token
    AND f.recorded_at >= s.recorded_at
  CROSS JOIN LATERAL jsonb_array_elements(batch.cutting_manifest) attrs(value)
  WHERE s.stage = 'sewing' AND f.stage = 'finishing'
    AND attrs.value->>'variationId' = piece.variation_id::text
    AND attrs.value->>'workOrderId' = piece.work_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_PUBLICATION_PROOF_REQUIRED'; END IF;
  RETURN true;
END;
$$;

-- Owner RPC; false if never published, true if now or previously revoked. No
-- object access, deletion, stage mutation, or re-publish after revocation.
CREATE FUNCTION public.qr_customer_revoke(p_product_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid := public.qr_customer_require_publisher();
BEGIN
  PERFORM FROM public.qr_product_pieces WHERE token = p_product_token FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.qr_customer_publications SET revoked_at = clock_timestamp(), revoked_by = actor
    WHERE product_token = p_product_token AND revoked_at IS NULL;
  RETURN FOUND OR EXISTS (SELECT FROM public.qr_customer_publications WHERE product_token = p_product_token);
END;
$$;

-- Authenticated self opt-in only, matched via profiles.orang_id. Both NULL
-- withdraw consent, even for an inactive but still-linked identity. Returns void.
CREATE FUNCTION public.qr_customer_tailor_display_set(p_tailor_token uuid, p_alias text, p_avatar_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := auth.uid();
  worker_id integer;
  display_alias text := btrim(p_alias);
BEGIN
  SELECT t.tailor_id INTO worker_id FROM public.qr_tailor_identities t
    JOIN public.profiles p ON p.orang_id = t.tailor_id AND p.id = actor
    WHERE t.token = p_tailor_token AND t.issued_at IS NOT NULL FOR UPDATE OF t;
  IF NOT FOUND THEN RAISE EXCEPTION 'QR_TAILOR_DISPLAY_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF p_alias IS NULL AND p_avatar_key IS NULL THEN
    DELETE FROM public.qr_customer_tailor_displays WHERE tailor_token = p_tailor_token;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT FROM public.register_penjahit k WHERE k.id = worker_id
                 AND lower(btrim(k.status)) = 'aktif' AND lower(btrim(k.posisi)) = 'penjahit') THEN
    RAISE EXCEPTION 'QR_TAILOR_DISPLAY_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF (display_alias IS NOT NULL AND (length(display_alias) NOT BETWEEN 1 AND 40
        OR display_alias !~ '^[[:alnum:]][[:alnum:] ._''-]*$'))
     OR (p_avatar_key IS NOT NULL AND p_avatar_key NOT IN ('jingga','hijau','biru','ungu')) THEN
    RAISE EXCEPTION 'QR_INVALID_TAILOR_DISPLAY' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.qr_customer_tailor_displays (tailor_token,alias,avatar_key,consented_at,consented_by)
  VALUES (p_tailor_token,display_alias,p_avatar_key,clock_timestamp(),actor)
  ON CONFLICT (tailor_token) DO UPDATE SET alias = excluded.alias, avatar_key = excluded.avatar_key,
    consented_at = excluded.consented_at, consented_by = excluded.consented_by;
END;
$$;

-- Read-only server/Worker RPC. SQL NULL means unavailable: unknown, wrong type,
-- wrong pair, unpublished, or revoked; don't distinguish these at HTTP boundary.
-- Tailor alone: {kind:'tailor',requiresProductQr:true,tailor:null|{alias,avatarKey}}.
-- Product (optionally with its exact tailor): {kind:'product',product,color,size,
--   tailor:null|{alias,avatarKey},proofs:[{stage,state,expiresAt,playback}, ...]}.
-- Always sewing then finishing; state is published|expired, which is not an
-- assertion that bytes exist or may be shown. playback is always 'unavailable'.
CREATE FUNCTION public.qr_customer_get(p_product_token uuid DEFAULT NULL, p_tailor_token uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH eligible_tailor AS NOT MATERIALIZED (
    SELECT t.token, t.tailor_id, CASE WHEN d.tailor_token IS NOT NULL
      THEN jsonb_build_object('alias',d.alias,'avatarKey',d.avatar_key) END AS display
    FROM public.qr_tailor_identities t
    JOIN public.register_penjahit k ON k.id = t.tailor_id
    LEFT JOIN public.qr_customer_tailor_displays d ON d.tailor_token = t.token
      AND EXISTS (SELECT FROM public.profiles p WHERE p.id = d.consented_by AND p.orang_id = t.tailor_id)
    WHERE t.issued_at IS NOT NULL AND lower(btrim(k.status)) = 'aktif' AND lower(btrim(k.posisi)) = 'penjahit'
  )
  SELECT CASE WHEN public.qr_operator_activation_ready() IS NOT TRUE THEN NULL
  WHEN p_product_token IS NULL THEN (
    SELECT jsonb_build_object('kind','tailor','requiresProductQr',true,'tailor',t.display)
    FROM eligible_tailor t WHERE t.token = p_tailor_token
  ) ELSE (
    SELECT jsonb_build_object('kind','product','product',pub.product,'color',pub.color,'size',pub.size,
      'tailor',t.display,'proofs',jsonb_build_array(
        jsonb_build_object('stage','sewing','state',CASE WHEN statement_timestamp() < pub.sewing_expires_at
          THEN 'published' ELSE 'expired' END,'expiresAt',pub.sewing_expires_at,'playback','unavailable'),
        jsonb_build_object('stage','finishing','state',CASE WHEN statement_timestamp() < pub.finishing_expires_at
          THEN 'published' ELSE 'expired' END,'expiresAt',pub.finishing_expires_at,'playback','unavailable')
      ))
    FROM public.qr_customer_publications pub
    JOIN public.qr_operator_video_reservations s ON s.reservation_id = pub.sewing_reservation_id
    LEFT JOIN eligible_tailor t ON t.token = s.tailor_token AND t.tailor_id = s.tailor_id
    WHERE pub.product_token = p_product_token AND pub.revoked_at IS NULL
      AND (p_tailor_token IS NULL OR t.token = p_tailor_token)
  ) END;
$$;

REVOKE ALL ON FUNCTION public.qr_customer_require_publisher(), public.qr_customer_publish(uuid),
  public.qr_customer_revoke(uuid), public.qr_customer_tailor_display_set(uuid,text,text), public.qr_customer_get(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.qr_customer_publish(uuid), public.qr_customer_revoke(uuid),
  public.qr_customer_tailor_display_set(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qr_customer_get(uuid,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
