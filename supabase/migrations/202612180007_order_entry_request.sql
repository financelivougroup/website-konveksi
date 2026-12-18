-- Request is not a costing save. [] means leave pricing and Register Harga alone,
-- never zero them. Nonempty payloads still use the complete legacy price path.
-- Patch the installed local RPCs without replacing their ownership or grants.
do $migration$
declare
  f regprocedure;
  d text;
begin
  if not exists (select from pg_trigger where tgrelid='public.production_orders'::regclass
    and tgfoid='public.production_code_apply()'::regprocedure and tgenabled in ('O','A')
    and tgtype & 7 = 7) then raise exception 'Expected production code allocator'; end if;
  f := 'public.order_entry_save(text,text,text,text,text,text,jsonb,jsonb,text)'::regprocedure;
  d := pg_get_functiondef(f);
  if position('v_request_only' in d)=0 then
    if (select md5(prosrc) from pg_proc where oid=f) <> 'f3e4bbdaa4baf2d69c166a183a46a9b7' then
      raise exception 'Unexpected order_entry_save definition';
    end if;
    d := replace(d, 'v_order_id text;', $sql$v_order_id text;
  v_request_only boolean := p_components = '[]'::jsonb;$sql$);
    d := replace(d, 'jsonb_typeof(p_variations) <>', 'jsonb_typeof(p_variations) IS DISTINCT FROM');
    d := replace(d, 'jsonb_typeof(p_components) <>', 'jsonb_typeof(p_components) IS DISTINCT FROM');
    d := replace(d, 'IF v_component_count <> 8', 'IF NOT v_request_only AND (v_component_count <> 8');
    d := replace(d, 'OR v_component_total <= 0 THEN', 'OR v_component_total <= 0) THEN');
    -- The BEFORE INSERT trigger already mints the canonical code. The old second
    -- allocator also deleted tombstones and generated unrelated variation codes.
    d := replace(d, 'v_production_code := public.next_production_code(btrim(p_brand));',
      $sql$IF v_request_only THEN
      PERFORM public.sampling_require_role(true);
    END IF;
    v_production_code := btrim(p_production_code);$sql$);
    d := replace(d, $sql$      btrim(p_actor),
      v_now$sql$, $sql$      CASE WHEN v_request_only THEN auth.uid()::text ELSE btrim(p_actor) END,
      v_now$sql$);

    d := replace(d, 'status, created_by, created_at', 'status, created_by, created_at, lifecycle_stage');
    d := replace(d, $sql$      v_now
    );
  ELSE$sql$, $sql$      v_now, 'REQUEST'
    ) RETURNING product_note INTO v_production_code;
  ELSE$sql$);
    d := replace(d, 'IF v_structure_locked THEN', $sql$IF v_po.lifecycle_stage='REQUEST' AND v_po.status='DRAFT' AND
      (v_po.product IS DISTINCT FROM btrim(p_product) OR v_po.brand IS DISTINCT FROM btrim(p_brand)
       OR v_po.product_id IS DISTINCT FROM btrim(p_product_id)
       OR v_po.client_production_code IS DISTINCT FROM btrim(p_client_production_code)) THEN
      RAISE EXCEPTION 'SAMPLE_IDENTITY_MISMATCH' USING ERRCODE='22023';
    END IF;
    IF v_request_only THEN
      PERFORM public.sampling_require_role(true);
      IF v_structure_locked OR v_po.status IS DISTINCT FROM 'DRAFT'
         OR v_po.lifecycle_stage IS DISTINCT FROM 'REQUEST' THEN
        RAISE EXCEPTION 'ORDER_REQUEST_STAGE_REQUIRED' USING ERRCODE='22023';
      END IF;
    END IF;

    IF v_structure_locked THEN$sql$);
    -- Restored variation UUID column has no default.
    d := replace(d, 'production_order_id, color, size, quantity, variation_id, work_code,',
      'id, production_order_id, color, size, quantity, variation_id, work_code,');
    d := replace(d, $sql$SELECT
      v_order_id,
      btrim(x.color),$sql$, $sql$SELECT
      gen_random_uuid(), v_order_id,
      btrim(x.color),$sql$);
    d := replace(d, 'INSERT INTO public.production_order_prices (', $sql$IF v_request_only THEN
    -- Omitted plans are allowed here; REQUEST -> COSTING still requires every plan.
    IF EXISTS (SELECT FROM jsonb_array_elements(p_variations) j
      WHERE j->>'plannedQuantity' IS NOT NULL AND
        (jsonb_typeof(j->'plannedQuantity') <> 'number' OR j->>'plannedQuantity' !~ '^[1-9][0-9]*$')) THEN
      RAISE EXCEPTION 'INVALID_INPUT: positive planned quantity' USING ERRCODE='22023';
    END IF;
    UPDATE public.production_order_variations v SET planned_quantity=(j->>'plannedQuantity')::integer
      FROM jsonb_array_elements(p_variations) j
      WHERE v.production_order_id=v_order_id AND j ? 'plannedQuantity'
        AND lower(btrim(v.color))=lower(btrim(j->>'color')) AND lower(btrim(v.size))=lower(btrim(j->>'size'));
    RETURN public.order_entry_get(v_order_id);
  END IF;

  INSERT INTO public.production_order_prices ($sql$);
    if position('RETURNING product_note INTO v_production_code' in d)=0
       or position('gen_random_uuid(), v_order_id' in d)=0
       or position('ORDER_REQUEST_STAGE_REQUIRED' in d)=0 then raise exception 'Missing Request anchor'; end if;
    execute d;
  end if;

  f := 'public.order_entry_save_with_sample_inhouse(jsonb)'::regprocedure;
  d := pg_get_functiondef(f);
  if position('nullable Request plan' in d)=0 then
    if (select md5(prosrc) from pg_proc where oid=f) <> '656824fda4d4037a715dccc1db2aa5dd' then
      raise exception 'Unexpected inhouse wrapper';
    end if;
    d := replace(d, $sql$IF public.sampling_int(x->'plannedQuantity')<1 THEN$sql$,
      $sql$-- nullable Request plan; the base RPC guards stage and validates provided quantities
 IF o->'components'='[]'::jsonb AND x->>'plannedQuantity' IS NULL THEN CONTINUE; END IF;
 IF public.sampling_int(x->'plannedQuantity')<1 THEN$sql$);
    d := replace(d, 'WHERE v.production_order_id=oid AND lower',
      $sql$WHERE v.production_order_id=oid AND x.value ? 'plannedQuantity' AND lower$sql$);
    execute d;
  end if;

  -- Explicit Request drafts only. Never reinterpret legacy imports or infer a
  -- selection by name: verify the exact saved attempt, revision and linked BOM.
  f := 'public.production_lifecycle_advance(jsonb)'::regprocedure;
  d := pg_get_functiondef(f);
  if position('REQUEST_SAMPLE_REQUIRED' in d)=0 then
    if (select md5(prosrc) from pg_proc where oid=f) <> 'cc511ec2ae6be4975a02b9b362b09298' then
      raise exception 'Unexpected lifecycle RPC';
    end if;
    d := replace(d, $sql$IF target = 'COSTING' THEN$sql$, $sql$IF target = 'COSTING' THEN
    IF order_row.lifecycle_stage = 'REQUEST' AND order_row.status = 'DRAFT' THEN
      IF order_row.sampling_bom_snapshot IS NULL THEN RAISE EXCEPTION 'REQUEST_SAMPLE_REQUIRED'; END IF;
      IF NOT EXISTS (
        SELECT FROM public.sampling_requests s
        JOIN public.register_client c ON c.id=s.client_id
        JOIN public.sampling_attempts a ON a.request_id=s.id AND a.id=s.active_attempt_id
        JOIN public.sampling_bom_revisions b ON b.attempt_id=a.id AND b.request_id=s.id
        WHERE s.id::text=order_row.sampling_bom_snapshot#>>'{source,requestId}'
          AND a.id::text=order_row.sampling_bom_snapshot#>>'{source,attemptId}'
          AND c.id::text=order_row.sampling_bom_snapshot#>>'{source,clientId}'
          AND b.revision::text=order_row.sampling_bom_snapshot#>>'{source,bomRevision}'
          AND c.nama_client=order_row.brand AND s.product=order_row.product
          AND s.stage='COMPLETED' AND a.stage='COMPLETED' AND a.decision->>'value'='APPROVED'
          AND b.confirmation IS NOT NULL AND b.confirmation=order_row.sampling_bom_snapshot->'confirmation'
          AND b.lines=order_row.sampling_bom_snapshot->'lines'
          AND NOT EXISTS (SELECT FROM public.sampling_bom_revisions newer
            WHERE newer.attempt_id=a.id AND newer.revision>b.revision)
      ) THEN RAISE EXCEPTION 'INELIGIBLE_SAMPLE'; END IF;
    END IF;$sql$);
    if position('REQUEST_SAMPLE_REQUIRED' in d)=0 then raise exception 'Missing Costing anchor'; end if;
    execute d;
  end if;

  -- Both initial save and reopening must retain the selected Pancake note.
  foreach f in array array['public.order_entry_get(text)'::regprocedure,'public.order_entry_list()'::regprocedure] loop
    d := pg_get_functiondef(f);
    if position('''clientProductionCode''' in d)=0 then
      if position($sql$'productionCode', po.product_note,$sql$ in d)=0 then raise exception 'Unexpected reader %',f; end if;
      execute replace(d, $sql$'productionCode', po.product_note,$sql$,
        $sql$'productionCode', po.product_note, 'clientProductionCode', po.client_production_code,$sql$);
    end if;
  end loop;
end $migration$;
