BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE public.delivery_notes(id uuid PRIMARY KEY,number text NOT NULL UNIQUE,client text NOT NULL,ship_date date NOT NULL,sender text NOT NULL,packages int NOT NULL CHECK(packages>0),actor uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),intent jsonb NOT NULL,receiver text,received_date date,confirmed_by uuid,confirmed_at timestamptz,photo text,signature text);
CREATE TABLE public.delivery_items(note_id uuid REFERENCES public.delivery_notes(id),wo_id text REFERENCES public.work_orders(id),order_id text NOT NULL REFERENCES public.production_orders(id),code text NOT NULL,product text NOT NULL,color text NOT NULL,size text NOT NULL,qty int NOT NULL CHECK(qty>0),PRIMARY KEY(note_id,wo_id));
CREATE INDEX delivery_wo ON public.delivery_items(wo_id);
CREATE TABLE public.delivery_closures(order_id text PRIMARY KEY REFERENCES public.production_orders(id),reason text,actor uuid NOT NULL,closed_at timestamptz DEFAULT clock_timestamp(),snapshot jsonb NOT NULL);
CREATE TABLE public.delivery_counter(period text PRIMARY KEY,n bigint NOT NULL);
ALTER TABLE public.delivery_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_counter ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_notes,public.delivery_items,public.delivery_closures,public.delivery_counter FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.delivery_actor(writing boolean) RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a uuid:=auth.uid();
BEGIN
 PERFORM public.dashboard_access_require('production-monitoring',writing); PERFORM public.dashboard_access_require('delivery',writing);
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=a AND (role IN ('owner','inventory') OR (role='finance' AND NOT writing))) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN a;
END $$;
CREATE VIEW public.delivery_balance AS
WITH totals AS (
 SELECT w.id wo,w.source_order_id po,coalesce(nullif(o.product_note,''),o.id) code,trim(o.brand) client,coalesce(w.product,o.product,'') product,coalesce(w.warna,v.color,'') color,coalesce(w.size,v.size,'') size,
 coalesce(v.planned_quantity,w.quantity,0) plan,o.created_at,
 coalesce((SELECT sum(total_cutting) FROM public.cutting_records WHERE work_order_id=w.id),0) c,
 coalesce((SELECT sum(qty_selesai) FROM public.sewing_records WHERE work_order_id=w.id),0) s,
 coalesce((SELECT sum(qty_kancing) FROM public.kancing_records WHERE work_order_id=w.id),0) k,
 coalesce((SELECT sum(qty_finishing) FROM public.finishing_records WHERE work_order_id=w.id),0) f,
 d.sent,d.received,cl.reason,(cl.order_id IS NOT NULL OR o.lifecycle_stage IS NOT DISTINCT FROM 'COMPLETED') closed,
 (o.lifecycle_stage='PROGRESS' OR (coalesce(o.created_by,'') ILIKE '%excel%' AND o.lifecycle_stage IN ('PREPARE','CUTTING')) OR o.lifecycle_stage IS NULL) eligible,
 EXISTS(SELECT FROM public.qr_operator_enrolled_orders q WHERE q.order_id=o.id AND NOT q.requires_kancing) no_buttons
 FROM public.work_orders w JOIN public.production_orders o ON o.id=w.source_order_id
 LEFT JOIN public.production_order_variations v ON v.id=w.source_variation_id AND v.production_order_id=o.id
 LEFT JOIN public.delivery_closures cl ON cl.order_id=o.id
 CROSS JOIN LATERAL (SELECT coalesce(sum(i.qty),0) sent,coalesce(sum(i.qty) FILTER(WHERE n.received_date IS NOT NULL),0) received FROM public.delivery_items i JOIN public.delivery_notes n ON n.id=i.note_id WHERE i.wo_id=w.id) d
 WHERE o.status='PULLED'
) SELECT *, (c>=s AND CASE WHEN no_buttons THEN s>=f ELSE s>=k AND k>=f END AND f>=sent) sane,
 CASE WHEN NOT closed AND eligible AND c>=s AND CASE WHEN no_buttons THEN s>=f ELSE s>=k AND k>=f END THEN greatest(0,f-sent) ELSE 0 END available FROM totals;
REVOKE ALL ON public.delivery_balance FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.delivery_read() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE see_bill boolean;
BEGIN
 PERFORM public.delivery_actor(false);
 see_bill:=coalesce(public.dashboard_access_me()->'rules'->>'invoicing','full')<>'none';
 RETURN jsonb_build_object('lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('woId',b.wo,'orderId',b.po,'code',b.code,'client',coalesce(b.client,''),'product',b.product,'color',b.color,'size',b.size,'plan',b.plan,'cutting',b.c,'sewing',b.s,'kancing',b.k,'finished',b.f,'delivered',b.sent,'received',b.received,'available',b.available,'reason',b.reason,
 'status',CASE WHEN b.closed THEN 'CLOSED' WHEN NOT b.sane OR b.f=0 OR NOT b.eligible THEN 'PROGRESS' WHEN b.sent=0 THEN 'READY' WHEN b.sent<b.f THEN 'PARTIAL' WHEN b.received<b.sent THEN 'DELIVERED' ELSE 'RECEIVED' END,
 'invoiceQty',CASE WHEN see_bill THEN i.pcs END,'invoiceStatus',CASE WHEN NOT see_bill THEN '—' WHEN i.n>0 THEN 'Terbit' ELSE 'Belum terhubung' END,
 'paymentStatus',CASE WHEN NOT see_bill THEN '—' WHEN i.n=0 THEN '—' WHEN i.paid>=i.amount AND i.amount>0 THEN 'Lunas' WHEN i.paid>0 THEN 'Sebagian' ELSE 'Belum lunas' END) ORDER BY b.created_at DESC,b.po,b.wo),'[]') FROM public.delivery_balance b
 LEFT JOIN LATERAL (SELECT count(*) n,sum(v.pcs_linked) pcs,sum(v.total_amount) amount,sum(coalesce((SELECT sum(amount) FROM public.invoice_payments WHERE invoice_id=v.id),0)) paid FROM public.invoices v WHERE v.production_order_id=b.po OR (v.production_order_id IS NULL AND EXISTS(SELECT FROM public.work_orders w WHERE w.id=v.work_order_id AND w.source_order_id=b.po))) i ON true),
 'shipments',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',n.id,'number',n.number,'client',n.client,'date',n.ship_date,'sender',n.sender,'packages',n.packages,'receiver',n.receiver,'receivedDate',n.received_date,'lines',(SELECT jsonb_agg(jsonb_build_object('woId',wo_id,'orderId',order_id,'code',code,'product',product,'color',color,'size',size,'qty',qty) ORDER BY order_id,wo_id) FROM public.delivery_items WHERE note_id=n.id)) ORDER BY n.created_at DESC,n.id),'[]') FROM public.delivery_notes n));
END $$;
CREATE FUNCTION public.delivery_create(p_input jsonb) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor_id uuid:=public.delivery_actor(true); sid uuid:=(p_input->>'id')::uuid; old public.delivery_notes; dt date:=(p_input->>'date')::date; today date:=(now() AT TIME ZONE 'Asia/Jakarta')::date; period_id text:=to_char(today,'YYYYMM'); seq bigint; num text; customer text; lines jsonb:=p_input->'lines';
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'DELIVERY_CONFLICT';END IF;
 IF sid IS NULL OR coalesce(length(trim(p_input->>'sender')),0) NOT BETWEEN 1 AND 160 OR dt IS NULL OR NOT isfinite(dt) OR dt>today OR coalesce(p_input->>'packages','') !~ '^[1-9][0-9]{0,5}$' OR jsonb_typeof(lines) IS DISTINCT FROM 'array' OR jsonb_array_length(lines) NOT BETWEEN 1 AND 500 OR octet_length(p_input::text)>130000 THEN RAISE EXCEPTION 'DELIVERY_INVALID'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(lines) x WHERE coalesce(x->>'qty','') !~ '^[1-9][0-9]{0,8}$' OR jsonb_typeof(x->'qty') IS DISTINCT FROM 'number') OR (SELECT count(DISTINCT x->>'woId') FROM jsonb_array_elements(lines) x)<>jsonb_array_length(lines) THEN RAISE EXCEPTION 'DELIVERY_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(sid::text,32));
 SELECT * INTO old FROM public.delivery_notes WHERE id=sid;
 IF FOUND THEN IF old.actor=actor_id AND old.intent=p_input THEN RETURN old.number; END IF; RAISE EXCEPTION 'DELIVERY_CONFLICT'; END IF;
 PERFORM FROM public.production_orders WHERE id IN (SELECT source_order_id FROM public.work_orders WHERE id IN (SELECT x->>'woId' FROM jsonb_array_elements(lines) x)) ORDER BY id FOR SHARE;
 PERFORM FROM public.work_orders WHERE id IN (SELECT x->>'woId' FROM jsonb_array_elements(lines) x) ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT FROM jsonb_array_elements(lines) x LEFT JOIN public.delivery_balance b ON b.wo=x->>'woId' WHERE b.wo IS NULL OR b.available<(x->>'qty')::int) THEN RAISE EXCEPTION 'DELIVERY_BALANCE'; END IF;
 SELECT min(b.client) INTO customer FROM public.delivery_balance b JOIN jsonb_array_elements(lines) x ON b.wo=x->>'woId';
 IF nullif(customer,'') IS NULL OR EXISTS(SELECT FROM public.delivery_balance b JOIN jsonb_array_elements(lines) x ON b.wo=x->>'woId' WHERE b.client IS DISTINCT FROM customer) THEN RAISE EXCEPTION 'DELIVERY_CLIENT';END IF;
 INSERT INTO public.delivery_counter VALUES(period_id,1) ON CONFLICT(period) DO UPDATE SET n=public.delivery_counter.n+1 RETURNING n INTO seq;
 num:='SJ-'||period_id||'-'||lpad(seq::text,greatest(5,length(seq::text)),'0');
 INSERT INTO public.delivery_notes(id,number,client,ship_date,sender,packages,actor,intent) VALUES(sid,num,customer,dt,trim(p_input->>'sender'),(p_input->>'packages')::int,actor_id,p_input);
 INSERT INTO public.delivery_items SELECT sid,b.wo,b.po,b.code,b.product,b.color,b.size,(x->>'qty')::int FROM public.delivery_balance b JOIN jsonb_array_elements(lines) x ON b.wo=x->>'woId';
 RETURN num;
END $$;
CREATE FUNCTION public.delivery_receive(p_id uuid,p_receiver text,p_date date,p_photo text,p_signature text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor_id uuid:=public.delivery_actor(true); n public.delivery_notes;
BEGIN
 SELECT * INTO n FROM public.delivery_notes WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR coalesce(length(trim(p_receiver)),0) NOT BETWEEN 1 AND 160 OR p_date IS NULL OR p_date<n.ship_date OR p_date>(now() AT TIME ZONE 'Asia/Jakarta')::date THEN RAISE EXCEPTION 'DELIVERY_RECEIPT'; END IF;
 IF n.received_date IS NOT NULL THEN
  IF (n.receiver,n.received_date,n.photo,n.signature,n.confirmed_by) IS NOT DISTINCT FROM (trim(p_receiver),p_date,p_photo,p_signature,actor_id) THEN RETURN true; END IF;
  RAISE EXCEPTION 'DELIVERY_CONFLICT'; END IF;
 PERFORM public.register_check_file(p_photo,3145728,false); PERFORM public.register_check_file(p_signature,3145728,false);
 UPDATE public.delivery_notes SET receiver=trim(p_receiver),received_date=p_date,photo=p_photo,signature=p_signature,confirmed_by=actor_id,confirmed_at=clock_timestamp() WHERE id=p_id;
 RETURN true;
END $$;
CREATE FUNCTION public.delivery_evidence(p_id uuid,p_kind text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.delivery_actor(false);
 RETURN (SELECT CASE WHEN p_kind='photo' THEN photo WHEN p_kind='signature' THEN signature END FROM public.delivery_notes WHERE id=p_id);
END $$;
CREATE FUNCTION public.delivery_close(p_order text,p_reason text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor_id uuid:=public.delivery_actor(true); memo text:=nullif(trim(p_reason),''); rec jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=actor_id AND role='owner') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF length(memo)>1000 THEN RAISE EXCEPTION 'DELIVERY_INVALID'; END IF;
 PERFORM FROM public.production_orders WHERE id=p_order FOR UPDATE;
 PERFORM FROM public.work_orders WHERE source_order_id=p_order ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT FROM public.delivery_closures WHERE order_id=p_order AND actor=actor_id AND reason IS NOT DISTINCT FROM memo) THEN RETURN true; END IF;
 IF NOT EXISTS(SELECT FROM public.delivery_balance WHERE po=p_order AND sent>0) OR EXISTS(SELECT FROM public.delivery_balance WHERE po=p_order AND (closed OR NOT sane OR NOT eligible OR f<>sent OR received<>sent)) OR EXISTS(SELECT FROM public.production_order_variations v WHERE v.production_order_id=p_order AND NOT EXISTS(SELECT FROM public.work_orders w WHERE w.source_variation_id=v.id AND w.source_order_id=p_order)) THEN RAISE EXCEPTION 'DELIVERY_PENDING'; END IF;
 IF memo IS NULL AND EXISTS(SELECT FROM public.delivery_balance WHERE po=p_order AND (f<>plan OR c<>f OR s<>f OR (NOT no_buttons AND k<>f))) THEN RAISE EXCEPTION 'DELIVERY_REASON';END IF;
 SELECT jsonb_agg(to_jsonb(b)) INTO rec FROM public.delivery_balance b WHERE po=p_order;
 INSERT INTO public.delivery_closures(order_id,actor,reason,snapshot) VALUES(p_order,actor_id,memo,rec);
 RETURN true;
END $$;
CREATE FUNCTION public.delivery_stage_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w text; po text;
BEGIN
 w:=CASE WHEN TG_OP='DELETE' THEN OLD.work_order_id ELSE NEW.work_order_id END;
 SELECT source_order_id INTO po FROM public.work_orders WHERE id=w FOR NO KEY UPDATE;
 IF EXISTS(SELECT FROM public.delivery_closures WHERE order_id=po) THEN RAISE EXCEPTION 'DELIVERY_CLOSED'; END IF;
 IF TG_TABLE_NAME='finishing_records' AND TG_OP<>'INSERT' AND EXISTS(SELECT FROM public.delivery_items WHERE wo_id=w) AND (SELECT coalesce(sum(qty_finishing),0) FROM public.finishing_records WHERE work_order_id=w)<(SELECT sum(qty) FROM public.delivery_items WHERE wo_id=w) THEN RAISE EXCEPTION 'DELIVERY_BALANCE'; END IF;
 RETURN NULL;
END $$;
DO $locks$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['cutting_records','sewing_records','kancing_records','finishing_records'] LOOP
  EXECUTE format('CREATE TRIGGER delivery_stage_guard AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.delivery_stage_guard()',t);
 END LOOP;
END $locks$;
CREATE OR REPLACE FUNCTION public.production_lifecycle_states() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.dashboard_access_require('production-monitoring',false); PERFORM public.sampling_require_role(false);
 RETURN (WITH ready AS (SELECT po FROM public.delivery_balance WHERE available>0 OR sent>0 GROUP BY po)
 SELECT coalesce(jsonb_object_agg(o.id,CASE WHEN cl.order_id IS NOT NULL OR o.lifecycle_stage='COMPLETED' THEN 'COMPLETED' WHEN r.po IS NOT NULL THEN 'DELIVERY' ELSE o.lifecycle_stage END),'{}'::jsonb)
 FROM public.production_orders o LEFT JOIN ready r ON r.po=o.id LEFT JOIN public.delivery_closures cl ON cl.order_id=o.id WHERE o.lifecycle_stage IS NOT NULL OR r.po IS NOT NULL OR cl.order_id IS NOT NULL);
END $$;
DO $access$ DECLARE d text:=pg_get_functiondef('public.dashboard_access_levels()'::regprocedure);
BEGIN
 IF strpos(d,$key$('production-monitoring',true)$key$)=0 THEN RAISE EXCEPTION 'unrecognized access config';END IF;
 EXECUTE replace(d,$key$('production-monitoring',true)$key$,$key$('production-monitoring',true),('delivery',true)$key$);
END $access$;
REVOKE ALL ON FUNCTION public.delivery_actor(boolean),public.delivery_stage_guard(),public.delivery_create(jsonb),public.delivery_read(),public.delivery_receive(uuid,text,date,text,text),public.delivery_evidence(uuid,text),public.delivery_close(text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.delivery_create(jsonb),public.delivery_read(),public.delivery_receive(uuid,text,date,text,text),public.delivery_evidence(uuid,text),public.delivery_close(text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
