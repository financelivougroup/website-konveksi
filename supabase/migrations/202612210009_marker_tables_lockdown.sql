-- Tabel marker hanya boleh diakses lewat RPC SECURITY DEFINER (yang memeriksa
-- role/akses modul). Sebelumnya authenticated punya hak tulis langsung dengan
-- policy USING(true) sehingga bisa melewati validasi RPC via PostgREST.

BEGIN;
SET LOCAL lock_timeout='4s';

DROP POLICY IF EXISTS production_markers_select ON public.production_markers;
DROP POLICY IF EXISTS production_markers_insert ON public.production_markers;
DROP POLICY IF EXISTS production_markers_update ON public.production_markers;
DROP POLICY IF EXISTS production_markers_delete ON public.production_markers;
DROP POLICY IF EXISTS production_marker_members_select ON public.production_marker_members;
DROP POLICY IF EXISTS production_marker_members_insert ON public.production_marker_members;
DROP POLICY IF EXISTS production_marker_members_update ON public.production_marker_members;
DROP POLICY IF EXISTS production_marker_members_delete ON public.production_marker_members;
DROP POLICY IF EXISTS production_marker_remnants_select ON public.production_marker_remnants;
DROP POLICY IF EXISTS production_marker_remnants_insert ON public.production_marker_remnants;
DROP POLICY IF EXISTS production_marker_remnants_update ON public.production_marker_remnants;
DROP POLICY IF EXISTS production_marker_remnants_delete ON public.production_marker_remnants;
DROP POLICY IF EXISTS production_marker_gelar_rows_select ON public.production_marker_gelar_rows;
DROP POLICY IF EXISTS production_marker_gelar_rows_insert ON public.production_marker_gelar_rows;
DROP POLICY IF EXISTS production_marker_gelar_rows_update ON public.production_marker_gelar_rows;

REVOKE ALL ON public.production_markers, public.production_marker_members,
  public.production_marker_remnants, public.production_marker_gelar_rows
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.production_marker_remnants_id_seq FROM PUBLIC, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
