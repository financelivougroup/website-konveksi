BEGIN;
SET LOCAL lock_timeout='3s';
ALTER TABLE public.delivery_notes ADD COLUMN address text, ALTER COLUMN packages DROP NOT NULL;
ALTER TABLE public.delivery_items ADD COLUMN note text NOT NULL DEFAULT '';
CREATE FUNCTION public.delivery_client_address(p_client text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN count(*)=1 THEN coalesce(max(trim(alamat)),'') ELSE '' END FROM public.register_client WHERE lower(trim(nama_client))=lower(trim(p_client));
$$;
REVOKE ALL ON FUNCTION public.delivery_client_address(text) FROM PUBLIC,anon,authenticated,service_role;
-- Historical upstream discrepancies still block closure/invoicing, not shipment of finished pieces.
SET LOCAL search_path=pg_catalog,public;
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
            d.sent,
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
             CROSS JOIN LATERAL ( SELECT COALESCE(sum(i.qty), 0::bigint) AS sent,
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
            WHEN NOT closed AND eligible THEN greatest(0::bigint,f-sent) ELSE 0::bigint END AS available FROM totals;
CREATE OR REPLACE FUNCTION public.delivery_create(p_input jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor_id uuid:=public.delivery_actor(true); sid uuid:=(p_input->>'id')::uuid; old public.delivery_notes; dt date:=(p_input->>'date')::date; today date:=(now() AT TIME ZONE 'Asia/Jakarta')::date; period_id text:=to_char(today,'YYYYMM'); seq bigint; num text; customer text; lines jsonb:=p_input->'lines';
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'DELIVERY_CONFLICT';END IF;
 IF sid IS NULL OR dt IS NULL OR NOT isfinite(dt) OR dt>today OR length(p_input->>'address')>1000 OR jsonb_typeof(lines) IS DISTINCT FROM 'array' OR jsonb_array_length(lines) NOT BETWEEN 1 AND 500 OR octet_length(p_input::text)>800000 THEN RAISE EXCEPTION 'DELIVERY_INVALID'; END IF;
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
 num:='SJ-'||period_id||'-'||lpad(seq::text,greatest(5,length(seq::text)),'0');
 INSERT INTO public.delivery_notes(id,number,client,ship_date,sender,address,actor,intent) VALUES(sid,num,customer,dt,'Konveksi Livou',coalesce(nullif(trim(p_input->>'address'),''),public.delivery_client_address(customer)),actor_id,p_input);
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
 'shipments',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',n.id,'number',n.number,'client',n.client,'date',n.ship_date,'sender',coalesce(n.sender,'Konveksi Livou'),'address',coalesce(n.address,public.delivery_client_address(n.client)),'receiver',n.receiver,'receivedDate',n.received_date,'lines',(SELECT jsonb_agg(jsonb_build_object('woId',wo_id,'orderId',order_id,'code',code,'product',product,'color',color,'size',size,'qty',qty,'note',note) ORDER BY order_id,wo_id) FROM public.delivery_items WHERE note_id=n.id)) ORDER BY n.created_at DESC,n.id),'[]') FROM public.delivery_notes n));
END $function$
;
NOTIFY pgrst,'reload schema';
COMMIT;
