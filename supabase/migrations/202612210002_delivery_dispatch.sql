BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog,public;
ALTER TABLE public.delivery_notes ADD COLUMN booked_by text CHECK(booked_by IN ('KONVEKSI','CLIENT')),
 ADD COLUMN dispatched_date date, ADD COLUMN dispatched_by uuid, ADD COLUMN dispatched_at timestamptz,
 ADD COLUMN carrier text, ADD COLUMN tracking text, ADD COLUMN original_number text;
-- Preserve legacy reference and never assume a courier when one was not recorded.
UPDATE public.delivery_notes SET original_number=number,number=replace(number,'-','/') WHERE number ~ '^SJ-[0-9]{6}-[0-9]{5,}$';
UPDATE public.delivery_notes SET dispatched_date=ship_date WHERE received_date IS NOT NULL;
CREATE TABLE public.delivery_logistics(
 note_id uuid PRIMARY KEY REFERENCES public.delivery_notes(id), number text NOT NULL UNIQUE,
 reference text NOT NULL, amount bigint NOT NULL CHECK(amount>0), attachment text NOT NULL,
 bill_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Jakarta')::date,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),actor uuid NOT NULL);
ALTER TABLE public.delivery_logistics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_logistics FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE VIEW public.delivery_balance AS
 WITH totals AS (
         SELECT w.id AS wo,
            w.source_order_id AS po,
            COALESCE(NULLIF(o.product_note, ''::text), o.id) AS code,
            TRIM(BOTH FROM o.brand) AS client,
            COALESCE(w.product, o.product, ''::text) AS product,
            COALESCE(w.warna, v.color, ''::text) AS color,
            COALESCE(w.size, v.size, ''::text) AS size,
            COALESCE(v.planned_quantity, w.quantity, 0) AS plan,
            o.created_at,
            COALESCE(( SELECT sum(cutting_records.total_cutting) AS sum
                   FROM cutting_records
                  WHERE cutting_records.work_order_id = w.id), 0::bigint) AS c,
            COALESCE(( SELECT sum(sewing_records.qty_selesai) AS sum
                   FROM sewing_records
                  WHERE sewing_records.work_order_id = w.id), 0::bigint) AS s,
            COALESCE(( SELECT sum(kancing_records.qty_kancing) AS sum
                   FROM kancing_records
                  WHERE kancing_records.work_order_id = w.id), 0::bigint) AS k,
            COALESCE(( SELECT sum(finishing_records.qty_finishing) AS sum
                   FROM finishing_records
                  WHERE finishing_records.work_order_id = w.id), 0::bigint) AS f,
            d.sent,d.reserved,
            d.received,
            cl.reason,
            cl.order_id IS NOT NULL OR NOT o.lifecycle_stage IS DISTINCT FROM 'COMPLETED'::text AS closed,
            o.lifecycle_stage = 'PROGRESS'::text OR COALESCE(o.created_by, ''::text) ~~* '%excel%'::text AND (o.lifecycle_stage = ANY (ARRAY['PREPARE'::text, 'CUTTING'::text])) OR o.lifecycle_stage IS NULL AS eligible,
            (EXISTS ( SELECT
                   FROM qr_operator_enrolled_orders q
                  WHERE q.order_id = o.id AND NOT q.requires_kancing)) AS no_buttons
           FROM work_orders w
             JOIN production_orders o ON o.id = w.source_order_id
             LEFT JOIN production_order_variations v ON v.id = w.source_variation_id AND v.production_order_id = o.id
             LEFT JOIN delivery_closures cl ON cl.order_id = o.id
             CROSS JOIN LATERAL ( SELECT COALESCE(sum(i.qty) FILTER (WHERE n.dispatched_date IS NOT NULL), 0::bigint) AS sent, COALESCE(sum(i.qty) FILTER (WHERE n.dispatched_date IS NULL),0::bigint) AS reserved,
                    COALESCE(sum(i.qty) FILTER (WHERE n.received_date IS NOT NULL), 0::bigint) AS received
                   FROM delivery_items i
                     JOIN delivery_notes n ON n.id = i.note_id
                  WHERE i.wo_id = w.id) d
          WHERE o.status = 'PULLED'::text
        )
 SELECT wo,
    po,
    code,
    client,
    product,
    color,
    size,
    plan,
    created_at,
    c,
    s,
    k,
    f,
    sent,
    received,
    reason,
    closed,
    eligible,
    no_buttons,
    c >= s AND
        CASE
            WHEN no_buttons THEN s >= f
            ELSE s >= k AND k >= f
        END AND f >= sent AS sane,
        CASE
            WHEN NOT closed AND eligible THEN GREATEST(0::bigint, f - sent - reserved)
            ELSE 0::bigint
        END AS available,reserved
   FROM totals;
CREATE OR REPLACE FUNCTION public.delivery_create(p_input jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor_id uuid:=public.delivery_actor(true); sid uuid:=(p_input->>'id')::uuid; old public.delivery_notes; dt date:=(p_input->>'date')::date; today date:=(now() AT TIME ZONE 'Asia/Jakarta')::date; period_id text:=to_char(today,'YYYYMM'); seq bigint; num text; customer text; lines jsonb:=p_input->'lines';
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'DELIVERY_CONFLICT';END IF;
 IF coalesce(p_input->>'bookedBy','') NOT IN ('KONVEKSI','CLIENT') OR sid IS NULL OR dt IS NULL OR NOT isfinite(dt) OR dt>today OR length(p_input->>'address')>1000 OR jsonb_typeof(lines) IS DISTINCT FROM 'array' OR jsonb_array_length(lines) NOT BETWEEN 1 AND 500 OR octet_length(p_input::text)>800000 THEN RAISE EXCEPTION 'DELIVERY_INVALID'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(lines) x WHERE length(x->>'note')>300 OR coalesce(x->>'qty','') !~ '^[1-9][0-9]{0,8}$' OR jsonb_typeof(x->'qty') IS DISTINCT FROM 'number') OR (SELECT count(DISTINCT x->>'woId') FROM jsonb_array_elements(lines) x)<>jsonb_array_length(lines) THEN RAISE EXCEPTION 'DELIVERY_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(sid::text,32));
 SELECT * INTO old FROM public.delivery_notes WHERE id=sid;
 IF FOUND THEN IF old.actor=actor_id AND old.intent=p_input THEN RETURN old.number; END IF; RAISE EXCEPTION 'DELIVERY_CONFLICT'; END IF;
 PERFORM FROM public.production_orders WHERE id IN (SELECT source_order_id FROM public.work_orders WHERE id IN (SELECT x->>'woId' FROM jsonb_array_elements(lines) x)) ORDER BY id FOR SHARE;
 PERFORM FROM public.work_orders WHERE id IN (SELECT x->>'woId' FROM jsonb_array_elements(lines) x) ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT FROM jsonb_array_elements(lines) x LEFT JOIN public.delivery_balance b ON b.wo=x->>'woId' WHERE b.wo IS NULL OR b.available<(x->>'qty')::int) THEN RAISE EXCEPTION 'DELIVERY_BALANCE'; END IF;
 SELECT min(b.client) INTO customer FROM public.delivery_balance b JOIN jsonb_array_elements(lines) x ON b.wo=x->>'woId';
 IF nullif(customer,'') IS NULL OR EXISTS(SELECT FROM public.delivery_balance b JOIN jsonb_array_elements(lines) x ON b.wo=x->>'woId' WHERE b.client IS DISTINCT FROM customer) THEN RAISE EXCEPTION 'DELIVERY_CLIENT';END IF;
 INSERT INTO public.delivery_counter VALUES(period_id,1) ON CONFLICT(period) DO UPDATE SET n=public.delivery_counter.n+1 RETURNING n INTO seq;
 num:='SJ/'||period_id||'/'||lpad(seq::text,greatest(5,length(seq::text)),'0');
 INSERT INTO public.delivery_notes(id,number,client,ship_date,booked_by,sender,address,actor,intent) VALUES(sid,num,customer,dt,p_input->>'bookedBy','Konveksi Livou',coalesce(nullif(trim(p_input->>'address'),''),public.delivery_client_address(customer)),actor_id,p_input);
 INSERT INTO public.delivery_items(note_id,wo_id,order_id,code,product,color,size,qty,note) SELECT sid,b.wo,b.po,b.code,b.product,b.color,b.size,(x->>'qty')::int,coalesce(trim(x->>'note'),'') FROM public.delivery_balance b JOIN jsonb_array_elements(lines) x ON b.wo=x->>'woId';
 RETURN num;
END $function$
;
CREATE OR REPLACE FUNCTION public.delivery_read()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE see_bill boolean;
BEGIN
 PERFORM public.delivery_actor(false);
 see_bill:=coalesce(public.dashboard_access_me()->'rules'->>'invoicing','full')<>'none';
 RETURN jsonb_build_object('lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('woId',b.wo,'orderId',b.po,'code',b.code,'client',coalesce(b.client,''),'address',public.delivery_client_address(b.client),'product',b.product,'color',b.color,'size',b.size,'plan',b.plan,'cutting',b.c,'sewing',b.s,'kancing',b.k,'finished',b.f,'delivered',b.sent,'received',b.received,'available',b.available,'reason',b.reason,
 'status',CASE WHEN b.closed THEN 'CLOSED' WHEN b.f=0 OR NOT b.eligible THEN 'PROGRESS' WHEN b.sent=0 THEN 'READY' WHEN b.sent<b.f THEN 'PARTIAL' WHEN b.received<b.sent THEN 'DELIVERED' ELSE 'RECEIVED' END,
 'invoiceQty',CASE WHEN see_bill THEN i.pcs END,'invoiceStatus',CASE WHEN NOT see_bill THEN '—' WHEN i.n>0 THEN 'Terbit' ELSE 'Belum terhubung' END,
 'paymentStatus',CASE WHEN NOT see_bill THEN '—' WHEN i.n=0 THEN '—' WHEN i.paid>=i.amount AND i.amount>0 THEN 'Lunas' WHEN i.paid>0 THEN 'Sebagian' ELSE 'Belum lunas' END) ORDER BY b.created_at DESC,b.po,b.wo),'[]') FROM public.delivery_balance b
 LEFT JOIN LATERAL (SELECT count(*) n,sum(v.pcs_linked) pcs,sum(v.total_amount) amount,sum(coalesce((SELECT sum(amount) FROM public.invoice_payments WHERE invoice_id=v.id),0)) paid FROM public.invoices v WHERE v.production_order_id=b.po OR (v.production_order_id IS NULL AND EXISTS(SELECT FROM public.work_orders w WHERE w.id=v.work_order_id AND w.source_order_id=b.po))) i ON true),
 'shipments',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',n.id,'number',n.number,'client',n.client,'date',n.ship_date,'bookedBy',n.booked_by,'dispatchedDate',n.dispatched_date,'carrier',n.carrier,'tracking',n.tracking,
 'logistics',(SELECT jsonb_build_object('number',l.number,'reference',l.reference,'amount',l.amount,'date',l.bill_date) FROM public.delivery_logistics l WHERE l.note_id=n.id),'sender',coalesce(n.sender,'Konveksi Livou'),'address',coalesce(n.address,public.delivery_client_address(n.client)),'receiver',n.receiver,'receivedDate',n.received_date,'lines',(SELECT jsonb_agg(jsonb_build_object('woId',wo_id,'orderId',order_id,'code',code,'product',product,'color',color,'size',size,'qty',qty,'note',note) ORDER BY order_id,wo_id) FROM public.delivery_items WHERE note_id=n.id)) ORDER BY n.created_at DESC,n.id),'[]') FROM public.delivery_notes n));
END $function$
;
CREATE OR REPLACE FUNCTION public.production_lifecycle_states()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 PERFORM public.dashboard_access_require('production-monitoring',false); PERFORM public.sampling_require_role(false);
 RETURN (WITH ready AS (SELECT po FROM public.delivery_balance WHERE available>0 OR sent>0 OR reserved>0 GROUP BY po)
 SELECT coalesce(jsonb_object_agg(o.id,CASE WHEN cl.order_id IS NOT NULL OR o.lifecycle_stage='COMPLETED' THEN 'COMPLETED' WHEN r.po IS NOT NULL THEN 'DELIVERY' ELSE o.lifecycle_stage END),'{}'::jsonb)
 FROM public.production_orders o LEFT JOIN ready r ON r.po=o.id LEFT JOIN public.delivery_closures cl ON cl.order_id=o.id WHERE o.lifecycle_stage IS NOT NULL OR r.po IS NOT NULL OR cl.order_id IS NOT NULL);
END $function$
;
CREATE OR REPLACE FUNCTION public.delivery_receive(p_id uuid, p_receiver text, p_date date, p_photo text, p_signature text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor_id uuid:=public.delivery_actor(true); n public.delivery_notes;
BEGIN
 SELECT * INTO n FROM public.delivery_notes WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR coalesce(length(trim(p_receiver)),0) NOT BETWEEN 1 AND 160 OR p_date IS NULL OR n.dispatched_date IS NULL OR p_date<n.dispatched_date OR p_date>(now() AT TIME ZONE 'Asia/Jakarta')::date THEN RAISE EXCEPTION 'DELIVERY_RECEIPT'; END IF;
 IF n.received_date IS NOT NULL THEN
  IF (n.receiver,n.received_date,n.photo,n.signature,n.confirmed_by) IS NOT DISTINCT FROM (trim(p_receiver),p_date,p_photo,p_signature,actor_id) THEN RETURN true; END IF;
  RAISE EXCEPTION 'DELIVERY_CONFLICT'; END IF;
 PERFORM public.register_check_file(p_photo,3145728,false); PERFORM public.register_check_file(p_signature,3145728,false);
 UPDATE public.delivery_notes SET receiver=trim(p_receiver),received_date=p_date,photo=p_photo,signature=p_signature,confirmed_by=actor_id,confirmed_at=clock_timestamp() WHERE id=p_id;
 RETURN true;
END $function$
;
CREATE OR REPLACE FUNCTION public.delivery_close(p_order text, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor_id uuid:=public.delivery_actor(true); memo text:=nullif(trim(p_reason),''); rec jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=actor_id AND role='owner') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF length(memo)>1000 THEN RAISE EXCEPTION 'DELIVERY_INVALID'; END IF;
 PERFORM FROM public.production_orders WHERE id=p_order FOR UPDATE;
 PERFORM FROM public.work_orders WHERE source_order_id=p_order ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT FROM public.delivery_closures WHERE order_id=p_order AND actor=actor_id AND reason IS NOT DISTINCT FROM memo) THEN RETURN true; END IF;
 IF NOT EXISTS(SELECT FROM public.delivery_balance WHERE po=p_order AND sent>0) OR EXISTS(SELECT FROM public.delivery_balance WHERE po=p_order AND (closed OR NOT sane OR NOT eligible OR f<>sent OR reserved<>0)) OR EXISTS(SELECT FROM public.production_order_variations v WHERE v.production_order_id=p_order AND NOT EXISTS(SELECT FROM public.work_orders w WHERE w.source_variation_id=v.id AND w.source_order_id=p_order)) THEN RAISE EXCEPTION 'DELIVERY_PENDING'; END IF;
 IF memo IS NULL AND EXISTS(SELECT FROM public.delivery_balance WHERE po=p_order AND (f<>plan OR c<>f OR s<>f OR (NOT no_buttons AND k<>f))) THEN RAISE EXCEPTION 'DELIVERY_REASON';END IF;
 SELECT jsonb_agg(to_jsonb(b)) INTO rec FROM public.delivery_balance b WHERE po=p_order;
 INSERT INTO public.delivery_closures(order_id,actor,reason,snapshot) VALUES(p_order,actor_id,memo,rec);
 RETURN true;
END $function$
;
CREATE FUNCTION public.delivery_logistics_attach(p_id uuid,p_invoice jsonb) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a uuid:=public.delivery_actor(true); n public.delivery_notes; prior public.delivery_logistics;
 ref text:=trim(p_invoice->>'reference'); value_text text:=p_invoice->>'amount'; proof text:=p_invoice->>'data';
BEGIN
 SELECT * INTO n FROM public.delivery_notes WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR n.booked_by IS DISTINCT FROM 'KONVEKSI' OR n.dispatched_date IS NULL OR coalesce(length(ref),0) NOT BETWEEN 1 AND 150 OR coalesce(value_text,'') !~ '^[1-9][0-9]{0,14}$' OR jsonb_typeof(p_invoice->'amount') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'DELIVERY_INVOICE';END IF;
 PERFORM public.register_check_file(proof,3145728,true);
 SELECT * INTO prior FROM public.delivery_logistics WHERE note_id=p_id;
 IF FOUND THEN
  IF (prior.reference,prior.amount,prior.attachment) IS NOT DISTINCT FROM (ref,value_text::bigint,proof) THEN RETURN true; END IF;
  RAISE EXCEPTION 'DELIVERY_CONFLICT';
 END IF;
 INSERT INTO public.delivery_logistics(note_id,number,reference,amount,attachment,actor)
 VALUES(p_id,'INV-LOG/'||substr(n.number,4),ref,value_text::bigint,proof,a);
 RETURN true;
END $$;
CREATE FUNCTION public.delivery_dispatch(p_id uuid,p_booking text,p_date date,p_carrier text,p_tracking text,p_invoice jsonb) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a uuid:=public.delivery_actor(true); n public.delivery_notes; company text:=trim(p_carrier); waybill text:=nullif(trim(p_tracking),'');
BEGIN
 SELECT * INTO n FROM public.delivery_notes WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR coalesce(p_booking,'') NOT IN ('KONVEKSI','CLIENT') OR (n.booked_by IS NOT NULL AND n.booked_by<>p_booking) OR p_date IS NULL OR p_date<n.ship_date OR p_date>(now() AT TIME ZONE 'Asia/Jakarta')::date OR coalesce(length(company),0) NOT BETWEEN 1 AND 160 OR length(waybill)>160 THEN RAISE EXCEPTION 'DELIVERY_TRANSPORT'; END IF;
 IF p_booking='CLIENT' AND p_invoice IS NOT NULL THEN RAISE EXCEPTION 'DELIVERY_INVOICE'; END IF;
 IF n.dispatched_date IS NULL THEN
  UPDATE public.delivery_notes SET booked_by=p_booking,dispatched_date=p_date,dispatched_at=clock_timestamp(),dispatched_by=a,carrier=company,tracking=waybill WHERE id=p_id;
 ELSIF (n.booked_by,n.dispatched_date,n.carrier,n.tracking,n.dispatched_by) IS DISTINCT FROM (p_booking,p_date,company,waybill,a) THEN RAISE EXCEPTION 'DELIVERY_CONFLICT'; END IF;
 IF p_invoice IS NOT NULL THEN PERFORM public.delivery_logistics_attach(p_id,p_invoice); END IF;
 RETURN true;
END $$;
CREATE FUNCTION public.delivery_logistics_file(p_id uuid) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.delivery_actor(false);
 RETURN (SELECT attachment FROM public.delivery_logistics WHERE note_id=p_id);
END $$;
REVOKE ALL ON FUNCTION public.delivery_logistics_attach(uuid,jsonb),public.delivery_dispatch(uuid,text,date,text,text,jsonb),public.delivery_logistics_file(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.delivery_logistics_attach(uuid,jsonb),public.delivery_dispatch(uuid,text,date,text,text,jsonb),public.delivery_logistics_file(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
