-- Opt-in sample-backed production. Legacy orders keep their existing behavior.
BEGIN;
ALTER TABLE public.production_orders ADD COLUMN sampling_bom_snapshot jsonb, ADD COLUMN preparation_revision integer NOT NULL DEFAULT 0, ADD COLUMN preparation_readiness jsonb, ADD COLUMN finalized_marker jsonb;
ALTER TABLE public.production_order_variations ADD COLUMN planned_quantity integer CHECK(planned_quantity>=0);
ALTER TABLE public.cutting_records ADD COLUMN planned_quantity integer CHECK(planned_quantity>=0), ADD COLUMN evidence_path text, ADD COLUMN execution_date date;
CREATE FUNCTION public.production_preparation_get(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE oid text; v jsonb;
BEGIN
 PERFORM public.sampling_require_role(false); PERFORM public.sampling_check_keys(p_input,ARRAY['orderId']); oid:=p_input->>'orderId';
 SELECT jsonb_build_object('orderId',p.id,'revision',p.preparation_revision,'snapshot',p.sampling_bom_snapshot,'readiness',p.preparation_readiness,'marker',p.finalized_marker,
 'plans',COALESCE((SELECT jsonb_agg(jsonb_build_object('variationId',v.id::text,'color',v.color,'size',v.size,'plannedQuantity',v.planned_quantity) ORDER BY v.sort_order) FROM public.production_order_variations v WHERE v.production_order_id=p.id),'[]'::jsonb)) INTO v
 FROM public.production_orders p WHERE p.id=oid;
 IF v IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF; RETURN v;
END $$;
CREATE FUNCTION public.order_entry_save_with_sample(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid; s public.sampling_requests%ROWTYPE; a public.sampling_attempts%ROWTYPE; b public.sampling_bom_revisions%ROWTYPE; detail jsonb; o jsonb; sel jsonb; existing public.production_orders%ROWTYPE; x jsonb; oid text; snap jsonb; name text;
BEGIN
 actor:=public.sampling_require_role(true); PERFORM public.sampling_check_keys(p_input,ARRAY['order','selection']); o:=p_input->'order'; sel:=p_input->'selection';
 PERFORM public.sampling_check_keys(o,ARRAY['id','productionCode','clientProductionCode','productId','product','brand','variations','components']);
 PERFORM public.sampling_check_keys(sel,ARRAY['clientId','requestId','attemptId','bomRevision']);
 SELECT * INTO s FROM public.sampling_requests WHERE id=public.sampling_uuid(sel->'requestId') FOR SHARE;
 IF NOT FOUND OR s.client_id::text IS DISTINCT FROM sel->>'clientId' OR s.stage<>'COMPLETED' OR s.active_attempt_id IS DISTINCT FROM public.sampling_uuid(sel->'attemptId') THEN RAISE EXCEPTION 'INELIGIBLE_SAMPLE'; END IF;
 SELECT * INTO a FROM public.sampling_attempts WHERE id=s.active_attempt_id AND request_id=s.id;
 SELECT * INTO b FROM public.sampling_bom_revisions WHERE attempt_id=a.id ORDER BY revision DESC LIMIT 1;
 IF a.decision->>'value' IS DISTINCT FROM 'APPROVED' OR a.stage<>'COMPLETED' OR b.confirmation IS NULL OR b.revision IS DISTINCT FROM public.sampling_int(sel->'bomRevision') THEN RAISE EXCEPTION 'INELIGIBLE_SAMPLE'; END IF;
 SELECT nama_client INTO name FROM public.register_client WHERE id=s.client_id;
 IF o->>'brand' IS DISTINCT FROM name OR o->>'product' IS DISTINCT FROM s.product THEN RAISE EXCEPTION 'SAMPLE_IDENTITY_MISMATCH'; END IF;
 oid:=o->>'id';
 IF oid IS NOT NULL THEN SELECT * INTO existing FROM public.production_orders WHERE id=oid FOR UPDATE;
 IF FOUND AND existing.sampling_bom_snapshot IS NOT NULL AND existing.sampling_bom_snapshot->'source' IS DISTINCT FROM sel THEN RAISE EXCEPTION 'SNAPSHOT_IMMUTABLE'; END IF; END IF;
 IF jsonb_typeof(o->'variations') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_INPUT: variations'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(o->'variations') LOOP
 IF public.sampling_int(x->'plannedQuantity')<1 THEN RAISE EXCEPTION 'INVALID_INPUT: positive planned quantity'; END IF;
 END LOOP;
 detail:=public.order_entry_save(oid,o->>'productionCode',o->>'clientProductionCode',o->>'productId',o->>'product',o->>'brand',o->'variations',o->'components',actor::text);
 oid:=detail->>'id';
 snap:=jsonb_build_object('source',sel,'sampleCode',s.sample_code,'requestRevision',s.revision,'lines',b.lines,'confirmation',b.confirmation);
 UPDATE public.production_orders SET sampling_bom_snapshot=COALESCE(sampling_bom_snapshot,snap) WHERE id=oid;
 UPDATE public.production_order_variations v SET planned_quantity=(x.value->>'plannedQuantity')::integer FROM jsonb_array_elements(o->'variations') x(value)
 WHERE v.production_order_id=oid AND lower(btrim(v.color))=lower(btrim(x.value->>'color')) AND lower(btrim(v.size))=lower(btrim(x.value->>'size'));
 RETURN public.order_entry_get(oid);
END $$;
CREATE FUNCTION public.production_preparation_ready(p_order_id text) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE r jsonb; m jsonb; k text; i jsonb; d text;
BEGIN
 SELECT preparation_readiness,finalized_marker INTO r,m FROM public.production_orders WHERE id=p_order_id;
 IF r IS NULL OR m IS NULL THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['fabric','material','marker'] LOOP
 i:=r->k; d:=i->>'date';
 IF i->'ready' IS DISTINCT FROM 'true'::jsonb OR COALESCE(btrim(i->>'picId'),'')='' OR COALESCE(btrim(i->>'evidenceRef'),'')='' OR d IS NULL OR d !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN false; END IF;
 IF to_char(d::date,'YYYY-MM-DD')<>d THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;
CREATE FUNCTION public.production_preparation_save(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid; p public.production_orders%ROWTYPE; m jsonb; r jsonb; x jsonb; q numeric; pcs numeric:=0; gross numeric; len numeric; width numeric; layers integer; allowance numeric; waste numeric; count_rows integer;
BEGIN
 actor:=public.sampling_require_role(true); PERFORM public.sampling_check_keys(p_input,ARRAY['orderId','expectedRevision','readiness','marker']);
 SELECT * INTO p FROM public.production_orders WHERE id=p_input->>'orderId' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 IF p.sampling_bom_snapshot IS NULL THEN RAISE EXCEPTION 'SAMPLE_BACKED_ORDER_REQUIRED'; END IF;
 IF p.preparation_revision<>public.sampling_int(p_input->'expectedRevision') THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF EXISTS(SELECT 1 FROM public.cutting_records c JOIN public.work_orders w ON w.id=c.work_order_id WHERE w.source_order_id=p.id) THEN RAISE EXCEPTION 'PREPARATION_LOCKED_BY_CUTTING'; END IF;
 r:=p_input->'readiness'; PERFORM public.sampling_check_keys(r,ARRAY['fabric','material','marker']);
 FOR x IN SELECT value FROM jsonb_each(r) LOOP
 PERFORM public.sampling_check_keys(x,ARRAY['ready','picId','date','evidenceRef']);
 IF jsonb_typeof(x->'ready') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT: readiness'; END IF;
 IF x->'ready'='true'::jsonb THEN
 IF jsonb_typeof(x->'picId') IS DISTINCT FROM 'string' OR btrim(x->>'picId')='' OR jsonb_typeof(x->'evidenceRef') IS DISTINCT FROM 'string' OR btrim(x->>'evidenceRef')='' OR (x->>'date') IS NULL OR (x->>'date') !~ '^\d{4}-\d{2}-\d{2}$' OR to_char((x->>'date')::date,'YYYY-MM-DD')<>x->>'date' THEN RAISE EXCEPTION 'INVALID_INPUT: readiness evidence'; END IF;
 END IF;
 END LOOP;
 m:=p_input->'marker';
 IF m='null'::jsonb THEN m:=NULL;
 ELSE
 PERFORM public.sampling_check_keys(m,ARRAY['lengthMetres','widthMetres','layers','allowanceMetres','wastePercent','composition']);
 IF jsonb_typeof(m->'lengthMetres') IS DISTINCT FROM 'number' OR jsonb_typeof(m->'widthMetres') IS DISTINCT FROM 'number' OR jsonb_typeof(m->'allowanceMetres') IS DISTINCT FROM 'number' OR jsonb_typeof(m->'wastePercent') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'INVALID_INPUT: marker numbers'; END IF;
 len:=(m->>'lengthMetres')::numeric; width:=(m->>'widthMetres')::numeric; layers:=public.sampling_int(m->'layers'); allowance:=(m->>'allowanceMetres')::numeric; waste:=(m->>'wastePercent')::numeric;
 IF len<=0 OR width<=0 OR layers<1 OR allowance<0 OR waste<0 OR waste>=100 OR len>1000000 OR width>1000000 OR allowance>1000000 THEN RAISE EXCEPTION 'INVALID_INPUT: marker range'; END IF;
 IF jsonb_typeof(m->'composition') IS DISTINCT FROM 'array' OR jsonb_array_length(m->'composition')<1 THEN RAISE EXCEPTION 'INVALID_INPUT: composition'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(m->'composition') LOOP
 PERFORM public.sampling_check_keys(x,ARRAY['variationId','piecesPerLayer']);
 q:=public.sampling_int(x->'piecesPerLayer'); IF q<1 THEN RAISE EXCEPTION 'INVALID_INPUT: pieces'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.production_order_variations v WHERE v.id=public.sampling_uuid(x->'variationId') AND v.production_order_id=p.id AND v.planned_quantity IS NOT NULL AND v.planned_quantity=q*layers) THEN RAISE EXCEPTION 'MARKER_PLAN_MISMATCH'; END IF;
 pcs:=pcs+q*layers;
 END LOOP;
 SELECT count(*) INTO count_rows FROM public.production_order_variations WHERE production_order_id=p.id;
 IF count_rows<>jsonb_array_length(m->'composition') OR count_rows<>(SELECT count(DISTINCT value->>'variationId') FROM jsonb_array_elements(m->'composition')) THEN RAISE EXCEPTION 'MARKER_COVERAGE_REQUIRED'; END IF;
 gross:=(len+allowance)*layers/(1-waste/100);
 IF pcs>9007199254740991 OR gross>9007199254740991 OR gross*width>9007199254740991 THEN RAISE EXCEPTION 'INVALID_INPUT: unsafe marker result'; END IF;
 m:=m||jsonb_build_object('grossLengthMetres',gross,'grossAreaSquareMetres',gross*width,'producedPieces',pcs,'metresPerPiece',gross/pcs,'finalizedBy',actor::text,'finalizedAt',clock_timestamp());
 END IF;
 IF r->'marker'->'ready'='true'::jsonb AND m IS NULL THEN RAISE EXCEPTION 'FINALIZED_MARKER_REQUIRED'; END IF;
 UPDATE public.production_orders SET preparation_readiness=r,finalized_marker=m,preparation_revision=preparation_revision+1 WHERE id=p.id;
 RETURN public.production_preparation_get(jsonb_build_object('orderId',p.id));
END $$;
CREATE FUNCTION public.cutting_preparation_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE oid text; sample jsonb; plan integer;
BEGIN
 SELECT w.source_order_id INTO oid FROM public.work_orders w WHERE w.id=NEW.work_order_id;
 SELECT sampling_bom_snapshot INTO sample FROM public.production_orders WHERE id=oid FOR UPDATE;
 IF sample IS NOT NULL THEN
 NEW.input_by:=public.sampling_require_role(false)::text;
 SELECT v.planned_quantity INTO plan FROM public.work_orders w JOIN public.production_order_variations v ON v.id=w.source_variation_id AND v.production_order_id=w.source_order_id WHERE w.id=NEW.work_order_id;
 IF NOT public.production_preparation_ready(oid) THEN RAISE EXCEPTION 'PREPARATION_NOT_READY'; END IF;
 IF NEW.total_cutting<=0 OR COALESCE(btrim(NEW.evidence_path),'')='' OR NEW.execution_date IS NULL OR COALESCE(btrim(NEW.input_by),'')='' OR plan IS NULL THEN RAISE EXCEPTION 'CUTTING_EVIDENCE_AND_ACTUAL_REQUIRED'; END IF;
 NEW.planned_quantity:=plan;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cutting_sample_preparation_guard BEFORE INSERT OR UPDATE ON public.cutting_records FOR EACH ROW EXECUTE FUNCTION public.cutting_preparation_guard();
-- Enforce integrity on legacy/direct write paths as well as the new RPC.
CREATE FUNCTION public.sample_order_integrity_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
 IF current_user NOT IN ('postgres','service_role') AND (NEW.sampling_bom_snapshot IS NOT NULL OR NEW.preparation_readiness IS NOT NULL OR NEW.finalized_marker IS NOT NULL OR NEW.preparation_revision<>0) THEN RAISE EXCEPTION 'PROTECTED_PREPARATION_FIELDS'; END IF;
 ELSE
 IF current_user NOT IN ('postgres','service_role') AND (NEW.sampling_bom_snapshot IS DISTINCT FROM OLD.sampling_bom_snapshot OR NEW.preparation_readiness IS DISTINCT FROM OLD.preparation_readiness OR NEW.finalized_marker IS DISTINCT FROM OLD.finalized_marker OR NEW.preparation_revision IS DISTINCT FROM OLD.preparation_revision) THEN RAISE EXCEPTION 'PROTECTED_PREPARATION_FIELDS'; END IF;
 IF OLD.sampling_bom_snapshot IS NOT NULL AND (NEW.sampling_bom_snapshot IS DISTINCT FROM OLD.sampling_bom_snapshot OR NEW.brand IS DISTINCT FROM OLD.brand OR NEW.product IS DISTINCT FROM OLD.product OR NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.product_note IS DISTINCT FROM OLD.product_note) THEN RAISE EXCEPTION 'SAMPLE_ORDER_IDENTITY_IMMUTABLE'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER sample_order_integrity BEFORE INSERT OR UPDATE ON public.production_orders FOR EACH ROW EXECUTE FUNCTION public.sample_order_integrity_guard();
CREATE FUNCTION public.sample_variation_integrity_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE oid text; sample jsonb;
BEGIN
 IF TG_OP='INSERT' THEN oid:=NEW.production_order_id; ELSE oid:=OLD.production_order_id; END IF;
 IF TG_OP='UPDATE' AND NEW.production_order_id IS DISTINCT FROM OLD.production_order_id THEN
 PERFORM id FROM public.production_orders WHERE id IN (OLD.production_order_id,NEW.production_order_id) ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.production_orders WHERE id IN (OLD.production_order_id,NEW.production_order_id) AND sampling_bom_snapshot IS NOT NULL) THEN RAISE EXCEPTION 'SAMPLE_VARIATIONS_IMMUTABLE'; END IF;
 END IF;
 SELECT sampling_bom_snapshot INTO sample FROM public.production_orders WHERE id=oid FOR UPDATE;
 IF sample IS NOT NULL THEN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'SAMPLE_VARIATIONS_IMMUTABLE'; END IF;
 IF NEW.production_order_id IS DISTINCT FROM OLD.production_order_id OR NEW.color IS DISTINCT FROM OLD.color OR NEW.size IS DISTINCT FROM OLD.size OR NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'SAMPLE_VARIATIONS_IMMUTABLE'; END IF;
 IF NEW.planned_quantity IS DISTINCT FROM OLD.planned_quantity THEN
 IF EXISTS(SELECT 1 FROM public.cutting_records c JOIN public.work_orders w ON w.id=c.work_order_id WHERE w.source_order_id=oid) THEN RAISE EXCEPTION 'PLAN_LOCKED_BY_CUTTING'; END IF;
 UPDATE public.production_orders SET preparation_readiness=NULL,finalized_marker=NULL,preparation_revision=preparation_revision+1 WHERE id=oid;
 END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER sample_variation_integrity BEFORE INSERT OR UPDATE OR DELETE ON public.production_order_variations FOR EACH ROW EXECUTE FUNCTION public.sample_variation_integrity_guard();
CREATE FUNCTION public.sample_execution_link_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE protected boolean;
BEGIN
 IF TG_TABLE_NAME='work_orders' THEN
 IF TG_OP='INSERT' THEN
 SELECT sampling_bom_snapshot IS NOT NULL INTO protected FROM public.production_orders WHERE id=NEW.source_order_id;
 ELSE
 SELECT sampling_bom_snapshot IS NOT NULL INTO protected FROM public.production_orders WHERE id=OLD.source_order_id;
 IF protected AND (TG_OP='DELETE' OR NEW.source_order_id IS DISTINCT FROM OLD.source_order_id OR NEW.source_variation_id IS DISTINCT FROM OLD.source_variation_id) THEN RAISE EXCEPTION 'SAMPLE_SOURCE_LINK_IMMUTABLE'; END IF;
 IF TG_OP<>'DELETE' THEN
 protected:=COALESCE(protected,false) OR EXISTS(SELECT 1 FROM public.production_orders WHERE id=NEW.source_order_id AND sampling_bom_snapshot IS NOT NULL);
 IF protected AND (NEW.source_order_id IS DISTINCT FROM OLD.source_order_id OR NEW.source_variation_id IS DISTINCT FROM OLD.source_variation_id) THEN RAISE EXCEPTION 'SAMPLE_SOURCE_LINK_IMMUTABLE'; END IF;
 END IF;
 END IF;
 IF TG_OP<>'DELETE' AND protected AND NOT EXISTS(SELECT 1 FROM public.production_order_variations WHERE id=NEW.source_variation_id AND production_order_id=NEW.source_order_id) THEN RAISE EXCEPTION 'SAMPLE_VARIATION_LINK_REQUIRED'; END IF;
 ELSE
 IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND NEW.work_order_id IS DISTINCT FROM OLD.work_order_id) THEN
 SELECT EXISTS(SELECT 1 FROM public.work_orders w JOIN public.production_orders p ON p.id=w.source_order_id WHERE w.id=OLD.work_order_id AND p.sampling_bom_snapshot IS NOT NULL) INTO protected;
 IF protected THEN RAISE EXCEPTION 'SAMPLE_CUTTING_HISTORY_IMMUTABLE'; END IF;
 END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER sample_work_order_link BEFORE INSERT OR UPDATE OR DELETE ON public.work_orders FOR EACH ROW EXECUTE FUNCTION public.sample_execution_link_guard();
CREATE TRIGGER sample_cutting_link BEFORE UPDATE OR DELETE ON public.cutting_records FOR EACH ROW EXECUTE FUNCTION public.sample_execution_link_guard();
REVOKE ALL ON FUNCTION public.sample_order_integrity_guard(),public.sample_variation_integrity_guard(),public.sample_execution_link_guard() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.production_preparation_ready(text),public.cutting_preparation_guard(),public.production_preparation_get(jsonb),public.production_preparation_save(jsonb),public.order_entry_save_with_sample(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.production_preparation_get(jsonb),public.production_preparation_save(jsonb),public.order_entry_save_with_sample(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
