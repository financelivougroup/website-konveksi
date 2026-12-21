BEGIN;
SET LOCAL lock_timeout='4s';
CREATE TABLE public.control_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor_id uuid,actor text NOT NULL,role text NOT NULL,entity text NOT NULL,ref text NOT NULL,
 action text NOT NULL,prev jsonb NOT NULL,post jsonb NOT NULL);
CREATE INDEX control_latest ON public.control_events(at DESC,id DESC);
CREATE INDEX control_ref ON public.control_events(entity,ref,at DESC);
CREATE TABLE public.control_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text NOT NULL CHECK(kind IN ('VARIANCE','CORRECTION','CANCELLATION')),
 ref text NOT NULL,reason text NOT NULL,proposal text NOT NULL,creator uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED')),decided_by uuid,decision_reason text,decided_at timestamptz);
CREATE UNIQUE INDEX control_pending ON public.control_requests(kind,lower(ref)) WHERE status='PENDING';
ALTER TABLE public.control_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.control_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.control_events,public.control_requests FROM PUBLIC,anon,authenticated,service_role;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.bulan_status,public.kpi_final_snapshots FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.control_capture() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a uuid:=auth.uid(); who text; r text; b jsonb:='{}'; n jsonb:='{}'; item jsonb; ref_id text; act text; fields text[]; k text;
BEGIN
 IF TG_TABLE_NAME='control_events' THEN RAISE EXCEPTION 'AUDIT_IMMUTABLE'; END IF;
 SELECT coalesce(nullif(display_name,''),username),role INTO who,r FROM public.profiles WHERE id=a;
 fields:=string_to_array(TG_ARGV[0],',');
 IF TG_OP<>'INSERT' THEN b:=to_jsonb(OLD); END IF;
 IF TG_OP<>'DELETE' THEN n:=to_jsonb(NEW); END IF;
 item:=CASE WHEN TG_OP='DELETE' THEN b ELSE n END;
 ref_id:=coalesce(item->>TG_ARGV[1],item->>'id',item->>'order_id',item->>'production_order_id','—');
 act:=CASE TG_OP WHEN 'INSERT' THEN 'CREATE' WHEN 'DELETE' THEN 'DELETE' ELSE 'UPDATE' END;
 IF TG_TABLE_NAME='bulan_status' THEN
   act:=CASE WHEN n->>'status'='final' THEN 'CLOSE' ELSE 'REOPEN' END;
   n:=n||jsonb_build_object('reason',current_setting('kpi.audit_reason',true));
 ELSIF TG_TABLE_NAME='expense_approvals' AND b->>'stage' IS DISTINCT FROM n->>'stage' THEN
   act:=CASE n->>'stage' WHEN 'REVISION' THEN 'SEND_BACK' WHEN 'REJECTED' THEN 'REJECT' WHEN 'PAYMENT' THEN 'APPROVE' WHEN 'POSTED' THEN 'APPROVE' ELSE act END;
 ELSIF TG_OP='UPDATE' THEN
   IF b->>'status' IS DISTINCT FROM n->>'status' THEN act:=CASE n->>'status' WHEN 'APPROVED' THEN 'APPROVE' WHEN 'REJECTED' THEN 'REJECT' WHEN 'CANCELLED' THEN 'CANCEL' ELSE act END; END IF;
   IF TG_TABLE_NAME='production_orders' AND b->>'lifecycle_stage' IN ('COSTING','RECEIVE') AND n->>'lifecycle_stage' IS DISTINCT FROM b->>'lifecycle_stage' THEN act:='APPROVE'; END IF;
 END IF;
 IF TG_TABLE_NAME='expense_approvals' THEN
  FOREACH k IN ARRAY ARRAY['quantity','unit_price','shipping_admin','discount_cashback','total','total_payment','item_name','entry_date','invoice_number'] LOOP
   IF b->'payload' ? k THEN b:=b||jsonb_build_object(k,b->'payload'->k); END IF;
   IF n->'payload' ? k THEN n:=n||jsonb_build_object(k,n->'payload'->k); END IF;
   fields:=array_append(fields,k);
  END LOOP;
 END IF;
 -- Strict projection: never copy full records, links, files, signatures or JWTs.
 SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO b FROM jsonb_each(b) WHERE key=ANY(fields) AND (TG_OP<>'UPDATE' OR value IS DISTINCT FROM n->key);
 SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO n FROM jsonb_each(n) WHERE key=ANY(fields) AND (TG_OP<>'UPDATE' OR b ? key OR (TG_TABLE_NAME='bulan_status' AND key='reason'));
 IF TG_OP='UPDATE' AND b='{}' AND n='{}' THEN RETURN NULL; END IF;
 INSERT INTO public.control_events(actor_id,actor,role,entity,ref,action,prev,post)
 VALUES(a,coalesce(who,a::text,CASE WHEN TG_TABLE_NAME='receive_deliveries' THEN 'Form gudang' ELSE 'Sistem / tanpa sesi' END),coalesce(r,'system'),TG_TABLE_NAME,ref_id,act,b,n);
 RETURN NULL;
END $$;
CREATE TRIGGER control_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.control_events FOR EACH STATEMENT EXECUTE FUNCTION public.control_capture();
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.control_capture('role,display_name','id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.dashboard_access_roles FOR EACH ROW EXECUTE FUNCTION public.control_capture('name,base,rules,revision','id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.dashboard_access_members FOR EACH ROW EXECUTE FUNCTION public.control_capture('role_id,base','user_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.production_orders FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,product,brand,lifecycle_stage,status,production_date,preparation_revision','product_note');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.production_order_variations FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,color,size,quantity,planned_quantity','work_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.work_orders FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,quantity,prod_status,invoice_status','work_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.cutting_records FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,total_cutting,sisa_cutting,planned_quantity,execution_date,locked','work_order_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.sewing_records FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,qty_selesai,tgl_laporan','work_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.kancing_records FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,qty_kancing,tgl_laporan','work_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.finishing_records FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,qty_finishing,tgl_import','work_order_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.production_order_prices FOR EACH ROW EXECUTE FUNCTION public.control_capture('total_per_piece','production_order_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.production_order_price_components FOR EACH ROW EXECUTE FUNCTION public.control_capture('component_key,amount_per_piece,label','order_price_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.register_harga FOR EACH ROW EXECUTE FUNCTION public.control_capture('total_per_piece,product,brand','production_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.kpi_price_versions FOR EACH ROW EXECUTE FUNCTION public.control_capture('revision,reason,effective_from','order_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.expense_entries FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,entry_date,item_name,quantity,unit_price,shipping_admin,discount_cashback,total,total_payment,approval_id','invoice_number');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.expense_approvals FOR EACH ROW EXECUTE FUNCTION public.control_capture('stage,reason,transaction_type,payment_type,expense_id','id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,total_amount,invoice_date,pcs_linked,unit_price,finance_validation','invoice_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.invoice_payments FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,payment_type,payment_date,amount,termin_no','invoice_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,amount,received_at,method','invoice_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.material_lots FOR EACH ROW EXECUTE FUNCTION public.control_capture('material,owner_name,unit,on_hand,reserved,wip,waste,consumed','lot');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.material_counts FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,expected,actual,reason,status','lot_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.material_movements FOR EACH ROW EXECUTE FUNCTION public.control_capture('kind,qty,order_id','lot_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.receive_deliveries FOR EACH ROW EXECUTE FUNCTION public.control_capture('revision,created_at','order_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.production_material_receipt_lines FOR EACH ROW EXECUTE FUNCTION public.control_capture('material,qty,unit','order_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.delivery_notes FOR EACH ROW EXECUTE FUNCTION public.control_capture('client,ship_date,booked_by,dispatched_date,carrier,tracking,received_date','number');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.delivery_items FOR EACH ROW EXECUTE FUNCTION public.control_capture('wo_id,qty,color,size,note_id','code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.delivery_closures FOR EACH ROW EXECUTE FUNCTION public.control_capture('reason,order_id','order_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.delivery_logistics FOR EACH ROW EXECUTE FUNCTION public.control_capture('reference,amount,bill_date','number');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.sampling_requests FOR EACH ROW EXECUTE FUNCTION public.control_capture('product,stage,revision','sample_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.sampling_attempts FOR EACH ROW EXECUTE FUNCTION public.control_capture('sequence,stage,decision,design_version','sample_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.sampling_bom_revisions FOR EACH ROW EXECUTE FUNCTION public.control_capture('revision,attempt_id,material_source','request_id');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.sampling_invoices FOR EACH ROW EXECUTE FUNCTION public.control_capture('total_rupiah,issued_at','invoice_code');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.bulan_status FOR EACH ROW EXECUTE FUNCTION public.control_capture('bulan,status,reason','bulan');
CREATE TRIGGER control_log AFTER INSERT OR UPDATE OR DELETE ON public.control_requests FOR EACH ROW EXECUTE FUNCTION public.control_capture('id,kind,status,reason,proposal,decision_reason','ref');
CREATE OR REPLACE FUNCTION public.kpi_change_month_internal(p_bulan date, p_final boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_role text;v_status text;
BEGIN
 PERFORM public.kpi_write_gate();
 SELECT role INTO v_role FROM public.profiles WHERE id=auth.uid();
 IF v_role IS NULL OR v_role<>'owner' THEN
 RAISE EXCEPTION 'KPI_FORBIDDEN' USING ERRCODE='42501';END IF;
 IF p_bulan IS NULL OR p_final IS NULL OR p_bulan<>date_trunc('month',p_bulan)::date OR p_bulan>date_trunc('month',current_date)::date
 OR length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'Parameter bulan/alasan tidak valid.' USING ERRCODE='22023';END IF;
 SELECT status INTO v_status FROM public.bulan_status WHERE bulan=p_bulan;
 PERFORM set_config('kpi.audit_reason',p_reason,true);
 IF p_final THEN
  -- A second close must never overwrite a final snapshot and legitimize a change.
  IF v_status='final' THEN RETURN;END IF;
  INSERT INTO public.bulan_status(bulan,status,ditutup_oleh,ditutup_pada)
  VALUES(p_bulan,'final',auth.uid(),now())
  ON CONFLICT(bulan) DO UPDATE SET status='final',ditutup_oleh=auth.uid(),ditutup_pada=now();
  INSERT INTO public.kpi_final_snapshots(bulan,fingerprint) VALUES(p_bulan,public.kpi_month_fingerprint(p_bulan))
  ON CONFLICT(bulan) DO UPDATE SET fingerprint=EXCLUDED.fingerprint;
 ELSE
  IF v_status IS DISTINCT FROM 'final' THEN RAISE EXCEPTION 'Bulan tidak sedang final.' USING ERRCODE='22023';END IF;
  UPDATE public.bulan_status SET status='terbuka',dibuka_oleh=auth.uid(),dibuka_pada=now() WHERE bulan=p_bulan;
 END IF;
END $function$
;
CREATE OR REPLACE FUNCTION public.permanent_delete_execute(p_module text, p_ids text[], p_fingerprint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_graph jsonb; v_rows jsonb; v_table text; v_ids text[]; v_counts jsonb;
 v_files jsonb; v_job uuid; v_remaining jsonb; v_wo text[] := '{}'; v_inv text[] := '{}';
 v_invoice record; v_total numeric; v_actor text;
BEGIN
  perform public.dashboard_access_table_guard(p_module,true);
 PERFORM public.kpi_write_gate();
 IF NOT public.permanent_delete_allowed() THEN RAISE EXCEPTION 'DELETE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Rare destructive action: bounded table-write locks guarantee text-linked
 -- dependents cannot be inserted between impact validation and commit. Reads
 -- remain available. Acquire in one deterministic order; fail instead of hanging.
 PERFORM set_config('lock_timeout','5s',true);
 LOCK TABLE public.complain_files,public.complain_penalti,public.cutting_records,
 public.daftar_libur,public.expense_categories,public.expense_entries,public.finishing_records,
 public.invoice_payment_files,public.invoice_payments,public.invoices,public.kancing_records,
 public.master_imports,public.master_products,public.payments,public.planning_produksi,
 public.production_order_price_components,public.production_order_prices,
 public.production_order_variations,public.production_orders,public.raw_product_monitoring,
 public.register_client,public.register_harga,public.register_penjahit,public.selesai_jahit,
 public.sewing_records,public.target_jahit,public.target_jahit_detail,public.vendors,
 public.work_orders IN SHARE ROW EXCLUSIVE MODE;
 v_graph := public.permanent_delete_graph(p_module,p_ids);
 IF p_fingerprint IS NULL OR md5(v_graph::text)<>p_fingerprint THEN RAISE EXCEPTION 'DELETE_PREVIEW_STALE'; END IF;
 IF jsonb_array_length(v_graph->'blocked')>0 THEN RAISE EXCEPTION 'DELETE_BLOCKED' USING DETAIL=(v_graph->'blocked')::text; END IF;
 v_rows := v_graph->'rows';
 IF EXISTS(SELECT FROM jsonb_array_elements(v_rows->'invoices') j WHERE j->>'finance_validation' IN ('Paid','Partial Paid') OR EXISTS(SELECT FROM public.invoice_payments p WHERE p.invoice_id::text=j->>'id') OR EXISTS(SELECT FROM public.payments p WHERE p.invoice_id=j->>'id')) THEN RAISE EXCEPTION 'Invoice dengan pembayaran tidak dapat dihapus.'; END IF;
 perform public.dashboard_access_table_guard(key,true) from jsonb_each(v_rows) where jsonb_array_length(value)>0;
 v_files := public.permanent_delete_files(v_rows);
 -- Reconcile only surviving order groups; order deletion removes their WOs.
 IF p_module IN ('cutting_records','sewing_records','kancing_records','finishing_records') THEN
  SELECT array_agg(DISTINCT x->>'work_order_id') INTO v_wo FROM jsonb_array_elements(v_rows->p_module) x;
 ELSIF p_module IN ('invoices','invoice_payments','payments') THEN
  IF p_module='invoices' THEN v_inv := public.permanent_delete_ids(v_rows->'invoices');
  ELSIF p_module='invoice_payments' THEN SELECT array_agg(DISTINCT x->>'invoice_id') INTO v_inv FROM jsonb_array_elements(v_rows->'invoice_payments') x;
  ELSE SELECT array_agg(DISTINCT x->>'invoice_id') INTO v_inv FROM jsonb_array_elements(v_rows->'payments') x; END IF;
 END IF;
 IF v_rows ? 'invoices' THEN v_inv := public.permanent_delete_ids(v_rows->'invoices'); END IF;
 SELECT coalesce(array_agg(DISTINCT w.id),'{}') INTO v_wo FROM public.work_orders w WHERE w.id=ANY(v_wo)
  OR EXISTS(SELECT FROM public.invoices i JOIN public.work_orders representative ON representative.id=i.work_order_id WHERE i.id::text=ANY(v_inv) AND (i.work_order_id=w.id OR w.source_order_id=coalesce(i.production_order_id,representative.source_order_id)))
  OR w.source_order_id IN (SELECT source_order_id FROM public.work_orders WHERE id=ANY(v_wo) AND source_order_id IS NOT NULL);
 FOREACH v_table IN ARRAY ARRAY['invoice_payment_files','invoice_payments','payments','invoices',
  'complain_files','complain_penalti','cutting_records','sewing_records','kancing_records','finishing_records',
  'selesai_jahit','planning_produksi','target_jahit_detail','register_harga','work_orders',
  'production_order_price_components','production_order_prices','production_order_variations',
  'production_orders','target_jahit','expense_entries','daftar_libur','raw_product_monitoring',
  'master_imports','master_products','expense_categories','vendors','register_client','register_penjahit'] LOOP
  IF v_rows ? v_table THEN
   v_ids := public.permanent_delete_ids(v_rows->v_table);
   EXECUTE format('DELETE FROM public.%I WHERE id::text=ANY($1)',v_table) USING v_ids;
  END IF;
 END LOOP;
 IF p_module IN ('invoices','cutting_records','sewing_records','kancing_records','finishing_records') THEN
  PERFORM public.permanent_delete_recompute(v_wo);
 ELSIF p_module IN ('invoice_payments','payments') THEN
  FOR v_invoice IN SELECT * FROM public.invoices WHERE id::text=ANY(v_inv) LOOP
   SELECT coalesce(sum(amount),0) INTO v_total FROM public.invoice_payments WHERE invoice_id=v_invoice.id;
   v_total := v_total + coalesce((SELECT sum(amount) FROM public.payments WHERE invoice_id=v_invoice.id::text),0);
   UPDATE public.invoices SET finance_validation=CASE WHEN v_total>=total_amount THEN 'Paid' WHEN v_total>0 THEN 'Partial Paid' ELSE 'Collect Payment' END,updated_at=now() WHERE id=v_invoice.id;
   UPDATE public.work_orders SET invoice_status=CASE WHEN v_total>=v_invoice.total_amount THEN 'PAID' WHEN v_total>0 THEN 'PARTIAL_PAID' ELSE 'INVOICED' END,prod_status='INVOICED'
    WHERE id=v_invoice.work_order_id OR source_order_id=coalesce(v_invoice.production_order_id,(SELECT source_order_id FROM public.work_orders WHERE id=v_invoice.work_order_id));
  END LOOP;
 END IF;
 INSERT INTO public.deleted_business_references(kind,value)
 SELECT 'order_id',x->>'id' FROM jsonb_array_elements(coalesce(v_rows->'production_orders','[]')) x
 UNION SELECT 'production_code',x->>'product_note' FROM jsonb_array_elements(coalesce(v_rows->'production_orders','[]')) x WHERE nullif(x->>'product_note','') IS NOT NULL
 UNION SELECT 'work_code',x->>'work_code' FROM jsonb_array_elements(coalesce(v_rows->'work_orders','[]')) x WHERE nullif(x->>'work_code','') IS NOT NULL
 UNION SELECT 'invoice_order',coalesce(x->>'production_order_id',w->>'source_order_id') FROM jsonb_array_elements(coalesce(v_rows->'invoices','[]')) x LEFT JOIN jsonb_array_elements(coalesce(v_graph->'context'->'work_orders','[]')) w ON w->>'id'=x->>'work_order_id' WHERE coalesce(x->>'production_order_id',w->>'source_order_id') IS NOT NULL
 UNION SELECT 'invoice_code',x->>'invoice_code' FROM jsonb_array_elements(coalesce(v_rows->'invoices','[]')) x WHERE nullif(x->>'invoice_code','') IS NOT NULL
 UNION SELECT 'client',lower(btrim(x->>'nama_client')) FROM jsonb_array_elements(coalesce(v_rows->'register_client','[]')) x
 UNION SELECT 'staff',lower(btrim(x->>'pic_penjahit')) FROM jsonb_array_elements(coalesce(v_rows->'register_penjahit','[]')) x
 UNION SELECT 'product_id',x->>'product_id' FROM jsonb_array_elements(coalesce(v_rows->'master_products','[]')) x WHERE nullif(x->>'product_id','') IS NOT NULL
 ON CONFLICT(kind,value) DO UPDATE SET deleted_at=now();
 -- Keep only orphaned media; shared paths on surviving records never become jobs.
 SELECT coalesce(jsonb_agg(f),'[]') INTO v_remaining FROM jsonb_array_elements(v_files) f
  WHERE NOT public.permanent_delete_file_referenced(f->>'bucket',f->>'path');
 IF jsonb_array_length(v_remaining)>0 THEN
  INSERT INTO public.deletion_cleanup_jobs(created_by,remaining_files,original_files) VALUES(auth.uid(),v_remaining,v_remaining) RETURNING id INTO v_job;
 END IF;
 SELECT jsonb_object_agg(key,jsonb_array_length(value)) INTO v_counts FROM jsonb_each(v_rows);
 SELECT display_name INTO v_actor FROM public.profiles WHERE id=auth.uid();
 INSERT INTO public.audit_logs(phase,record_id,field,old_value,new_value,changed_by,reason)
 VALUES('permanent_delete',p_module,'deleted_ids',(v_graph->'requestedIds')::text,v_counts::text,v_actor,'Hapus permanen dikonfirmasi; actor='||auth.uid()::text);
 RETURN jsonb_build_object('deletedIds',v_graph->'requestedIds','counts',v_counts,'cleanupJobIds',CASE WHEN v_job IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_job) END,'cleanupPending',CASE WHEN v_job IS NULL THEN 0 ELSE 1 END);
END $function$
;
CREATE FUNCTION public.control_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE d date; key text; row_data jsonb; rows_data jsonb[]:='{}';
BEGIN
 IF TG_TABLE_NAME='invoices' AND TG_OP='DELETE' THEN
  IF OLD.finance_validation IN ('Paid','Partial Paid') OR EXISTS(SELECT FROM public.invoice_payments WHERE invoice_id=OLD.id) OR EXISTS(SELECT FROM public.payments WHERE invoice_id=OLD.id::text) THEN RAISE EXCEPTION 'Invoice dengan pembayaran tidak dapat dihapus.'; END IF;
 ELSIF TG_TABLE_NAME='production_orders' AND TG_OP='UPDATE' THEN
  IF (OLD.status='PULLED' OR EXISTS(SELECT FROM public.work_orders WHERE source_order_id=OLD.id)) AND (OLD.sampling_bom_snapshot IS DISTINCT FROM NEW.sampling_bom_snapshot OR OLD.material_sourcing IS DISTINCT FROM NEW.material_sourcing) THEN RAISE EXCEPTION 'BOM sudah dipakai produksi.'; END IF;
 ELSIF TG_TABLE_NAME='invoice_payments' AND TG_OP<>'DELETE' THEN
  PERFORM 1 FROM public.invoices WHERE id=NEW.invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice tidak ditemukan.'; END IF;
 END IF;
 IF TG_OP<>'INSERT' THEN rows_data:=array_append(rows_data,to_jsonb(OLD)); END IF;
 IF TG_OP<>'DELETE' THEN rows_data:=array_append(rows_data,to_jsonb(NEW)); END IF;
 IF TG_TABLE_NAME='delivery_notes' AND TG_OP='UPDATE' THEN
  IF (NEW.ship_date,NEW.number,NEW.client,NEW.address) IS NOT DISTINCT FROM (OLD.ship_date,OLD.number,OLD.client,OLD.address) THEN
  -- A prior-period slip may still be dispatched or acknowledged this month.
  rows_data:='{}';
  IF OLD.dispatched_date IS DISTINCT FROM NEW.dispatched_date THEN rows_data:=array_append(rows_data,jsonb_build_object('ship_date',NEW.dispatched_date)); END IF;
  IF OLD.received_date IS DISTINCT FROM NEW.received_date THEN rows_data:=array_append(rows_data,jsonb_build_object('ship_date',NEW.received_date)); END IF;
  END IF;
 END IF;
 IF TG_NARGS>0 THEN
  IF NOT pg_try_advisory_xact_lock_shared(626019,6) THEN RAISE EXCEPTION 'Periode sedang diproses. Coba lagi.'; END IF;
  FOREACH row_data IN ARRAY rows_data LOOP
   FOREACH key IN ARRAY TG_ARGV LOOP
    IF row_data->>key IS NULL THEN CONTINUE; END IF;
    d:=CASE WHEN key IN ('received_at','at','created_at','issued_at') THEN ((row_data->>key)::timestamptz AT TIME ZONE 'Asia/Jakarta')::date ELSE (row_data->>key)::date END;
    IF EXISTS(SELECT FROM public.bulan_status WHERE bulan=date_trunc('month',d)::date AND status='final') THEN RAISE EXCEPTION 'Periode % sudah ditutup.',to_char(d,'MM/YYYY'); END IF;
   END LOOP;
  END LOOP;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.expense_entries FOR EACH ROW EXECUTE FUNCTION public.control_guard('entry_date');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.control_guard('invoice_date');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.invoice_payments FOR EACH ROW EXECUTE FUNCTION public.control_guard('payment_date');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.control_guard('received_at');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.cutting_records FOR EACH ROW EXECUTE FUNCTION public.control_guard('execution_date');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.sewing_records FOR EACH ROW EXECUTE FUNCTION public.control_guard('tgl_laporan');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.kancing_records FOR EACH ROW EXECUTE FUNCTION public.control_guard('tgl_laporan');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.finishing_records FOR EACH ROW EXECUTE FUNCTION public.control_guard('tgl_import');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.material_movements FOR EACH ROW EXECUTE FUNCTION public.control_guard('at');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.delivery_notes FOR EACH ROW EXECUTE FUNCTION public.control_guard('ship_date');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.delivery_logistics FOR EACH ROW EXECUTE FUNCTION public.control_guard('bill_date');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.sampling_invoices FOR EACH ROW EXECUTE FUNCTION public.control_guard('issued_at');
CREATE TRIGGER control_lock BEFORE INSERT OR UPDATE OR DELETE ON public.production_orders FOR EACH ROW EXECUTE FUNCTION public.control_guard();
CREATE FUNCTION public.control_audit(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE q text:=trim(p_input->>'query'); sz int:=least(100,greatest(1,(p_input->>'size')::int)); page_no int:=greatest(1,(p_input->>'page')::int);
BEGIN
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=auth.uid() AND role IN ('owner','finance')) THEN RAISE insufficient_privilege; END IF;
 RETURN (WITH matched AS (SELECT id,at,actor,role,action,entity,ref,prev AS before,post AS after FROM public.control_events
 WHERE (nullif(p_input->>'from','') IS NULL OR at >= (nullif(p_input->>'from','')::date::timestamp AT TIME ZONE 'Asia/Jakarta'))
 AND (nullif(p_input->>'to','') IS NULL OR at < ((nullif(p_input->>'to','')::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
 AND (nullif(p_input->>'action','') IS NULL OR action=p_input->>'action')
 AND (coalesce(q,'')='' OR strpos(lower(concat_ws(' ',actor,role,entity,ref,action,prev::text,post::text)),lower(q))>0))
 SELECT jsonb_build_object('total',(SELECT count(*) FROM matched),'rows',coalesce((SELECT jsonb_agg(s ORDER BY at DESC,id DESC) FROM (SELECT * FROM matched ORDER BY at DESC,id DESC LIMIT sz OFFSET (page_no-1)::bigint*sz) s),'[]')));
END $$;
CREATE FUNCTION public.control_periods() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=auth.uid() AND role IN ('owner','finance')) THEN RAISE insufficient_privilege; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('month',to_char(b.bulan,'YYYY-MM'),'closed',b.status='final','reason',coalesce(e.post->>'reason',''),'actor',coalesce(e.actor,'—'),'at',coalesce(e.at,b.dibuka_pada,b.ditutup_pada)) ORDER BY b.bulan DESC),'[]') FROM public.bulan_status b LEFT JOIN LATERAL (SELECT post,actor,at FROM public.control_events WHERE entity='bulan_status' AND ref=b.bulan::text ORDER BY at DESC LIMIT 1)e ON true);
END $$;
CREATE FUNCTION public.control_approvals() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a uuid:=auth.uid(); r text; rules jsonb:=public.dashboard_access_me()->'rules';
BEGIN
 SELECT role INTO STRICT r FROM public.profiles WHERE id=a;
 RETURN (WITH queue(id,kind,ref,stage,at,actor,reason,proposal,"canDecide") AS (
 SELECT e.id::text,upper(e.transaction_type),coalesce(nullif(e.payload->>'invoice_number',''),nullif(e.payload->>'item_name',''),e.id::text),e.stage,e.created_at,coalesce(p.display_name,p.username,'—'),'','',false
 FROM public.expense_approvals e LEFT JOIN public.profiles p ON p.id=e.creator
 WHERE coalesce(rules->>'expense','full') IN ('full','edit') AND ((e.stage IN ('REVIEW','PAYMENT') AND r='owner') OR (e.stage='RECEIVE' AND r='inventory') OR (e.stage='FINANCE' AND r='finance') OR (e.stage='REVISION' AND e.creator=a))
 UNION ALL SELECT o.id::text,'COSTING',coalesce(o.product_note,o.id::text),'COSTING',pr.updated_at,coalesce(p.display_name,p.username,'—'),'','',false FROM public.production_orders o JOIN public.production_order_prices pr ON pr.production_order_id=o.id LEFT JOIN public.profiles p ON p.id::text=o.created_by::text WHERE r='owner' AND o.lifecycle_stage='COSTING' AND pr.total_per_piece>0
 UNION ALL SELECT c.id::text,'STOCK',concat_ws(' · ',l.owner_name,l.material,l.lot),'PENDING',c.created_at,coalesce(p.display_name,p.username,'—'),coalesce(c.reason,''),concat(c.expected,' → ',c.actual,' ',l.unit),false FROM public.material_counts c JOIN public.material_lots l ON l.id=c.lot_id LEFT JOIN public.profiles p ON p.id=c.creator WHERE r='owner' AND c.creator<>a AND c.status='PENDING'
 UNION ALL SELECT c.id::text,c.kind,c.ref,c.status,c.created_at,coalesce(p.display_name,p.username,'—'),c.reason,c.proposal,r='owner' FROM public.control_requests c LEFT JOIN public.profiles p ON p.id=c.creator WHERE c.status='PENDING' AND (r='owner' OR c.creator=a))
 SELECT coalesce(jsonb_agg(queue ORDER BY at DESC,id DESC),'[]') FROM queue);
END $$;
CREATE FUNCTION public.control_request(p_kind text,p_ref text,p_reason text,p_proposal text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE i uuid;
BEGIN
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=auth.uid()) THEN RAISE insufficient_privilege; END IF;
 IF coalesce(length(trim(p_ref)),0) NOT BETWEEN 1 AND 200 OR coalesce(length(trim(p_reason)),0) NOT BETWEEN 3 AND 1000 OR coalesce(length(trim(p_proposal)),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Periksa referensi, alasan dan usulan.'; END IF;
 INSERT INTO public.control_requests(kind,ref,reason,proposal,creator) VALUES(p_kind,trim(p_ref),trim(p_reason),trim(p_proposal),auth.uid()) RETURNING id INTO i;
 RETURN i;
END $$;
CREATE FUNCTION public.control_decide(p_id uuid,p_approve boolean,p_reason text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=auth.uid() AND role='owner') THEN RAISE insufficient_privilege; END IF;
 IF p_approve IS NULL OR coalesce(length(trim(p_reason)),0) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'Alasan wajib diisi (3–1000 karakter).'; END IF;
 UPDATE public.control_requests SET status=CASE WHEN p_approve THEN 'APPROVED' ELSE 'REJECTED' END,decision_reason=trim(p_reason),decided_by=auth.uid(),decided_at=clock_timestamp() WHERE id=p_id AND status='PENDING';
 IF NOT FOUND THEN RAISE EXCEPTION 'Pengajuan tidak lagi menunggu keputusan.'; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.control_capture() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.control_guard() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.control_audit(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.control_audit(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.control_periods() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.control_periods() TO authenticated;
REVOKE ALL ON FUNCTION public.control_approvals() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.control_approvals() TO authenticated;
REVOKE ALL ON FUNCTION public.control_request(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.control_request(text,text,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.control_decide(uuid,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.control_decide(uuid,boolean,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
