-- Public native-camera scan page backend.
--
-- Goal: a printed label carrying a QR URL can be scanned by the phone's
-- ordinary camera app (iPhone Camera / Android) and land on a public page
-- that tells the operator what the piece is, without any dashboard login.
--
-- The page resolves the product token through the existing, ACL-proven
-- qr_product_scan_resolve(p_input) RPC (anon already has EXECUTE). This
-- migration only:
--   1. adds a lightweight settings switch for the public scan page,
--   2. wraps the resolve in a dedicated qr_public_scan(p_token uuid)
--      RPC that (a) refuses when the switch is off, (b) returns the same
--      JSON shape as qr_product_scan_resolve, and (c) raises
--      QR_PRODUCT_NOT_FOUND for unknown tokens so the page can show an
--      honest not-found state.
-- Tokens are unguessable UUIDs (122 bits). The resolve is read-only and
-- exposes only the public label fields (product name, vendor/client codes,
-- colour/size, brand, serial) -- no order internals, no video, no proofs.
--
-- Rollback: UPDATE app_settings SET value='false'::jsonb
--           WHERE key='qr_public_scan_ready'; (page hides the content)

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.qr_public_scan_ready() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_settings
    WHERE key = 'qr_public_scan_ready' AND value = 'true'::jsonb
  )
$$;

GRANT EXECUTE ON FUNCTION public.qr_public_scan_ready() TO anon, authenticated;

INSERT INTO public.app_settings(key, value) VALUES ('qr_public_scan_ready', 'true'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = 'true'::jsonb, updated_at = now();

CREATE OR REPLACE FUNCTION public.qr_public_scan(p_token uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.qr_public_scan_ready() THEN
    RAISE EXCEPTION 'QR_PUBLIC_SCAN_DISABLED' USING ERRCODE = '42501';
  END IF;
  IF p_token IS NULL THEN
    RAISE EXCEPTION 'QR_SCAN_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  RETURN public.qr_product_scan_resolve(jsonb_build_object('token', p_token::text));
END;
$$;

GRANT EXECUTE ON FUNCTION public.qr_public_scan(uuid) TO anon, authenticated;

COMMIT;
