BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE public.material_lots(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), material text NOT NULL, owner_name text NOT NULL,
 lot text NOT NULL, unit text NOT NULL, source_order text, delivery uuid REFERENCES public.receive_deliveries(action_key),
 on_hand numeric NOT NULL DEFAULT 0, reserved numeric NOT NULL DEFAULT 0, wip numeric NOT NULL DEFAULT 0,
 waste numeric NOT NULL DEFAULT 0, consumed numeric NOT NULL DEFAULT 0,
 CHECK(on_hand>=reserved AND reserved>=0 AND wip>=0 AND waste>=0 AND consumed>=0),
 UNIQUE(delivery,material));
CREATE TABLE public.material_movements(
 action_key uuid PRIMARY KEY,lot_id uuid NOT NULL REFERENCES public.material_lots(id),kind text NOT NULL,
 qty numeric NOT NULL CHECK(qty>0 AND qty<=1000000000),order_id text,note text,actor uuid,at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX material_movements_recent ON public.material_movements(at DESC,action_key DESC);
CREATE INDEX material_movements_by_order ON public.material_movements(lot_id,order_id);
ALTER TABLE public.material_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.material_lots,public.material_movements FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.material_inventory_receive() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE line jsonb; lot_id uuid; brand_name text;
BEGIN
 SELECT brand INTO STRICT brand_name FROM public.production_orders WHERE id=NEW.order_id;
 IF nullif(trim(brand_name),'') IS NULL THEN RAISE EXCEPTION 'MISSING_OWNER';END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(NEW.payload->'lines') LOOP
  INSERT INTO public.material_lots(material,owner_name,lot,unit,source_order,delivery,on_hand)
   VALUES(line->>'material',brand_name,NEW.order_id||'/'||NEW.revision,line->>'unit',NEW.order_id,NEW.action_key,(line->>'qty')::numeric) RETURNING id INTO lot_id;
  INSERT INTO public.material_movements(action_key,lot_id,kind,qty,order_id,actor,note)
   VALUES(gen_random_uuid(),lot_id,'RECEIVE',(line->>'qty')::numeric,NEW.order_id,NEW.actor,NEW.payload->>'picId');
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.material_inventory_receive() FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 LOCK TABLE public.receive_deliveries IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS(SELECT FROM public.receive_deliveries) THEN RAISE EXCEPTION 'RECONCILE_EXISTING_RECEIPTS_FIRST'; END IF;
 CREATE TRIGGER material_inventory_receive AFTER INSERT ON public.receive_deliveries FOR EACH ROW EXECUTE FUNCTION public.material_inventory_receive();
END $$;
CREATE FUNCTION public.material_inventory_read(p_limit integer,p_offset integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.production_require_write(); PERFORM public.dashboard_access_require('register-material',false);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 OR p_offset IS NULL OR p_offset<0 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 RETURN jsonb_build_object('balances',(SELECT coalesce(jsonb_agg(jsonb_build_object('lotId',id,'owner',owner_name,'material',material,'lot',lot,'unit',unit,'onHand',on_hand,'reserved',reserved,'available',on_hand-reserved,'wip',wip,'waste',waste,'consumed',consumed) ORDER BY owner_name,material,lot,id),'[]') FROM public.material_lots),
 'movements',(SELECT coalesce(jsonb_agg(jsonb_build_object('actionKey',action_key,'lotId',lot_id,'kind',kind,'quantity',qty,'orderId',order_id,'note',note,'at',at) ORDER BY at DESC,action_key DESC),'[]') FROM (SELECT * FROM public.material_movements ORDER BY at DESC,action_key DESC LIMIT p_limit OFFSET p_offset) m),
 'total',(SELECT count(*) FROM public.material_movements));
END $$;
CREATE FUNCTION public.material_inventory_move(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor_id uuid:=auth.uid(); who text; k uuid:=(p_input->>'actionKey')::uuid; lid uuid:=(p_input->>'lotId')::uuid;
 kind_in text:=p_input->>'kind'; q numeric:=(p_input->>'quantity')::numeric; oid text:=nullif(trim(p_input->>'orderId'),''); memo text:=nullif(trim(p_input->>'note'),'');
 l public.material_lots; old public.material_movements; receipt jsonb;
BEGIN
 SELECT role INTO who FROM public.profiles WHERE id=actor_id;
 IF who IS NULL OR who NOT IN ('owner','inventory') THEN RAISE insufficient_privilege; END IF;
 PERFORM public.dashboard_access_require('register-material',true);
 IF k IS NULL OR lid IS NULL OR kind_in IS NULL OR jsonb_typeof(p_input->'quantity') IS DISTINCT FROM 'number' OR q<=0 OR q>1000000000 OR length(memo)>1000 OR p_input-array['actionKey','lotId','kind','quantity','orderId','note']<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF kind_in IN ('ADJUST_IN','ADJUST_OUT') AND who<>'owner' THEN RAISE insufficient_privilege; END IF;
 IF kind_in IN ('ADJUST_IN','ADJUST_OUT','WASTE','RETURN_CLIENT') AND memo IS NULL THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
 receipt:=jsonb_build_object('actionKey',k,'lotId',lid,'kind',kind_in);
 PERFORM pg_advisory_xact_lock(hashtextextended(k::text,1));
 SELECT * INTO old FROM public.material_movements WHERE action_key=k;
 IF FOUND THEN
  IF (old.actor,old.lot_id,old.kind,old.qty,old.order_id,old.note) IS DISTINCT FROM (actor_id,lid,kind_in,q,oid,memo) THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
  RETURN receipt;
 END IF;
 SELECT * INTO STRICT l FROM public.material_lots WHERE id=lid FOR UPDATE;
 IF kind_in IN ('RESERVE','RELEASE','ISSUE','RETURN','CONSUME','WASTE') THEN
  IF oid IS NULL OR l.source_order IS DISTINCT FROM oid OR NOT EXISTS(SELECT FROM public.production_orders WHERE id=oid AND brand=l.owner_name) THEN RAISE EXCEPTION 'ORDER_MISMATCH'; END IF;
 ELSIF oid IS NOT NULL AND oid IS DISTINCT FROM l.source_order THEN RAISE EXCEPTION 'ORDER_MISMATCH'; END IF;
 CASE kind_in
 WHEN 'RESERVE' THEN l.reserved:=l.reserved+q;
 WHEN 'RELEASE' THEN l.reserved:=l.reserved-q;
 WHEN 'ISSUE' THEN l.reserved:=l.reserved-least(q,l.reserved); l.on_hand:=l.on_hand-q; l.wip:=l.wip+q;
 WHEN 'RETURN' THEN l.wip:=l.wip-q; l.on_hand:=l.on_hand+q;
 WHEN 'WASTE' THEN l.wip:=l.wip-q; l.waste:=l.waste+q;
 WHEN 'CONSUME' THEN l.wip:=l.wip-q; l.consumed:=l.consumed+q;
 WHEN 'RETURN_CLIENT','ADJUST_OUT' THEN l.on_hand:=l.on_hand-q;
 WHEN 'ADJUST_IN' THEN l.on_hand:=l.on_hand+q;
 ELSE RAISE EXCEPTION 'INVALID_MOVEMENT'; END CASE;
 IF l.on_hand<l.reserved OR l.reserved<0 OR l.wip<0 THEN RAISE EXCEPTION 'INSUFFICIENT_STOCK' USING ERRCODE='23514';END IF;
 UPDATE public.material_lots SET on_hand=l.on_hand,reserved=l.reserved,wip=l.wip,waste=l.waste,consumed=l.consumed WHERE id=lid;
 INSERT INTO public.material_movements(action_key,lot_id,kind,qty,order_id,note,actor) VALUES(k,lid,kind_in,q,oid,memo,actor_id);
 RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION public.material_inventory_move(jsonb),public.material_inventory_read(integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.material_inventory_move(jsonb),public.material_inventory_read(integer,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
