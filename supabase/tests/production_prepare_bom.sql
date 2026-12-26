-- Local fixture: one sourced PREPARE with plans and Register Harga; no business rows are changed.
begin;
do $test$
declare
  target text; locked_id text; actor uuid; denied uuid; original jsonb; prices jsonb; result jsonb;
  payload jsonb; bad jsonb; rates jsonb;
begin
  select id into actor from profiles where role='owner' limit 1;
  select id into denied from profiles where role='staff' limit 1;
  select o.id,to_jsonb(o) into strict target,original from production_orders o
    where lifecycle_stage='PREPARE' and jsonb_array_length(material_sourcing)>1
    and exists(select from register_harga where production_order_id=o.id)
    and not exists(select from production_prepare_boms where order_id=o.id) limit 1;
  select id into strict locked_id from production_orders where lifecycle_stage='CUTTING' limit 1;
  select jsonb_agg(to_jsonb(h) order by h.id) into prices from register_harga h where production_order_id=target;
  select jsonb_agg(jsonb_build_object('size',sz,'qtyPerPiece',1.125)) into rates from
    (select distinct upper(btrim(size)) sz from production_order_variations where production_order_id=target) s;
  if actor is null or denied is null or rates is null then raise exception 'Missing fixture'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  result := production_prepare_bom_get(target);
  if result->'rows' is distinct from (select jsonb_agg(line-'unitPrice' order by n) from
    jsonb_array_elements(original->'material_sourcing') with ordinality s(line,n)) then raise exception 'Request mismatch'; end if;
  payload := jsonb_build_object('orderId',target,'revision',0,'rows',jsonb_set(result->'rows','{0}',
    (result#>'{rows,0}')-'shippedQty'-'shippedUnit'||jsonb_build_object('sizeRates',rates,'providedBy','KONVEKSI','unit','yard')));
  foreach bad in array array[jsonb_set(payload,'{rows,0,sizeRates}',rates-0),jsonb_set(payload,'{rows,0,qtyPerPiece}','0'),
    jsonb_set(payload,'{rows,0,unitPrice}','1'),jsonb_set(payload,'{rows,0,providedBy}','null'),jsonb_set(payload,'{rows}','[]')] loop
    begin perform production_prepare_bom_save(bad); raise exception 'accepted invalid payload';
    exception when sqlstate '22023' or raise_exception then if sqlerrm not like 'INVALID_INPUT%' then raise; end if; end;
  end loop;
  perform production_prepare_bom_save(payload);
  result := production_prepare_bom_get(target);
  if result->'rows' is distinct from payload->'rows' or result->>'revision'<>'1' then raise exception 'readback failed'; end if;
  begin perform production_prepare_bom_save(payload); raise exception 'stale accepted';
  exception when raise_exception then if sqlerrm<>'STALE_PREPARE_BOM' then raise; end if; end;
  payload := jsonb_set(jsonb_set(payload,'{revision}','1'),'{rows,1,qtyPerPiece}','2.125');
  perform production_prepare_bom_save(payload);
  if production_prepare_bom_get(target)->'rows' is distinct from payload->'rows' then raise exception 'second save failed'; end if;
  begin perform production_prepare_bom_save(jsonb_set(payload,'{orderId}',to_jsonb(locked_id))); raise exception 'locked accepted';
  exception when raise_exception then if sqlerrm<>'PREPARE_LOCKED' then raise; end if; end;
  begin perform 1 from production_prepare_boms; raise exception 'direct access'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',denied,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',denied::text,true);
  begin perform production_prepare_bom_save(payload); raise exception 'staff write'; exception when insufficient_privilege then null; end;
  reset role;
  set local role anon;
  begin perform production_prepare_bom_get(target); raise exception 'anon read'; exception when insufficient_privilege then null; end;
  begin perform production_prepare_bom_save(payload); raise exception 'anon write'; exception when insufficient_privilege then null; end;
  reset role;
  if original is distinct from (select to_jsonb(o) from production_orders o where o.id=target)
    or prices is distinct from (select jsonb_agg(to_jsonb(h) order by h.id) from register_harga h where production_order_id=target)
    then raise exception 'source or ACC changed'; end if;
end $test$;
select count(*) as verified_adjustments from public.production_prepare_boms where revision=2;
rollback;
