-- ROLLBACK ONLY: run as a single MCP call. Expected exception ROLLBACK_TEST_OK.
DO $rollout$ BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '172.22.0.3'::inet OR to_regclass('public.dashboard_access_roles') IS NULL OR to_regclass('public.production_orders') IS NULL THEN RAISE EXCEPTION 'target mismatch'; END IF;
 PERFORM set_config('lock_timeout','2s',true);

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
DECLARE w text:='guard-'||gen_random_uuid(); u uuid; n integer;
BEGIN
  IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '172.22.0.3'::inet THEN RAISE EXCEPTION 'local only'; END IF;
  SELECT id INTO STRICT u FROM public.profiles WHERE role='owner' LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',u::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
  INSERT INTO public.work_orders(id,quantity,prod_status,invoice_status) VALUES(w,100,'PROGRESS','NONE');
  SET LOCAL ROLE authenticated;
  INSERT INTO public.cutting_records(id,work_order_id,total_cutting) VALUES(w,w,100);
  INSERT INTO public.sewing_records(id,work_order_id,qty_selesai) VALUES(w,w,80);
  INSERT INTO public.kancing_records(id,work_order_id,qty_kancing,pic_kancing,tgl_laporan) VALUES(w,w,65,'test',current_date);
  BEGIN
    INSERT INTO public.kancing_records(id,work_order_id,qty_kancing,pic_kancing,tgl_laporan) VALUES(w||'over',w,16,'test',current_date);
    RAISE EXCEPTION 'accepted 16 with 15 remaining';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'PRODUCTION_QTY_EXCEEDED' THEN RAISE; END IF; END;
  INSERT INTO public.kancing_records(id,work_order_id,qty_kancing,pic_kancing,tgl_laporan) VALUES(w||'rest',w,15,'test',current_date);
  INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) VALUES(w,w,80);
  BEGIN
    UPDATE public.finishing_records SET qty_finishing=81 WHERE id=w;
    RAISE EXCEPTION 'accepted finish over';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'PRODUCTION_QTY_EXCEEDED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.sewing_records SET qty_selesai=101 WHERE id=w;
    RAISE EXCEPTION 'accepted sewing over';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'PRODUCTION_QTY_EXCEEDED' THEN RAISE; END IF; END;
  BEGIN
    DELETE FROM public.sewing_records WHERE id=w;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'accepted orphaned next stage';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'PRODUCTION_QTY_EXCEEDED' THEN RAISE; END IF; END;
  SELECT sum(qty_kancing) INTO n FROM public.kancing_records WHERE work_order_id=w;
  IF n IS DISTINCT FROM 80 THEN RAISE EXCEPTION 'bad readback'; END IF;
  RESET ROLE;
  SET CONSTRAINTS ALL IMMEDIATE;

END;
DECLARE p text:='qa-inv-'||gen_random_uuid(); v uuid; price uuid; u uuid; i int; bill uuid;
BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '172.22.0.3'::inet THEN RAISE EXCEPTION 'local only'; END IF;
 SELECT id INTO STRICT u FROM public.profiles WHERE role='owner' LIMIT 1;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
 INSERT INTO public.production_orders(id,brand,product_id,client_production_code)
 SELECT p,nama_client,p,p FROM public.register_client WHERE kode_client IS NOT NULL LIMIT 1;
 INSERT INTO public.production_order_prices(production_order_id) VALUES(p) RETURNING id INTO price;
 INSERT INTO public.production_order_price_components(order_price_id,component_key,label,amount_per_piece)
 SELECT price,x,x,100 FROM unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing']) x;
 FOR i IN 1..2 LOOP
  v:=gen_random_uuid();
  INSERT INTO public.production_order_variations(id,production_order_id,color,size,quantity) VALUES(v,p,'test',i::text,5);
  INSERT INTO public.work_orders(id,source_order_id,source_variation_id,quantity,prod_status,invoice_status) VALUES(p||i,p,v,5,'FINISHED','NONE');
  INSERT INTO public.cutting_records(id,work_order_id,total_cutting) VALUES(p||i,p||i,5);
  INSERT INTO public.sewing_records(id,work_order_id,qty_selesai) VALUES(p||i,p||i,5);
  INSERT INTO public.kancing_records(id,work_order_id,qty_kancing,pic_kancing,tgl_laporan) VALUES(p||i,p||i,5,'test',current_date);
  INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) VALUES(p||i,p||i,6-i);
 END LOOP;
 SET LOCAL ROLE authenticated;
 BEGIN
  INSERT INTO public.invoices(id,auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES(gen_random_uuid(),true,p,p||1,10,price,800,8000,p);
  RAISE EXCEPTION 'incomplete sibling accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'INVOICE_PRODUCTION_INCOMPLETE' THEN RAISE; END IF; END;
 UPDATE public.finishing_records SET qty_finishing=5 WHERE id=p||2;
 BEGIN
  INSERT INTO public.invoices(auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES(true,p,p||1,10,price,801,8010,p);
  RAISE EXCEPTION 'stale price accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'INVOICE_ORDER_MISMATCH' THEN RAISE; END IF; END;
 INSERT INTO public.invoices(auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES(true,p,p||1,10,price,800,8000,p) RETURNING id INTO bill;
 IF bill IS NULL OR NOT EXISTS(SELECT FROM public.invoices WHERE id=bill AND created_at IS NOT NULL AND total_amount=8000) THEN RAISE EXCEPTION 'readback failed'; END IF;
 BEGIN
  INSERT INTO public.invoices(auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES(true,p,p||2,10,price,800,8000,p||'other');
  RAISE EXCEPTION 'duplicate accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 RESET ROLE;
 DELETE FROM public.invoices WHERE id=bill;
 INSERT INTO public.invoices(work_code,client_production_code,invoice_code)
 SELECT client_production_code,product_note,p||'legacy' FROM public.production_orders WHERE id=p;
 SET LOCAL ROLE authenticated;
 BEGIN
  INSERT INTO public.invoices(auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES(true,p,p||2,10,price,800,8000,p||'again');
  RAISE EXCEPTION 'legacy duplicate accepted';
 EXCEPTION WHEN unique_violation THEN IF SQLERRM<>'INVOICE_ALREADY_EXISTS' THEN RAISE; END IF; END;
 RESET ROLE;

END;

 RAISE EXCEPTION 'ROLLBACK_TEST_OK'; END $rollout$;
