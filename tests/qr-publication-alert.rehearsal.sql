-- Part of the disposable history-publication rehearsal, after two pending
-- Finishing events (newer piece: failed auto-publish; older piece: eligible).
-- Run the five commands in qr-operator-finalization.rehearsal.sql.
SAVEPOINT publication_alert;
DO $$ BEGIN
  IF current_database() <> 'qr_operator_fixture' THEN RAISE EXCEPTION 'Disposable fixture only'; END IF;
END $$;

SET LOCAL ROLE supabase_admin;
\ir ../supabase/migrations/20261228233000_qr_publication_alert.sql
\ir ../supabase/migrations/20261228233000_qr_publication_alert.sql
RESET ROLE;

DO $$
DECLARE
  pending text; eligible text; rows jsonb; finished_at timestamptz;
BEGIN
  SELECT f.id, e.recorded_at INTO STRICT pending, finished_at FROM public.qr_piece_stage_events e
    JOIN public.finishing_records f ON f.id='QR-'||e.reservation_id
    JOIN public.qr_product_pieces p ON p.token=e.product_token WHERE e.stage='finishing' AND p.serial_no=2;
  SELECT f.id INTO STRICT eligible FROM public.qr_piece_stage_events e
    JOIN public.finishing_records f ON f.id='QR-'||e.reservation_id
    JOIN public.qr_product_pieces p ON p.token=e.product_token WHERE e.stage='finishing' AND p.serial_no=1;
  PERFORM pg_temp.actor('f0800000-0000-4000-8000-000000000001');
  SET LOCAL ROLE authenticated;
  rows := public.qr_customer_unpublished();
  RESET ROLE;
  IF jsonb_array_length(rows) IS DISTINCT FROM 2
     OR rows->0 IS DISTINCT FROM jsonb_build_object('recordId',pending,'serial',2,
       'product','Synthetic order','orderCode','PO/FIXTURE/2612/P02/B01/G0002','color','Mint','size','S',
       'finishedAt',finished_at)
     OR rows#>>'{1,recordId}' IS DISTINCT FROM eligible
     OR EXISTS (SELECT FROM public.qr_product_pieces WHERE strpos(rows::text,token::text)>0)
  THEN RAISE EXCEPTION 'Wrong queue, order, fields or token disclosed'; END IF;
  RAISE NOTICE 'QR_ALERT_PASS migration twice; failed auto-publication listed first; exact fields, no product tokens';
END $$;
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['public.qr_customer_unpublished()', 'public.qr_customer_publish_unpublished()'] LOOP
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=name::regprocedure AND p.prosecdef
        AND p.proconfig=ARRAY['search_path=pg_catalog']
        AND (p.proname <> 'qr_customer_unpublished' OR p.provolatile='s'))
    THEN RAISE EXCEPTION 'Wrong security or volatility for %',name; END IF;
    PERFORM pg_temp.actor('f0800000-0000-4000-8000-000000000003');
    SET LOCAL ROLE authenticated;
    PERFORM pg_temp.expect_denial('SELECT '||name,'42501','QR_PUBLICATION_FORBIDDEN');
    RESET ROLE;
    PERFORM pg_temp.actor('f0800000-0000-4000-8000-000000000001');
    SET LOCAL ROLE anon;
    PERFORM pg_temp.expect_denial('SELECT '||name,'42501');
    RESET ROLE;
    SET LOCAL ROLE service_role;
    PERFORM pg_temp.expect_denial('SELECT '||name,'42501');
    RESET ROLE;
  END LOOP;
  RAISE NOTICE 'QR_ALERT_PASS staff, anon and service_role denied on both RPCs; security definer and search path';
END $$;

-- Keep the actor an Owner: denial here must come from the module guard.
SAVEPOINT no_monitoring;
CREATE OR REPLACE FUNCTION public.dashboard_access_require(text,boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'DASHBOARD_ACCESS_DENIED' USING ERRCODE='42501'; END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.expect_denial('SELECT public.qr_customer_unpublished()','42501','DASHBOARD_ACCESS_DENIED');
  PERFORM pg_temp.expect_denial('SELECT public.qr_customer_publish_unpublished()','42501','DASHBOARD_ACCESS_DENIED');
  RAISE NOTICE 'QR_ALERT_PASS production monitoring write access required on both calls';
END $$;
ROLLBACK TO no_monitoring;

-- An expired event must not enter either the list or the retry loop. Insert
-- via the allowed writer, with activation held so no publication is created.
CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog AS 'SELECT false';
DO $$
DECLARE
  stale public.qr_operator_video_reservations%ROWTYPE;
  result jsonb; rows jsonb;
BEGIN
  SELECT r.* INTO STRICT stale FROM public.qr_operator_video_reservations r
    JOIN public.qr_product_pieces p ON r.product_token=p.token WHERE r.station='finishing' AND p.serial_no=1;
  INSERT INTO public.qr_product_pieces(order_id,serial_no,work_order_id,variation_id)
    VALUES (stale.order_id,3,stale.work_order_id,stale.variation_id) RETURNING token INTO stale.product_token;
  stale.reservation_id := gen_random_uuid();
  stale.issued_at := statement_timestamp() - interval '2185 hours';
  stale.attested_at := stale.issued_at;
  stale.expires_at := stale.issued_at + interval '15 minutes';
  INSERT INTO public.qr_operator_video_reservations SELECT stale.*;
  SET LOCAL ROLE qr_operator_projection_writer;
  INSERT INTO public.qr_piece_stage_events(product_token,stage,recorder_id,finishing_pic_id,recorded_at,
      reservation_id,sewing_tailor_id,sewing_tailor_code,finalize_receipt)
    VALUES (stale.product_token,'finishing',stale.actor_id,stale.finishing_pic_id,stale.attested_at,
      stale.reservation_id,stale.tailor_id,stale.tailor_code,jsonb_build_object('projectionId','QR-'||stale.reservation_id));
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  rows := public.qr_customer_unpublished();
  result := public.qr_customer_publish_unpublished();
  RESET ROLE;
  IF jsonb_array_length(rows) IS DISTINCT FROM 2 OR rows::text LIKE '%'||stale.reservation_id||'%'
     OR result IS DISTINCT FROM jsonb_build_object('published',0,'failed',jsonb_build_array(
       jsonb_build_object('recordId',rows#>>'{0,recordId}','reason','QR_PUBLICATION_HELD'),
       jsonb_build_object('recordId',rows#>>'{1,recordId}','reason','QR_PUBLICATION_HELD')))
     OR EXISTS (SELECT FROM public.qr_customer_publications)
  THEN RAISE EXCEPTION 'Activation hold or retention window not respected'; END IF;
  RAISE NOTICE 'QR_ALERT_PASS list available while held, two HELD failures, expired event excluded from both calls';
END $$;
CREATE OR REPLACE FUNCTION public.qr_operator_activation_ready() RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog AS 'SELECT true';

-- Exercise redaction on an otherwise eligible publication, without changing
-- the real publication helper. The trigger is local to this savepoint.
SAVEPOINT unexpected_error;
CREATE FUNCTION pg_temp.reject_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'private fixture detail: %', NEW.product_token; END $$;
CREATE TRIGGER reject_fixture BEFORE INSERT ON public.qr_customer_publications
  FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_publication();
SET LOCAL ROLE authenticated;
DO $$
DECLARE result jsonb := public.qr_customer_publish_unpublished();
BEGIN
  IF result#>'{failed,1}' IS DISTINCT FROM jsonb_build_object('recordId',
      public.qr_customer_unpublished()#>>'{1,recordId}', 'reason','ERROR')
  THEN RAISE EXCEPTION 'Unexpected error not redacted'; END IF;
  RAISE NOTICE 'QR_ALERT_PASS unknown exception reduced to ERROR';
END $$;
ROLLBACK TO unexpected_error;

DO $$
DECLARE
  rows jsonb; result jsonb; first_token uuid; pending jsonb;
  owner_id constant uuid := 'f0800000-0000-4000-8000-000000000001';
BEGIN
  SELECT token INTO STRICT first_token FROM public.qr_product_pieces WHERE serial_no=1;
  SET LOCAL ROLE authenticated;
  rows := public.qr_customer_unpublished();
  pending := jsonb_build_array(jsonb_build_object('recordId',rows#>>'{0,recordId}',
                                                 'reason','QR_PUBLICATION_PROOF_REQUIRED'));
  result := public.qr_customer_publish_unpublished();
  IF result IS DISTINCT FROM jsonb_build_object('published',1,'failed',pending)
     OR public.qr_customer_unpublished() IS DISTINCT FROM jsonb_build_array(rows->0)
     OR public.qr_customer_publish_unpublished() IS DISTINCT FROM jsonb_build_object('published',0,'failed',pending)
  THEN RAISE EXCEPTION 'Failed to isolate first failure or replay'; END IF;
  PERFORM public.qr_customer_revoke(first_token);
  IF public.qr_customer_unpublished() IS DISTINCT FROM jsonb_build_array(rows->0)
  THEN RAISE EXCEPTION 'Revocation reappeared'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT FROM public.qr_customer_publications WHERE product_token=first_token
      AND published_by=owner_id AND revoked_at IS NOT NULL) THEN RAISE EXCEPTION 'Wrong publisher'; END IF;
  UPDATE public.qr_operator_video_reservations s SET approval_id = f.approval_id
    FROM public.qr_operator_video_reservations f JOIN public.qr_piece_stage_events e USING (reservation_id)
   WHERE e.stage='finishing' AND e.finalize_receipt->>'projectionId' = rows#>>'{0,recordId}'
     AND s.product_token=f.product_token AND s.station='sewing';
  SET LOCAL ROLE authenticated;
  -- A STABLE getter must run in its own statement after each write.
  result := public.qr_customer_publish_unpublished();
  IF result IS DISTINCT FROM '{"published":1,"failed":[]}'::jsonb THEN RAISE EXCEPTION 'Recovery failed: %',result; END IF;
  IF public.qr_customer_unpublished() IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Recovery not visible'; END IF;
  result := public.qr_customer_publish_unpublished();
  IF result IS DISTINCT FROM '{"published":0,"failed":[]}'::jsonb THEN RAISE EXCEPTION 'Unsafe replay'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.qr_customer_publications WHERE published_by=owner_id) <> 2
    OR NOT EXISTS (SELECT FROM public.qr_customer_publications WHERE product_token=first_token AND revoked_at IS NOT NULL)
  THEN RAISE EXCEPTION 'Publisher or revocation lost across retries'; END IF;
  RAISE NOTICE 'QR_ALERT_PASS first failed proof isolated, next published by Owner, published and revoked excluded, recovery and replay safe';
END $$;
ROLLBACK TO publication_alert;
