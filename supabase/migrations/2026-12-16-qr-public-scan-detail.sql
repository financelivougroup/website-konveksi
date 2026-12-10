-- Public native-camera scan DETAIL for product labels (additive, read-only).
--
-- qr_public_scan(p_token uuid) already returns the product identity fields the
-- customer page shows. This migration adds ONE new read-only RPC,
-- qr_public_scan_detail(p_token uuid), that returns those same identity fields
-- PLUS, for that exact piece:
--   * the tailor identity of its finalized SEWING event (when one exists), and
--   * video-metadata sections for the sewing and finishing stages.
-- It is NOT applied by the page work that adds it; rollout is a separate,
-- explicit migration apply. Tailor tokens keep resolving via the existing
-- qr_public_tailor_scan RPC (the page falls back to it).
--
-- Justification for each surface:
--   * Tailor identity is the sewing reservation's tailor (the person who sewed
--     this exact piece), never a live "current tailor" guess. The joins copy
--     the exact-pairing rules of qr_customer_publish: stage event joined to its
--     attested video reservation on reservation_id + product/station/actor/
--     tailor/finishing-pic, the tailor identity token+code match, the
--     reservation is still is_current, and attested_at <= recorded_at. A piece
--     with no such sewing event returns null tailor fields -- the page then
--     honestly shows "Penjahit belum tercatat." No identity is fabricated.
--   * tailorName is register_penjahit.pic_penjahit (the register name, shown
--     through the page's tailorLabelDisplayName honorific helper). avatarKey
--     comes ONLY from the consented qr_customer_tailor_displays row for that
--     tailor token (same consent join as qr_customer_get); no display row
--     means null avatar, never the internal label avatar.
--   * Video sections are metadata ONLY (state/expiresAt/recordedAt) -- no
--     object URL, no bytes. state='available' iff a finalized event for that
--     stage exists with its current attested reservation passing the same
--     exact-pairing joins. expiresAt is copied ONLY from an existing
--     qr_customer_publications row (its sewing/finishing expiry); when no
--     publication exists expiresAt is null. We deliberately do NOT invent an
--     attested_at + 91 days expiry here: publication expiry is an explicit
--     owner action (qr_customer_publish), and until a publication exists the
--     page must not promise a playback window. Playback itself still requires
--     the Worker qr-customer service + publication, which are separate gates.
--   * Gating/errors mirror qr_public_scan exactly: qr_public_scan_ready()
--     switch off -> QR_PUBLIC_SCAN_DISABLED, null token ->
--     QR_SCAN_INVALID_INPUT, unknown product token -> QR_PRODUCT_NOT_FOUND.
--     Unknown vs tailor token is indistinguishable here (product-only RPC).
--
-- Rollback: DROP FUNCTION IF EXISTS public.qr_public_scan_detail(uuid);
--
-- NOTE (not applied by this change): apply only with the same review as
-- 2026-12-16-qr-public-native-scan.sql. Customer video playback additionally
-- needs qr_customer_publications rows + the Worker (QR_CUSTOMER_ENABLED, R2
-- binding); this RPC only reports metadata.

BEGIN;

CREATE OR REPLACE FUNCTION public.qr_public_scan_detail(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_identity jsonb;
  v_tailor_id integer;
  v_tailor_code text;
  v_tailor_token uuid;
  v_tailor_name text;
  v_avatar_key text;
  v_join_date date;
  v_sewing_recorded timestamptz;
  v_sewing_attested timestamptz;
  v_finishing_recorded timestamptz;
  v_finishing_attested timestamptz;
  v_pub_sewing_expires timestamptz;
  v_pub_finishing_expires timestamptz;
BEGIN
  IF NOT public.qr_public_scan_ready() THEN
    RAISE EXCEPTION 'QR_PUBLIC_SCAN_DISABLED' USING ERRCODE = '42501';
  END IF;
  IF p_token IS NULL THEN
    RAISE EXCEPTION 'QR_SCAN_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  -- Same identity payload as qr_public_scan (which wraps
  -- qr_product_scan_resolve and raises QR_PRODUCT_NOT_FOUND for unknown
  -- tokens). Reusing it keeps the detail shape a strict superset.
  v_identity := public.qr_public_scan(p_token);

  -- Exact-pairing verified stage events for this piece, copied from
  -- qr_customer_publish: event <-> attested reservation on every identity
  -- field, tailor token+code match, reservation still current, attested no
  -- later than recorded. One row per stage (PK is product_token+stage).
  SELECT e.sewing_tailor_id, e.sewing_tailor_code, r.tailor_token,
         e.recorded_at, r.attested_at
    INTO v_tailor_id, v_tailor_code, v_tailor_token, v_sewing_recorded, v_sewing_attested
    FROM public.qr_piece_stage_events e
    JOIN public.qr_operator_video_reservations r
      ON r.reservation_id = e.reservation_id
     AND r.product_token = e.product_token AND r.station = e.stage
     AND r.actor_id = e.recorder_id
     AND r.tailor_id = e.sewing_tailor_id AND r.tailor_code = e.sewing_tailor_code
     AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
    JOIN public.qr_tailor_identities ti
      ON ti.tailor_code = r.tailor_code AND ti.token = r.tailor_token
   WHERE e.product_token = p_token AND e.stage = 'sewing'
     AND r.is_current AND r.attested_at IS NOT NULL AND r.attested_at <= e.recorded_at;

  IF FOUND THEN
    SELECT k.pic_penjahit, k.tanggal_mulai_bekerja
      INTO v_tailor_name, v_join_date
      FROM public.register_penjahit k
     WHERE k.id = v_tailor_id;
    -- Consented customer display only (same consent join as qr_customer_get);
    -- absence leaves avatarKey null rather than exposing an internal avatar.
    SELECT d.avatar_key INTO v_avatar_key
      FROM public.qr_customer_tailor_displays d
     WHERE d.tailor_token = v_tailor_token
       AND EXISTS (SELECT FROM public.profiles p
                    WHERE p.id = d.consented_by AND p.orang_id = v_tailor_id);
  END IF;

  SELECT e.recorded_at, r.attested_at
    INTO v_finishing_recorded, v_finishing_attested
    FROM public.qr_piece_stage_events e
    JOIN public.qr_operator_video_reservations r
      ON r.reservation_id = e.reservation_id
     AND r.product_token = e.product_token AND r.station = e.stage
     AND r.actor_id = e.recorder_id
     AND r.tailor_id = e.sewing_tailor_id AND r.tailor_code = e.sewing_tailor_code
     AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
    JOIN public.qr_tailor_identities ti
      ON ti.tailor_code = r.tailor_code AND ti.token = r.tailor_token
   WHERE e.product_token = p_token AND e.stage = 'finishing'
     AND r.is_current AND r.attested_at IS NOT NULL AND r.attested_at <= e.recorded_at;

  -- Expiry is copied only from a real publication row; never derived here.
  SELECT pub.sewing_expires_at, pub.finishing_expires_at
    INTO v_pub_sewing_expires, v_pub_finishing_expires
    FROM public.qr_customer_publications pub
   WHERE pub.product_token = p_token AND pub.revoked_at IS NULL;

  RETURN v_identity || jsonb_build_object(
    'tailorId', v_tailor_id,
    'tailorCode', v_tailor_code,
    'tailorName', v_tailor_name,
    'avatarKey', v_avatar_key,
    'joinDate', v_join_date,
    'videos', jsonb_build_object(
      'sewing', jsonb_build_object(
        'state', CASE WHEN v_sewing_recorded IS NOT NULL THEN 'available' ELSE 'unavailable' END,
        'expiresAt', v_pub_sewing_expires,
        'recordedAt', v_sewing_recorded),
      'finishing', jsonb_build_object(
        'state', CASE WHEN v_finishing_recorded IS NOT NULL THEN 'available' ELSE 'unavailable' END,
        'expiresAt', v_pub_finishing_expires,
        'recordedAt', v_finishing_recorded)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.qr_public_scan_detail(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qr_public_scan_detail(uuid) TO anon, authenticated;

COMMIT;
