-- Production only: absence of variationColor means every colour. Keep Sampling,
-- Request receipts, locks, existing grants and approval rules intact. Patch the
-- installed definitions so unrelated site-specific guards are never replaced.
do $migration$
declare
  fn regprocedure;
  body text;
  change record;
begin
  fn := 'public.production_material_sourcing_save(jsonb)'::regprocedure;
  body := pg_get_functiondef(fn);
  for change in select * from (values
      ($old$'shippedUnit','sizeRates'))$old$,
       $new$'shippedUnit','sizeRates','variationColor'))$new$, 1),
      ($old$IF v_row ? 'sizeRates' THEN$old$,
       $new$IF v_row ? 'variationColor' AND (
      jsonb_typeof(v_row->'variationColor') <> 'string' OR v_row->>'variationColor' !~ '[^[:space:]]'
      OR NOT EXISTS (SELECT FROM public.production_order_variations v
        WHERE v.production_order_id=v_order AND v.color=v_row->>'variationColor')
    ) THEN RAISE EXCEPTION 'INVALID_INPUT: variationColor'; END IF;
    IF v_row ? 'sizeRates' THEN$new$, 1),
      ($old$WHERE v.production_order_id = v_order AND upper(btrim(v.size))$old$,
       $new$WHERE v.production_order_id = v_order
              AND (NOT (v_row ? 'variationColor') OR v.color=v_row->>'variationColor')
              AND upper(btrim(v.size))$new$, 1)
  ) as edits(anchor, replacement, expected) loop
    if strpos(body,change.replacement)>0 then
      if array_length(string_to_array(body,change.replacement),1) <> change.expected+1 then
        raise exception 'Partial color patch in %', fn;
      end if;
      continue;
    end if;
    if array_length(string_to_array(body,change.anchor),1) <> change.expected+1 then
      raise exception 'Unexpected definition of % at %', fn, change.anchor;
    end if;
    body := replace(body,change.anchor,change.replacement);
  end loop;
  if body <> pg_get_functiondef(fn) then execute body; end if;

  fn := 'public.production_prepare_bom_save(jsonb)'::regprocedure;
  body := pg_get_functiondef(fn);
  for change in select * from (values
      ($old$line - 'sizeRates' - 'shippedQty'$old$,
       $new$line - 'variationColor' - 'sizeRates' - 'shippedQty'$new$, 1),
      ($old$sizes text[];$old$,
       $new$all_sizes text[];
  sizes text[];$new$, 1),
      ($old$into sizes from public.production_order_variations$old$,
       $new$into all_sizes from public.production_order_variations$new$, 1),
      ($old$if sizes is null$old$,
       $new$if all_sizes is null$new$, 1),
      ($old$if line ? 'sizeRates' then$old$,
       $new$sizes := all_sizes;
    if line ? 'variationColor' then
      select array_agg(distinct upper(btrim(size))) into sizes from public.production_order_variations
        where production_order_id=target and color=line->>'variationColor';
      if jsonb_typeof(line->'variationColor') <> 'string' or line->>'variationColor' !~ '[^[:space:]]'
        or sizes is null then raise exception 'INVALID_INPUT: variationColor'; end if;
    end if;
    if line ? 'sizeRates' then$new$, 1)
  ) as edits(anchor, replacement, expected) loop
    if strpos(body,change.replacement)>0 then
      if array_length(string_to_array(body,change.replacement),1) <> change.expected+1 then
        raise exception 'Partial color patch in %', fn;
      end if;
      continue;
    end if;
    if array_length(string_to_array(body,change.anchor),1) <> change.expected+1 then
      raise exception 'Unexpected definition of % at %', fn, change.anchor;
    end if;
    body := replace(body,change.anchor,change.replacement);
  end loop;
  if body <> pg_get_functiondef(fn) then execute body; end if;

  fn := 'public.production_lifecycle_advance(jsonb)'::regprocedure;
  body := pg_get_functiondef(fn);
  for change in select * from (values
      ($old$WHERE v.production_order_id=v_order AND NOT EXISTS ($old$,
       $new$WHERE v.production_order_id=v_order
             AND (NOT (m ? 'variationColor') OR v.color=m->>'variationColor') AND NOT EXISTS ($new$, 1),
      ($old$UPDATE public.production_orders SET lifecycle_stage = target WHERE id = v_order;$old$,
       $new$-- Plans may have changed since the last save. Check both directions for scoped rows.
  IF EXISTS (
    SELECT FROM jsonb_array_elements(coalesce(
      (SELECT materials FROM public.production_prepare_boms WHERE order_id=v_order AND target='CUTTING'),
      order_row.material_sourcing)) m
    WHERE m ? 'variationColor' AND (
      jsonb_typeof(m->'variationColor') <> 'string' OR m->>'variationColor' !~ '[^[:space:]]'
      OR NOT EXISTS (SELECT FROM public.production_order_variations v
        WHERE v.production_order_id=v_order AND v.color=m->>'variationColor')
      OR (m ? 'sizeRates' AND ARRAY(
        SELECT DISTINCT upper(btrim(v.size)) FROM public.production_order_variations v
        WHERE v.production_order_id=v_order AND v.color=m->>'variationColor' ORDER BY 1
      ) IS DISTINCT FROM ARRAY(
        SELECT upper(btrim(rate->>'size')) FROM jsonb_array_elements(m->'sizeRates') rate ORDER BY 1
      )))
  ) THEN
    IF target='CUTTING' THEN RAISE EXCEPTION 'PREPARE_MATERIALS_REQUIRED'; END IF;
    RAISE EXCEPTION 'REQUEST_MATERIALS_REQUIRED';
  END IF;
  UPDATE public.production_orders SET lifecycle_stage = target WHERE id = v_order;$new$, 1)
  ) as edits(anchor, replacement, expected) loop
    if strpos(body,change.replacement)>0 then
      if array_length(string_to_array(body,change.replacement),1) <> change.expected+1 then
        raise exception 'Partial color patch in %', fn;
      end if;
      continue;
    end if;
    if array_length(string_to_array(body,change.anchor),1) <> change.expected+1 then
      raise exception 'Unexpected definition of % at %', fn, change.anchor;
    end if;
    body := replace(body,change.anchor,change.replacement);
  end loop;
  if body <> pg_get_functiondef(fn) then execute body; end if;

  fn := 'public.receive_progress(text)'::regprocedure;
  body := pg_get_functiondef(fn);
  for change in select * from (values
      ($old$select case when m ? 'sizeRates' then (
        select case when bool_and(b.pcs is not null) then sum(b.pcs * (r->>'qtyPerPiece')::numeric) end
        from jsonb_array_elements(m->'sizeRates') r left join by_size b on b.size=upper(btrim(r->>'size'))
      ) else (m->>'qtyPerPiece')::numeric * plan.pcs end qty$old$,
       $new$select case when m ? 'variationColor' then (
        select case when bool_and(coalesce(v.planned_quantity,0)>0 and rate.qty is not null)
          and (not (m ? 'sizeRates') or count(distinct upper(btrim(v.size)))=jsonb_array_length(m->'sizeRates'))
          then sum(v.planned_quantity * rate.qty) end
        from public.production_order_variations v
        cross join lateral (select case when m ? 'sizeRates' then (
          select (r->>'qtyPerPiece')::numeric from jsonb_array_elements(m->'sizeRates') r
          where upper(btrim(r->>'size'))=upper(btrim(v.size))
        ) else (m->>'qtyPerPiece')::numeric end qty) rate
        where v.production_order_id=p_id and v.color=m->>'variationColor'
      ) when m ? 'sizeRates' then (
        select case when bool_and(b.pcs is not null) then sum(b.pcs * (r->>'qtyPerPiece')::numeric) end
        from jsonb_array_elements(m->'sizeRates') r left join by_size b on b.size=upper(btrim(r->>'size'))
      ) else (m->>'qtyPerPiece')::numeric * plan.pcs end qty$new$, 1),
      ($old$m->>'unit' bom_unit,need.qty required,$old$,
       $new$m->>'unit' bom_unit,need.qty required, (not (m ? 'variationColor') or need.qty is not null) valid_scope,$new$, 1),
      ($old$bool_and(coalesce(target,0)>0$old$,
       $new$bool_and(valid_scope and coalesce(target,0)>0$new$, 1)
  ) as edits(anchor, replacement, expected) loop
    if strpos(body,change.replacement)>0 then
      if array_length(string_to_array(body,change.replacement),1) <> change.expected+1 then
        raise exception 'Partial color patch in %', fn;
      end if;
      continue;
    end if;
    if array_length(string_to_array(body,change.anchor),1) <> change.expected+1 then
      raise exception 'Unexpected definition of % at %', fn, change.anchor;
    end if;
    body := replace(body,change.anchor,change.replacement);
  end loop;
  if body <> pg_get_functiondef(fn) then execute body; end if;

  fn := 'public.material_register_list()'::regprocedure;
  body := pg_get_functiondef(fn);
  for change in select * from (values
      ($old$WHERE v.production_order_id = o.id$old$,
       $new$WHERE v.production_order_id = o.id
                             AND (NOT (line ? 'variationColor') OR v.color=line->>'variationColor')$new$, 2),
      ($old$CASE WHEN jsonb_typeof(o.material_sourcing) = 'array'
             THEN o.material_sourcing ELSE '[]'::jsonb END$old$,
       $new$coalesce((SELECT b.materials FROM public.production_prepare_boms b WHERE b.order_id=o.id),
          CASE WHEN jsonb_typeof(o.material_sourcing) = 'array' THEN o.material_sourcing ELSE '[]'::jsonb END)$new$, 1)
  ) as edits(anchor, replacement, expected) loop
    if strpos(body,change.replacement)>0 then
      if array_length(string_to_array(body,change.replacement),1) <> change.expected+1 then
        raise exception 'Partial color patch in %', fn;
      end if;
      continue;
    end if;
    if array_length(string_to_array(body,change.anchor),1) <> change.expected+1 then
      raise exception 'Unexpected definition of % at %', fn, change.anchor;
    end if;
    body := replace(body,change.anchor,change.replacement);
  end loop;
  if body <> pg_get_functiondef(fn) then execute body; end if;

  notify pgrst, 'reload schema';
end $migration$;
