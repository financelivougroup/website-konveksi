-- Lock one WO before aggregating. Do not rewrite historical discrepancies.
-- Reductions are rechecked at commit so a whole-order deletion may remove
-- its children in the established order. Normal entries are checked immediately.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION public.production_quantity_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard$
DECLARE
  w text; stage int:=TG_ARGV[0]::int; key_name text:=TG_ARGV[1];
  was bigint:=0; now_qty bigint:=0; delta bigint; qty bigint[];
  parent_order text; no_button boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    w:=OLD.work_order_id;
    was:=coalesce((to_jsonb(OLD)->>key_name)::bigint,0);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF TG_OP='UPDATE' AND w IS DISTINCT FROM NEW.work_order_id THEN
      RAISE EXCEPTION 'PRODUCTION_WO_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    w:=NEW.work_order_id;
    now_qty:=(to_jsonb(NEW)->>key_name)::bigint;
    IF TG_OP='UPDATE' AND (to_jsonb(NEW)->key_name) IS NOT DISTINCT FROM (to_jsonb(OLD)->key_name) THEN RETURN NEW; END IF;
    IF now_qty IS NULL OR now_qty<=0 OR w IS NULL THEN RAISE EXCEPTION 'INVALID_PRODUCTION_QTY' USING ERRCODE='23514'; END IF;
  END IF;
  delta:=now_qty-was;
  IF TG_WHEN='AFTER' AND delta>=0 THEN RETURN NULL; END IF;
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'PRODUCTION_RETRY_READ_COMMITTED' USING ERRCODE='40001';
  END IF;
  SELECT source_order_id INTO parent_order FROM public.work_orders WHERE id=w FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'PRODUCTION_WO_MISSING' USING ERRCODE='23503';
  END IF;
  IF TG_WHEN='BEFORE' THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    IF stage=1 THEN
      IF EXISTS(SELECT FROM public.cutting_records WHERE work_order_id=w AND (TG_OP='INSERT' OR id<>NEW.id)) THEN
        RAISE EXCEPTION 'DUPLICATE_CUTTING' USING ERRCODE='23505';
      END IF;
      RETURN NEW;
    END IF;
    IF delta<=0 THEN RETURN NEW; END IF;
  END IF;
  SELECT EXISTS(SELECT FROM public.qr_operator_enrolled_orders WHERE order_id=parent_order AND requires_kancing IS FALSE) INTO no_button;
  qty:=ARRAY[
    (SELECT coalesce(sum(total_cutting),0) FROM public.cutting_records WHERE work_order_id=w),
    (SELECT coalesce(sum(qty_selesai),0) FROM public.sewing_records WHERE work_order_id=w),
    (SELECT coalesce(sum(qty_kancing),0) FROM public.kancing_records WHERE work_order_id=w),
    (SELECT coalesce(sum(qty_finishing),0) FROM public.finishing_records WHERE work_order_id=w)];
  IF TG_WHEN='BEFORE' THEN
    IF qty[stage]+delta>qty[CASE WHEN stage=4 AND no_button THEN 2 ELSE stage-1 END] THEN
      RAISE EXCEPTION 'PRODUCTION_QTY_EXCEEDED' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (stage<4 AND qty[stage]<qty[stage+1] AND NOT(stage=3 AND no_button))
     OR (stage=2 AND no_button AND qty[4]>qty[2]) THEN
    RAISE EXCEPTION 'PRODUCTION_QTY_EXCEEDED' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $guard$;
REVOKE ALL ON FUNCTION public.production_quantity_guard() FROM PUBLIC,anon,authenticated,service_role;
DO $ddl$
DECLARE s record;
BEGIN
  FOR s IN SELECT * FROM (VALUES
    ('cutting_records',1,'total_cutting'),('sewing_records',2,'qty_selesai'),
    ('kancing_records',3,'qty_kancing'),('finishing_records',4,'qty_finishing')
  ) stages(tbl,n,col) LOOP
    EXECUTE format('CREATE TRIGGER production_quantity_limit BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.production_quantity_guard(%L,%L)',s.tbl,s.n,s.col);
    EXECUTE format('CREATE CONSTRAINT TRIGGER production_quantity_reduction AFTER UPDATE OR DELETE ON public.%I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.production_quantity_guard(%L,%L)',s.tbl,s.n,s.col);
  END LOOP;
END $ddl$;
COMMIT;
