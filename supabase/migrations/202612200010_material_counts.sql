BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE public.material_counts(
 id uuid PRIMARY KEY, lot_id uuid NOT NULL REFERENCES public.material_lots(id), expected numeric NOT NULL CHECK(expected>=0),
 actual numeric NOT NULL CHECK(actual BETWEEN 0 AND 1000000000),reason text NOT NULL,creator uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED')),
 decided_by uuid,decided_at timestamptz, CHECK(decided_by IS NULL OR decided_by<>creator));
CREATE UNIQUE INDEX one_pending_count ON public.material_counts(lot_id) WHERE status='PENDING';
ALTER TABLE public.material_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.material_counts FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.material_count_stock(p_input jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a uuid:=auth.uid(); k uuid:=(p_input->>'id')::uuid; lid uuid:=(p_input->>'lotId')::uuid; before_qty numeric:=(p_input->>'expected')::numeric; after_qty numeric:=(p_input->>'actual')::numeric; memo text:=trim(p_input->>'reason'); current_qty numeric;
BEGIN
 PERFORM public.dashboard_access_require('register-material',true);
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=a AND role IN ('inventory','owner')) THEN RAISE insufficient_privilege; END IF;
 IF jsonb_typeof(p_input->'expected') IS DISTINCT FROM 'number' OR jsonb_typeof(p_input->'actual') IS DISTINCT FROM 'number' OR coalesce(length(memo),0) NOT BETWEEN 1 AND 1000 OR k IS NULL OR lid IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 SELECT on_hand INTO STRICT current_qty FROM public.material_lots WHERE id=lid FOR UPDATE;
 IF EXISTS(SELECT FROM public.material_counts WHERE id=k AND creator=a AND lot_id=lid AND expected=before_qty AND actual=after_qty AND reason=memo) THEN RETURN true;END IF;
 IF current_qty<>before_qty THEN RAISE EXCEPTION 'STALE_STOCK';END IF;
 INSERT INTO public.material_counts(id,lot_id,expected,actual,reason,creator) VALUES(k,lid,before_qty,after_qty,memo,a);
 RETURN true;
END $$;
CREATE FUNCTION public.material_decide_count(p_input jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a uuid:=auth.uid(); c public.material_counts; l public.material_lots; decision text; delta numeric;
BEGIN
 PERFORM public.dashboard_access_require('register-material',true);
 IF NOT EXISTS(SELECT FROM public.profiles WHERE id=a AND role='owner') THEN RAISE insufficient_privilege; END IF;
 IF jsonb_typeof(p_input->'approve') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 decision:=CASE WHEN (p_input->>'approve')::boolean THEN 'APPROVED' ELSE 'REJECTED' END;
 SELECT * INTO STRICT c FROM public.material_counts WHERE id=(p_input->>'id')::uuid FOR UPDATE;
 IF c.creator=a THEN RAISE insufficient_privilege;END IF;
 IF c.status=decision AND c.decided_by=a THEN RETURN true;END IF;
 IF c.status<>'PENDING' THEN RAISE EXCEPTION 'STALE_COUNT';END IF;
 IF decision='APPROVED' THEN
  SELECT * INTO STRICT l FROM public.material_lots WHERE id=c.lot_id FOR UPDATE;
  IF c.expected<>l.on_hand THEN RAISE EXCEPTION 'STALE_STOCK';END IF;
  IF c.actual<l.reserved THEN RAISE EXCEPTION 'INSUFFICIENT_STOCK';END IF;
  delta:=c.actual-c.expected;
  IF delta<>0 THEN
   UPDATE public.material_lots SET on_hand=c.actual WHERE id=l.id;
   INSERT INTO public.material_movements(action_key,lot_id,kind,qty,order_id,note,actor) VALUES(c.id,l.id,CASE WHEN delta>0 THEN 'ADJUST_IN' ELSE 'ADJUST_OUT' END,abs(delta),l.source_order,c.reason,a);
  END IF;
 END IF;
 UPDATE public.material_counts SET decided_by=a,decided_at=clock_timestamp(),status=decision WHERE id=c.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.material_count_stock(jsonb),public.material_decide_count(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.material_count_stock(jsonb),public.material_decide_count(jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.material_inventory_move(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor_id uuid:=auth.uid(); who text; k uuid:=(p_input->>'actionKey')::uuid; lid uuid:=(p_input->>'lotId')::uuid;
 kind_in text:=p_input->>'kind'; q numeric:=(p_input->>'quantity')::numeric; oid text:=nullif(trim(p_input->>'orderId'),''); memo text:=nullif(trim(p_input->>'note'),'');
 l public.material_lots; old public.material_movements; receipt jsonb;
BEGIN
 SELECT role INTO who FROM public.profiles WHERE id=actor_id;
 IF who IS NULL OR who NOT IN ('owner','inventory') THEN RAISE insufficient_privilege; END IF;
 PERFORM public.dashboard_access_require('register-material',true);
 IF k IS NULL OR lid IS NULL OR kind_in IS NULL OR jsonb_typeof(p_input->'quantity') IS DISTINCT FROM 'number' OR q<=0 OR q>1000000000 OR length(memo)>1000 OR p_input-array['actionKey','lotId','kind','quantity','orderId','note']<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF kind_in IN ('ADJUST_IN','ADJUST_OUT') THEN RAISE insufficient_privilege; END IF;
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
END $function$
;
CREATE OR REPLACE FUNCTION public.material_inventory_read(p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 PERFORM public.production_require_write(); PERFORM public.dashboard_access_require('register-material',false);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 OR p_offset IS NULL OR p_offset<0 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 RETURN jsonb_build_object('balances',(SELECT coalesce(jsonb_agg(jsonb_build_object('orderId',source_order,'lotId',id,'owner',owner_name,'material',material,'lot',lot,'unit',unit,'onHand',on_hand,'reserved',reserved,'available',on_hand-reserved,'wip',wip,'waste',waste,'consumed',consumed) ORDER BY owner_name,material,lot,id),'[]') FROM public.material_lots),
 'movements',(SELECT coalesce(jsonb_agg(jsonb_build_object('actionKey',action_key,'lotId',lot_id,'kind',kind,'quantity',qty,'orderId',order_id,'note',note,'at',at) ORDER BY at DESC,action_key DESC),'[]') FROM (SELECT * FROM public.material_movements ORDER BY at DESC,action_key DESC LIMIT p_limit OFFSET p_offset) m),
 'counts',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'lotId',lot_id,'expected',expected,'actual',actual,'reason',reason,'status',status,'mine',creator=auth.uid()) ORDER BY created_at DESC,id),'[]') FROM public.material_counts),
 'requirements',(WITH totals AS (SELECT source_order,material,unit,sum(consumed) actual,sum(waste) waste FROM public.material_lots GROUP BY 1,2,3)
 SELECT coalesce(jsonb_agg(jsonb_build_object('orderId',source_order,'material',material,'unit',unit,'required',CASE WHEN m->>'bomUnit'=unit THEN m->'required' END,'actual',actual,'waste',waste) ORDER BY source_order,material,unit),'[]') FROM totals LEFT JOIN LATERAL jsonb_array_elements(public.receive_progress(source_order)->'materials') m ON m->>'material'=material),
 'total',(SELECT count(*) FROM public.material_movements));
END $function$
;
NOTIFY pgrst,'reload schema';
COMMIT;
