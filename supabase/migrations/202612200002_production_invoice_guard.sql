-- Group billing: never mutate imported invoices. Existing duplicate groups
-- must be reconciled before applying; the unique index deliberately fails closed.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE UNIQUE INDEX invoices_one_per_production_order ON public.invoices(production_order_id)
 WHERE production_order_id IS NOT NULL;
ALTER TABLE public.invoices ALTER COLUMN id SET DEFAULT gen_random_uuid(),
 ALTER COLUMN created_at SET DEFAULT now(), ALTER COLUMN updated_at SET DEFAULT now();
CREATE FUNCTION public.production_invoice_guard() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog AS $guard$
DECLARE
 p text:=NEW.production_order_id; po public.production_orders%rowtype; rate integer;
 n int; pcs bigint; ok boolean;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (NEW.production_order_id,NEW.work_order_id,NEW.auto_created) IS DISTINCT FROM
     (OLD.production_order_id,OLD.work_order_id,OLD.auto_created) THEN
   RAISE EXCEPTION 'INVOICE_LINK_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF p IS NULL AND NEW.work_order_id IS NULL AND NEW.auto_created IS NOT TRUE THEN RETURN NEW; END IF;
 IF NEW.work_order_id IS NULL OR p IS NULL THEN RAISE EXCEPTION 'INVOICE_ORDER_MISMATCH' USING ERRCODE='23514'; END IF;
 SELECT * INTO po FROM public.production_orders WHERE id=p FOR NO KEY UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'INVOICE_ORDER_MISMATCH' USING ERRCODE='23514'; END IF;
 -- Same WO lock as production_quantity_guard, in deterministic order.
 PERFORM FROM public.production_order_variations WHERE production_order_id=p ORDER BY id FOR SHARE;
 PERFORM FROM public.work_orders WHERE source_order_id=p ORDER BY id FOR NO KEY UPDATE;
 IF EXISTS(SELECT FROM public.invoices i LEFT JOIN public.work_orders w ON w.id=i.work_order_id
    WHERE i.production_order_id=p OR w.source_order_id=p OR
      (i.production_order_id IS NULL AND i.work_order_id IS NULL AND
       nullif(lower(btrim(i.work_code)),'')=lower(btrim(po.client_production_code)) AND
       nullif(lower(btrim(i.client_production_code)),'')=lower(btrim(po.product_note)))) THEN
  RAISE EXCEPTION 'INVOICE_ALREADY_EXISTS' USING ERRCODE='23505';
 END IF;
 SELECT total_per_piece INTO rate FROM public.production_order_prices
   WHERE production_order_id=p AND id=NEW.order_price_id FOR SHARE;
 IF rate IS NULL OR NOT public.production_order_price_is_complete(p)
   OR NEW.unit_price IS DISTINCT FROM rate OR NOT EXISTS(
      SELECT FROM public.work_orders WHERE id=NEW.work_order_id AND source_order_id=p) THEN
   RAISE EXCEPTION 'INVOICE_ORDER_MISMATCH' USING ERRCODE='23514';
 END IF;
 WITH progress AS (
  SELECT w.id, w.quantity, w.prod_status,w.source_variation_id,
    (SELECT sum(total_cutting) FROM public.cutting_records WHERE work_order_id=w.id) c,
    (SELECT sum(qty_selesai) FROM public.sewing_records WHERE work_order_id=w.id) s,
    (SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=w.id) k,
    (SELECT sum(qty_finishing) FROM public.finishing_records WHERE work_order_id=w.id) f
  FROM public.work_orders w WHERE w.source_order_id=p
 ) SELECT count(*),sum(quantity),bool_and((prod_status IN ('FINISHED','INVOICED') AND quantity>0
   AND c>=s AND s>=k AND k>=f AND f>=quantity AND EXISTS(
    SELECT FROM public.production_order_variations v WHERE v.production_order_id=p AND v.id=progress.source_variation_id)) IS TRUE)
   AND count(DISTINCT source_variation_id)=count(*) INTO n,pcs,ok FROM progress;
 IF ok IS NOT TRUE OR n=0 OR n<>(SELECT count(*) FROM public.production_order_variations WHERE production_order_id=p) THEN
    RAISE EXCEPTION 'INVOICE_PRODUCTION_INCOMPLETE' USING ERRCODE='23514';
 END IF;
 IF NEW.pcs_linked IS DISTINCT FROM pcs OR NEW.total_amount IS DISTINCT FROM pcs*rate THEN
   RAISE EXCEPTION 'INVOICE_ORDER_MISMATCH' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION public.production_invoice_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER production_invoice_limit BEFORE INSERT OR UPDATE OF production_order_id,work_order_id,auto_created
 ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.production_invoice_guard();
NOTIFY pgrst,'reload schema';
COMMIT;
