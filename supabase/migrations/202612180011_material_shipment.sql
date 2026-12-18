-- Request shipment is an optional pair, never a receipt or a change of BOM unit.
-- Extend only the row allow-list and validator. Keep installed stage guards and ACLs.
do $migration$
declare
  definition text := pg_get_functiondef('public.production_material_sourcing_save(jsonb)'::regprocedure);
  keys text := $key$'qtyPerPiece','providedBy','unitPrice'$key$;
  anchor text := 'IF (v_row->>''materialId'') = ANY(v_seen)';
begin
  if strpos(definition, 'INVALID_INPUT: shipment') > 0 then return; end if;
  if strpos(definition, keys) = 0 or strpos(definition, anchor) = 0 then
    raise exception 'Unexpected production_material_sourcing_save definition';
  end if;
  definition := replace(definition, keys, keys || $key$,'shippedQty','shippedUnit'$key$);
  execute replace(definition, anchor, $body$
    IF v_row ? 'shippedQty' OR v_row ? 'shippedUnit' THEN
      IF jsonb_typeof(v_row->'shippedQty') IS DISTINCT FROM 'number'
         OR (v_row->>'shippedQty')::numeric NOT BETWEEN 0 AND 9007199254740991
         OR jsonb_typeof(v_row->'shippedUnit') IS DISTINCT FROM 'string'
         OR (v_row->>'shippedUnit') !~ '[^[:space:]]'
         OR length(v_row->>'shippedUnit') > 50 THEN
        RAISE EXCEPTION 'INVALID_INPUT: shipment';
      END IF;
    END IF;
    $body$ || anchor);
end $migration$;
