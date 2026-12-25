-- Keep measurable receipts even when accessories arrive in pieces or packs.
-- A roll without measured length is not convertible from the BOM requirement.
DO $patch$
DECLARE
  fn regprocedure := 'public.production_material_client_summary(text)'::regprocedure;
  body text := pg_get_functiondef(fn);
  old_guard text := 'v_has_receipt AND NOT v_unknown';
BEGIN
  IF strpos(body,'v_has_length boolean') > 0 THEN RETURN; END IF;
  IF strpos(body,'v_received numeric := 0;') = 0 OR strpos(body,'v_unknown := true;') = 0
     OR strpos(body,'v_received := v_received + v_m;') = 0
     OR strpos(body,'receivedM') = 0
     OR strpos(body,'THEN round(v_received, 2)') = 0
     OR (length(body)-length(replace(body,old_guard,''))) <> 2*length(old_guard)
  THEN RAISE EXCEPTION 'Unexpected Material Client summary'; END IF;
  body := replace(body,'v_received numeric := 0;', E'v_received numeric := 0;\n  v_has_length boolean := false;');
  body := replace(body,'v_received := v_received + v_m;', E'v_has_length := true;\n        v_received := v_received + v_m;');
  body := replace(body,'v_unknown := true;', $fragment$IF lower(v_unit) NOT IN ('pcs','pc','piece','pieces','pax','pack','packs','pak','set','lusin','dozen','unit','buah','box','pair','pasang')
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_order.material_sourcing) s
                      WHERE btrim(s->>'materialId') = btrim(r.v->>'material')
                        AND upper(btrim(s->>'category')) IN ('FABRIC','KAIN')) THEN
          v_unknown := true;
        END IF;$fragment$);
  body := replace(body,old_guard || ' THEN round(v_received, 2)', 'v_has_length THEN round(v_received, 2)');
  IF strpos(body,'v_has_length THEN round(v_received, 2)') = 0 THEN RAISE EXCEPTION 'Unexpected receipt expression'; END IF;
  body := replace(body,old_guard,'v_has_length AND NOT v_unknown');
  EXECUTE body;
END $patch$;
