-- One sourcing row per material keeps shipments and receipt identities stable.
-- sizeRates REPLACES the reference rate for consumption, never supplements it.
do $migration$
declare
  body text := pg_get_functiondef('public.production_material_sourcing_save(jsonb)'::regprocedure);
  anchor text := 'IF (v_row->>''materialId'') = ANY(v_seen)';
begin
  if position('sizeRates' in body) > 0 then return; end if;
  if position(anchor in body) = 0 or position('''shippedQty'',''shippedUnit''))' in body) = 0 then
    raise exception 'Unexpected material sourcing contract';
  end if;
  body := replace(body, $old$'shippedQty','shippedUnit'))$old$, $new$'shippedQty','shippedUnit','sizeRates'))$new$);
  body := replace(body, anchor, $check$
    IF v_row ? 'sizeRates' THEN
      IF jsonb_typeof(v_row->'sizeRates') <> 'array' THEN RAISE EXCEPTION 'INVALID_INPUT: sizeRates'; END IF;
      IF jsonb_array_length(v_row->'sizeRates') = 0 OR EXISTS (
        SELECT FROM jsonb_array_elements(v_row->'sizeRates') r
        WHERE jsonb_typeof(r) <> 'object' OR jsonb_typeof(r->'size') IS DISTINCT FROM 'string'
          OR btrim(r->>'size') = '' OR jsonb_typeof(r->'qtyPerPiece') IS DISTINCT FROM 'number'
      ) THEN RAISE EXCEPTION 'INVALID_INPUT: sizeRates'; END IF;
      IF EXISTS (
        SELECT FROM jsonb_array_elements(v_row->'sizeRates') r
        WHERE r - 'size' - 'qtyPerPiece' <> '{}'::jsonb
          OR (r->>'qtyPerPiece')::numeric <= 0 OR (r->>'qtyPerPiece')::numeric > 9007199254740991
          OR NOT EXISTS (SELECT FROM public.production_order_variations v
            WHERE v.production_order_id = v_order AND upper(btrim(v.size)) = upper(btrim(r->>'size')))
      ) OR EXISTS (
        SELECT FROM jsonb_array_elements(v_row->'sizeRates') r GROUP BY upper(btrim(r->>'size')) HAVING count(*) > 1
      ) THEN RAISE EXCEPTION 'INVALID_INPUT: sizeRates'; END IF;
    END IF;
    $check$ || anchor);
  execute body;
end $migration$;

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
    from plan, jsonb_array_elements(public.production_material_sourcing_get(p_id)->'rows') with ordinality s(m,ord)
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
