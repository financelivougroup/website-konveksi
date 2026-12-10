-- Public native-camera scan for printed TAILOR labels.
--
-- Goal: a printed tailor label carrying the `/scan/{token}` QR URL lands on
-- the public page and is FOUND (today it shows not-found because
-- qr_public_scan only resolves product pieces). This migration adds ONE new
-- read-only identity RPC, qr_public_tailor_scan(p_token uuid), granted to
-- anon, gated by the SAME existing switch qr_public_scan_ready() (no second
-- switch). Unknown / ineligible / unissued tokens all raise
-- QR_TAILOR_NOT_FOUND so the page never leaks whether a token exists.
--
-- The returned object is deliberately minimal: kind, tailorId, tailorCode,
-- name, avatarKey, joinDate. NO token echo, NO issued_at / issued_by.
--
-- Rollback: DROP FUNCTION IF EXISTS public.qr_public_tailor_scan(uuid);
--           plus (to fully disable the public page) set
--           qr_public_scan_ready=false::jsonb in app_settings.

BEGIN;

CREATE OR REPLACE FUNCTION public.qr_public_tailor_scan(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_identity record;
  v_worker record;
BEGIN
  IF NOT public.qr_public_scan_ready() THEN
    RAISE EXCEPTION 'QR_PUBLIC_SCAN_DISABLED' USING ERRCODE = '42501';
  END IF;
  IF p_token IS NULL THEN
    RAISE EXCEPTION 'QR_SCAN_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_identity
    FROM public.qr_tailor_identities
   WHERE token = p_token;
  IF NOT FOUND OR v_identity.token IS NULL THEN
    RAISE EXCEPTION 'QR_TAILOR_NOT_FOUND';
  END IF;
  SELECT * INTO v_worker
    FROM public.register_penjahit
   WHERE id = v_identity.tailor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_TAILOR_NOT_FOUND';
  END IF;
  IF lower(coalesce(v_worker.posisi, '')) <> 'penjahit'
     OR lower(coalesce(v_worker.status, 'Aktif')) <> 'aktif' THEN
    RAISE EXCEPTION 'QR_TAILOR_NOT_FOUND';
  END IF;
  RETURN jsonb_build_object(
    'kind', 'tailor',
    'tailorId', v_identity.tailor_id,
    'tailorCode', v_identity.tailor_code,
    'name', v_worker.pic_penjahit,
    'avatarKey', v_identity.avatar_key,
    'joinDate', v_worker.tanggal_mulai_bekerja
  );
END;
$$;

REVOKE ALL ON FUNCTION public.qr_public_tailor_scan(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qr_public_tailor_scan(uuid) TO anon, authenticated;

COMMIT;
