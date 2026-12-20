-- Private order-scoped images. Only a confirmed receipt permits dashboard reads.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE public.receive_proof_parts(path text NOT NULL, idx int NOT NULL, part text NOT NULL, PRIMARY KEY(path,idx));
CREATE TABLE public.receive_proofs(path text PRIMARY KEY,order_id text NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
 actor_key text NOT NULL,mime text NOT NULL,parts int NOT NULL,body bytea,created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.receive_proof_parts ADD FOREIGN KEY(path) REFERENCES public.receive_proofs(path) ON DELETE CASCADE;
ALTER TABLE public.receive_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receive_proof_parts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.receive_proofs,public.receive_proof_parts FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.receive_proof_part(p_path text,p_token text,p_index integer,p_count integer,p_mime text,p_part text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o text:=split_part(p_path,'/',1); actor text; file public.receive_proofs; b bytea; n int;
BEGIN
 IF p_token IS NULL THEN
  actor:=public.production_require_write()::text;
  PERFORM public.dashboard_access_require('receive-barang',true);
 ELSE
  actor:=encode(sha256(convert_to(btrim(p_token),'UTF8')),'hex');
  IF NOT EXISTS(SELECT FROM public.receive_form_links WHERE order_id=o AND token_hash=actor AND revoked_at IS NULL) THEN RAISE insufficient_privilege; END IF;
 END IF;
 IF p_path IS NULL OR p_path !~ '^[A-Za-z0-9_-]+/[a-f0-9-]{36}[.](jpg|png|webp)$' OR p_mime IS DISTINCT FROM
  (CASE split_part(p_path,'.',2) WHEN 'jpg' THEN 'image/jpeg' WHEN 'png' THEN 'image/png' WHEN 'webp' THEN 'image/webp' END)
  OR p_count IS NULL OR p_count NOT BETWEEN 1 AND 70 OR p_index IS NULL OR p_index NOT BETWEEN 0 AND p_count-1
  OR coalesce(length(p_part),0) NOT BETWEEN 1 AND 400000 OR p_part !~ '^[A-Za-z0-9+/]+={0,2}$' THEN RAISE EXCEPTION 'INVALID_FILE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('receive_proof_quota',0));
 IF (SELECT coalesce(sum(length(body)),0) FROM public.receive_proofs) + (SELECT coalesce(sum(length(part)),0) FROM public.receive_proof_parts) + length(p_part) > 268435456 THEN RAISE EXCEPTION 'UPLOAD_LIMIT'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(o,0));
 IF NOT EXISTS(SELECT FROM public.production_orders WHERE id=o AND lifecycle_stage='RECEIVE') OR EXISTS(SELECT FROM public.receive_deliveries WHERE order_id=o AND payload->>'final'='true') THEN RAISE EXCEPTION 'STAGE_CHANGED'; END IF;
 IF p_index=0 THEN
  DELETE FROM public.receive_proofs r WHERE r.order_id=o AND r.created_at<now()-interval '1 day' AND NOT EXISTS(SELECT FROM public.receive_deliveries d,jsonb_array_elements(d.payload->'lines') l WHERE d.order_id=o AND l->>'photoPath'=r.path);
  IF (SELECT count(*) FROM public.receive_proofs r WHERE r.order_id=o AND NOT EXISTS(SELECT FROM public.receive_deliveries d,jsonb_array_elements(d.payload->'lines') l WHERE d.order_id=o AND l->>'photoPath'=r.path))>=200 THEN RAISE EXCEPTION 'UPLOAD_LIMIT'; END IF;
  INSERT INTO public.receive_proofs(path,order_id,actor_key,mime,parts) VALUES(p_path,o,actor,p_mime,p_count) ON CONFLICT DO NOTHING;
 END IF;
 SELECT * INTO file FROM public.receive_proofs WHERE path=p_path FOR UPDATE;
 IF NOT FOUND OR file.actor_key<>actor OR file.parts<>p_count OR file.mime<>p_mime THEN RAISE insufficient_privilege; END IF;
 IF file.body IS NOT NULL THEN RAISE EXCEPTION 'ALREADY_UPLOADED'; END IF;
 INSERT INTO public.receive_proof_parts VALUES(p_path,p_index,p_part) ON CONFLICT DO NOTHING;
 IF NOT FOUND AND NOT EXISTS (SELECT FROM public.receive_proof_parts WHERE path=p_path AND idx=p_index AND part=p_part) THEN RAISE EXCEPTION 'CHUNK_CONFLICT'; END IF;
 IF p_index=p_count-1 THEN
  SELECT count(*),decode(string_agg(part,'' ORDER BY idx),'base64') INTO n,b FROM public.receive_proof_parts WHERE path=p_path;
  IF n<>p_count OR length(b) NOT BETWEEN 12 AND 20971520 THEN RAISE EXCEPTION 'INVALID_FILE'; END IF;
  PERFORM public.register_check_file('data:'||p_mime||';base64,'||replace(encode(b,'base64'),chr(10),''),20971520,false);
  UPDATE public.receive_proofs SET body=b WHERE path=p_path;
  DELETE FROM public.receive_proof_parts WHERE path=p_path;
 END IF;
 RETURN true;
END $$;
CREATE FUNCTION public.receive_proof_read(p_path text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.sampling_require_role(false); PERFORM public.dashboard_access_require('receive-barang',false);
 RETURN (SELECT 'data:'||r.mime||';base64,'||replace(encode(r.body,'base64'),chr(10),'') FROM public.receive_proofs r WHERE r.path=p_path AND EXISTS(SELECT FROM public.receive_deliveries d,jsonb_array_elements(d.payload->'lines') l WHERE d.order_id=r.order_id AND l->>'photoPath'=r.path));
END $$;
REVOKE ALL ON FUNCTION public.receive_proof_part(text,text,int,int,text,text),public.receive_proof_read(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.receive_proof_part(text,text,int,int,text,text) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.receive_proof_read(text) TO authenticated;
-- Internal read is only reached from the validated receive API; keep dashboard sourcing gated.
CREATE OR REPLACE FUNCTION public.receive_internal_sourcing(p_order_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ DECLARE v_order public.production_orders%ROWTYPE; v_rows jsonb; BEGIN
 SELECT * INTO v_order FROM public.production_orders WHERE id = btrim(COALESCE(p_order_id,'')); IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF; IF v_order.material_sourcing IS NOT NULL AND jsonb_array_length(v_order.material_sourcing) > 0 THEN RETURN jsonb_build_object('orderId', v_order.id, 'rows', v_order.material_sourcing, 'saved', true); END IF; SELECT COALESCE(jsonb_agg(jsonb_build_object('materialId', COALESCE(line->>'materialId', line->>'id'), 'category', COALESCE(line->>'category',''), 'unit', COALESCE(line->>'unit',''), 'qtyPerPiece', COALESCE((line->>'quantity')::numeric, 0), 'providedBy', CASE WHEN COALESCE(line->>'category','') ILIKE '%fabric%' THEN 'CLIENT' ELSE 'KONVEKSI' END, 'unitPrice', NULL::numeric) ORDER BY ord), '[]'::jsonb) INTO v_rows FROM jsonb_array_elements(COALESCE(v_order.sampling_bom_snapshot->'lines','[]'::jsonb)) WITH ORDINALITY AS t(line, ord); RETURN jsonb_build_object('orderId', v_order.id, 'rows', v_rows, 'saved', false); END $function$
;
REVOKE ALL ON FUNCTION public.receive_internal_sourcing(text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.receive_progress(p_id text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  with plan as (
    select case when bool_and(coalesce(planned_quantity,0)>0) then sum(planned_quantity) end pcs
    from public.production_order_variations where production_order_id=p_id
  ), by_size as (
    select upper(btrim(size)) size,
      case when bool_and(coalesce(planned_quantity,0)>0) then sum(planned_quantity) end pcs
    from public.production_order_variations where production_order_id=p_id group by 1
  ), expected as (
    select ord, btrim(m->>'materialId') material,
      btrim(coalesce(m->>'shippedUnit',m->>'unit')) unit,
      m->>'unit' bom_unit,need.qty required,m->'shippedQty' shipped,
      coalesce(nullif((m->>'shippedQty')::numeric,0),case when coalesce(m->>'shippedUnit',m->>'unit')=m->>'unit' then need.qty end) target
    from plan, jsonb_array_elements(public.receive_internal_sourcing(p_id)->'rows') with ordinality s(m,ord)
    cross join lateral (
      select case when m ? 'sizeRates' then (
        select case when bool_and(b.pcs is not null) then sum(b.pcs * (r->>'qtyPerPiece')::numeric) end
        from jsonb_array_elements(m->'sizeRates') r left join by_size b on b.size=upper(btrim(r->>'size'))
      ) else (m->>'qtyPerPiece')::numeric * plan.pcs end qty
    ) need
    where m->>'providedBy'='CLIENT'
  ), actual as (
    select l->>'material' material,l->>'unit' unit,sum((l->>'qty')::numeric) received,
      (array_agg(l->>'photoPath' order by revision desc))[1] photo
    from public.receive_deliveries d, jsonb_array_elements(d.payload->'lines') l
    where d.order_id=p_id group by 1,2
  ), progress as (
    select e.*,coalesce(a.received,0) received,a.photo from expected e left join actual a using(material,unit)
  )
  select jsonb_build_object(
    'revision',coalesce((select max(revision) from public.receive_deliveries where order_id=p_id),0),
    'final',exists(select from public.receive_deliveries where order_id=p_id and payload->'final'='true'::jsonb),
    'complete',coalesce(bool_and(coalesce(target,0)>0 and received>=target),false),
    'materials',coalesce(jsonb_agg(jsonb_build_object('material',material,'unit',unit,'target',target,
      'required',required,'bomUnit',bom_unit,'shipped',shipped,'received',received,'remaining',case when target>0 then greatest(0,target-received) end,
      'photoPath',photo) order by ord),'[]'::jsonb)) from progress;
$function$
;
DO $patch$
DECLARE d text:=pg_get_functiondef('public.receive_form_public_save(text,jsonb)'::regprocedure);
 anchor text:='elsif to_regclass(''storage.objects'') is not null then';
BEGIN
 IF position(anchor in d)=0 THEN RAISE EXCEPTION 'unexpected save';END IF;
 EXECUTE replace(d,anchor,$new$elsif exists(select from public.receive_proofs r where r.path=proof and r.order_id=oid and r.body is not null and r.actor_key=coalesce(h,actor_id::text)) then found_photo:=true;
    elsif to_regclass('storage.objects') is not null then$new$);
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
