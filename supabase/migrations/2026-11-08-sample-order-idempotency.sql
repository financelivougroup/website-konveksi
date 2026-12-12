-- Retry-safe creation for sample-backed orders, without changing legacy save signatures.
BEGIN;
CREATE TABLE public.sample_order_actions (
 actor_id uuid NOT NULL REFERENCES public.profiles(id),
 action_key uuid NOT NULL,
 input jsonb NOT NULL,
 order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE RESTRICT,
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(actor_id,action_key)
);
ALTER TABLE public.sample_order_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sample_order_actions FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.order_entry_save_sample_once(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid; key uuid; receipt public.sample_order_actions%ROWTYPE; detail jsonb;
BEGIN
 actor:=public.sampling_require_role(true);
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey','order','selection']);
 key:=public.sampling_uuid(p_input->'actionKey');
 PERFORM pg_advisory_xact_lock(hashtextextended('sample-order:'||actor::text||key::text,0));
 SELECT * INTO receipt FROM public.sample_order_actions WHERE actor_id=actor AND action_key=key;
 IF FOUND THEN
 IF receipt.input<>p_input THEN RAISE EXCEPTION 'ACTION_KEY_REUSED'; END IF;
 RETURN receipt.result;
 END IF;
 detail:=public.order_entry_save_with_sample(p_input-'actionKey');
 INSERT INTO public.sample_order_actions(actor_id,action_key,input,order_id,result)
 VALUES(actor,key,p_input,detail->>'id',detail);
 RETURN detail;
END $$;
CREATE FUNCTION public.order_entry_sample_action_get(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid; detail jsonb;
BEGIN
 actor:=public.sampling_require_role(false);
 PERFORM public.sampling_check_keys(p_input,ARRAY['actionKey']);
 SELECT result INTO detail FROM public.sample_order_actions
 WHERE actor_id=actor AND action_key=public.sampling_uuid(p_input->'actionKey');
 RETURN detail;
END $$;
REVOKE ALL ON FUNCTION public.order_entry_save_sample_once(jsonb),public.order_entry_sample_action_get(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.order_entry_save_sample_once(jsonb),public.order_entry_sample_action_get(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
