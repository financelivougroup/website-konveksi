-- Apply atomically after delivery_client_handover, dashboard_access_leader,
-- owner_account_provisioning and access_role_title. No existing user is assigned.
ALTER TABLE public.dashboard_access_roles ADD COLUMN IF NOT EXISTS role_key text;
CREATE UNIQUE INDEX IF NOT EXISTS dashboard_role_key ON public.dashboard_access_roles(role_key);
DO $$
BEGIN
  PERFORM pg_advisory_xact_lock(612190001);
  IF EXISTS (SELECT FROM public.dashboard_access_roles WHERE lower(name)='gudang' AND role_key IS DISTINCT FROM 'gudang') THEN
    RAISE EXCEPTION 'GUDANG_NAME_IN_USE';
  END IF;
  INSERT INTO public.dashboard_access_roles(role_key,name,base,builtin,system_role,rules)
    VALUES ('gudang','Gudang','staff',true,false,'{"receive-barang":"edit","delivery":"edit"}')
    ON CONFLICT (role_key) DO NOTHING;
  IF NOT EXISTS (SELECT FROM public.dashboard_access_roles WHERE role_key='gudang' AND name='Gudang'
        AND builtin AND NOT system_role AND base='staff') THEN RAISE EXCEPTION 'INVALID_GUDANG'; END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.dashboard_access_roles'::regclass AND conname='gudang_scope') THEN
    ALTER TABLE public.dashboard_access_roles ADD CONSTRAINT gudang_scope CHECK (role_key IS DISTINCT FROM 'gudang' OR
      (builtin AND NOT system_role AND base='staff' AND name='Gudang'
       AND rules - ARRAY['receive-barang','delivery']='{}'::jsonb
       AND (rules->>'receive-barang' IN ('none','view','edit')) IS TRUE
       AND (rules->>'delivery' IN ('none','view','edit')) IS TRUE));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.is_gudang() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM public.dashboard_access_members m
    JOIN public.dashboard_access_roles r ON r.id=m.role_id AND r.base=m.base
    JOIN public.profiles p ON p.id=m.user_id AND p.role=m.base
    WHERE m.user_id=auth.uid() AND r.role_key='gudang' AND r.builtin AND NOT r.system_role AND r.base='staff')
$$;
REVOKE ALL ON FUNCTION public.is_gudang() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.is_gudang() TO authenticated;

-- This is an independent portal, not a union with Staff's dashboard permissions.
CREATE OR REPLACE FUNCTION public.dashboard_access_me() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('id',p.id,'role',p.role,'title',coalesce(assigned.name,initcap(p.role)),
    'isGudang',public.is_gudang(),'rules',CASE WHEN public.is_gudang() THEN
      (SELECT jsonb_object_agg(k,'none'::text) FROM jsonb_object_keys(public.dashboard_access_levels()) k) || assigned.rules
    ELSE coalesce((
      SELECT jsonb_object_agg(k,level) FROM (
        SELECT k, (array['none','view','edit','full'])[min(coalesce(
          array_position(array['none','view','edit','full'],v),1))] AS level
        FROM public.dashboard_access_roles r CROSS JOIN LATERAL jsonb_each_text(r.rules) e(k,v)
        WHERE p.role <> 'owner' AND r.base=p.role AND (r.system_role OR r.id=m.role_id)
        GROUP BY k
      ) effective
    ),'{}'::jsonb) END)
  FROM public.profiles p LEFT JOIN public.dashboard_access_members m ON m.user_id=p.id AND m.base=p.role
  LEFT JOIN public.dashboard_access_roles assigned ON assigned.id=m.role_id WHERE p.id=auth.uid()
$$;
CREATE OR REPLACE FUNCTION public.dashboard_access_require(p_module text,p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE a jsonb:=public.dashboard_access_me(); level text:=a->'rules'->>p_module;
BEGIN
  IF a IS NULL OR level='none' OR (p_write AND level='view') OR
     (a->'isGudang'='true' AND (p_module IN ('receive-barang','delivery') AND level IN ('view','edit')) IS NOT TRUE)
  THEN RAISE EXCEPTION 'DASHBOARD_ACCESS_DENIED' USING errcode='42501'; END IF;
END $$;

-- Only called from operational endpoints. Keep delivery_actor and production_require_write
-- unchanged for SJ creation/closure, legacy receipt override, costing and logistics.
CREATE OR REPLACE FUNCTION public.gudang_actor(module_name text, writing boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF public.is_gudang() THEN
    PERFORM public.dashboard_access_require(module_name,writing);
    RETURN auth.uid();
  END IF;
  IF module_name='delivery' THEN RETURN public.delivery_actor(writing); END IF;
  RETURN public.production_require_write();
END $$;
REVOKE ALL ON FUNCTION public.gudang_actor(text,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Explicit shipment projection. No tracking PO rows, invoice state, courier bills or raw intent.
CREATE OR REPLACE FUNCTION public.gudang_shipments() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('lines','[]'::jsonb,'shipments',coalesce(jsonb_agg(jsonb_build_object(
    'id',n.id,'number',n.number,'client',n.client,'date',n.ship_date,'bookedBy',n.booked_by,
    'dispatchedDate',n.dispatched_date,'carrier',n.carrier,'tracking',n.tracking,
    'hasHandover',n.handover_photo IS NOT NULL,'logistics',NULL,'sender',coalesce(n.sender,'Konveksi Livou'),
    'address',coalesce(n.address,public.delivery_client_address(n.client)),'receiver',n.receiver,'receivedDate',n.received_date,
    'receipts',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'date',r.received_date,'receiver',r.receiver,
       'lines',r.lines,'hasPhoto',r.photo IS NOT NULL,'hasSignature',r.signature IS NOT NULL)
       ORDER BY r.received_date DESC,r.created_at DESC),'[]'::jsonb) FROM public.delivery_receipts r WHERE r.note_id=n.id),
    'lines',(SELECT jsonb_agg(jsonb_build_object('woId',wo_id,'orderId',order_id,'code',code,'product',product,
       'color',color,'size',size,'qty',qty,'received',CASE WHEN n.received_date IS NOT NULL THEN qty ELSE received_qty END,
       'note',note) ORDER BY order_id,wo_id) FROM public.delivery_items WHERE note_id=n.id)
    ) ORDER BY n.created_at DESC,n.id),'[]'::jsonb)) FROM public.delivery_notes n
$$;
REVOKE ALL ON FUNCTION public.gudang_shipments() FROM PUBLIC,anon,authenticated,service_role;

-- Preserve installed bodies, overloads, ACLs, audit and lock paths. Abort on drift.
DO $patch$
DECLARE change record; d text;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('dashboard_access_admin()', $a$'builtin',system_role or builtin,$a$,
      $b$'builtin',system_role or builtin,'roleKey',role_key,$b$),
    ('provision_dashboard_account()', $a$'supervisor','leader')$a$, $b$'supervisor','leader','gudang')$b$),
    ('provision_dashboard_account()', $a$CASE WHEN b='leader' THEN 'supervisor' ELSE b END$a$,
      $b$CASE WHEN b='leader' THEN 'supervisor' WHEN b='gudang' THEN 'staff' ELSE b END$b$),
    ('provision_dashboard_account()', $a$IF b='leader' THEN$a$,
      $b$IF b='gudang' THEN
    -- Invalidate open membership drafts so a stale save cannot unassign this account.
    PERFORM pg_advisory_xact_lock(612190001);
    WITH assigned AS (UPDATE public.dashboard_access_roles SET revision=revision+1,updated_by=owner_id,updated_at=now()
      WHERE role_key='gudang' AND builtin AND base='staff' RETURNING id,base)
    INSERT INTO public.dashboard_access_members(user_id,role_id,base) SELECT NEW.id,id,base FROM assigned;
    IF NOT FOUND THEN RAISE EXCEPTION 'MISSING_GUDANG'; END IF;
  ELSIF b='leader' THEN$b$),
    ('delivery_read()', 'PERFORM public.delivery_actor(false);',
      $b$IF public.is_gudang() THEN
    PERFORM public.dashboard_access_require('delivery',false);
    RETURN public.gudang_shipments();
  END IF;
  PERFORM public.delivery_actor(false);$b$),
    ('delivery_dispatch(uuid,text,date,text,text,jsonb)', 'public.delivery_actor(true)',
      $b$public.gudang_actor('delivery',true)$b$),
    ('delivery_dispatch(uuid,text,date,text,text,jsonb)', 'SELECT * INTO n FROM public.delivery_notes',
      $b$IF public.is_gudang() AND p_invoice IS NOT NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO n FROM public.delivery_notes$b$),
    ('delivery_handover(uuid,date,text,text)', 'public.delivery_actor(true)', $b$public.gudang_actor('delivery',true)$b$),
    ('delivery_receive(uuid,text,date,text,text)', 'public.delivery_actor(true)', $b$public.gudang_actor('delivery',true)$b$),
    ('delivery_receive_partial(jsonb)', 'public.delivery_actor(true)', $b$public.gudang_actor('delivery',true)$b$),
    ('delivery_evidence(uuid,text)', 'public.delivery_actor(false)', $b$public.gudang_actor('delivery',false)$b$),
    ('delivery_receipt_evidence(uuid,text)', 'public.delivery_actor(false)', $b$public.gudang_actor('delivery',false)$b$),
    ('receive_stage_get(text)', $a$IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;$a$,
      $b$IF NOT FOUND OR (public.is_gudang() AND (o.lifecycle_stage IS DISTINCT FROM 'RECEIVE'
    OR public.receive_progress(o.id)->'materials'='[]'::jsonb)) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;$b$),
    ('receive_form_public_save(text,jsonb)', 'IF p_token IS NULL THEN',
      $b$IF public.is_gudang() AND p_token IS NOT NULL THEN RAISE insufficient_privilege; END IF;
  IF p_token IS NULL THEN$b$),
    ('receive_form_public_save(text,jsonb)', 'public.production_require_write()', $b$public.gudang_actor('receive-barang',true)$b$),
    ('receive_proof_part(text,text,integer,integer,text,text)', 'IF p_token IS NULL THEN',
      $b$IF public.is_gudang() AND p_token IS NOT NULL THEN RAISE insufficient_privilege; END IF;
  IF p_token IS NULL THEN$b$),
    ('receive_proof_part(text,text,integer,integer,text,text)', 'public.production_require_write()', $b$public.gudang_actor('receive-barang',true)$b$)
  ) AS patches(signature,anchor,replacement) LOOP
    d:=pg_get_functiondef(('public.'||change.signature)::regprocedure);
    IF strpos(d,change.replacement)>0 THEN CONTINUE; END IF;
    IF length(d)-length(replace(d,change.anchor,''))<>length(change.anchor) THEN
      RAISE EXCEPTION 'GUDANG_ANCHOR: %: %',change.signature,change.anchor;
    END IF;
    EXECUTE replace(d,change.anchor,change.replacement);
  END LOOP;
  IF strpos(pg_get_functiondef('public.delivery_dispatch(uuid,text,date,text,text,jsonb)'::regprocedure),'DELIVERY_PROOF')=0 THEN
    RAISE EXCEPTION 'MISSING_CLIENT_PROOF_GUARD';
  END IF;
END $patch$;

-- Local development proxy (not installed everywhere): only the receipt path, never
-- marker, remnants or accessories. Keep anonymous token forms independent.
DO $$
DECLARE f regprocedure:=to_regprocedure('public.production_local_photo(text,text,text)'); d text;
  old_gate text:=$a$if nullif(btrim(p_token),'') is null then perform public.dashboard_access_require('production-monitoring',p_data is not null); end if;$a$;
  new_gate text:=$a$if public.is_gudang() then
    perform public.dashboard_access_require('receive-barang',p_data is not null);
    if p_token is not null or split_part(p_path,'/',3)<>'' then raise insufficient_privilege; end if;
    if p_data is null and not exists(select from public.receive_deliveries e,jsonb_array_elements(e.payload->'lines') l
       where e.order_id=split_part(p_path,'/',1) and l->>'photoPath'=p_path) then raise insufficient_privilege; end if;
  elsif nullif(btrim(p_token),'') is null then perform public.dashboard_access_require('production-monitoring',p_data is not null); end if;$a$;
BEGIN
  IF f IS NULL THEN RETURN; END IF;
  d:=pg_get_functiondef(f);
  IF strpos(d,new_gate)>0 THEN RETURN; END IF;
  IF strpos(d,old_gate)=0 OR strpos(d,'else perform public.production_require_write();')=0 THEN RAISE EXCEPTION 'GUDANG_LOCAL_MEDIA_DRIFT'; END IF;
  EXECUTE replace(replace(d,old_gate,new_gate),'else perform public.production_require_write();',
    'elsif not public.is_gudang() then perform public.production_require_write();');
END $$;

-- Staff has older SECURITY DEFINER entry points without a module guard, including
-- personal rates/settlements and deletion previews. Preserve their signatures,
-- ACLs and bodies. SQL functions execute the assertion before their result query.
CREATE OR REPLACE FUNCTION public.gudang_deny_dashboard() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF public.is_gudang() THEN RAISE insufficient_privilege; END IF;
END $$;
REVOKE ALL ON FUNCTION public.gudang_deny_dashboard() FROM PUBLIC,anon,authenticated,service_role;
DO $legacy$
DECLARE f record; d text; patched text;
BEGIN
  FOR f IN SELECT p.oid,p.prosrc,l.lanname FROM pg_proc p JOIN pg_language l ON p.prolang=l.oid
    WHERE p.pronamespace='public'::regnamespace AND p.prosecdef AND p.prorettype<>'trigger'::regtype
    AND has_function_privilege('authenticated',p.oid,'EXECUTE')
    AND p.prosrc !~* 'dashboard_access_require'
    AND (p.proname ~ '^(kpi_|permanent_delete_|control_|staff_|target_|my_orang_)'
      OR p.proname IN ('my_staff_id','bulan_is_final','production_effective_stage','production_material_receipt_save',
       'receive_form_public_get','qr_product_scan_resolve','qr_public_scan','qr_public_tailor_scan','qr_public_scan_detail'))
    AND strpos(p.prosrc,'public.gudang_deny_dashboard()')=0
  LOOP
    d:=pg_get_functiondef(f.oid);
    IF f.lanname='sql' THEN
      patched:='SELECT public.gudang_deny_dashboard(); '||f.prosrc;
    ELSIF f.lanname='plpgsql' THEN
      patched:=regexp_replace(f.prosrc,'\mBEGIN\M','BEGIN PERFORM public.gudang_deny_dashboard();','i');
    ELSE RAISE EXCEPTION 'GUDANG_LEGACY_LANGUAGE %',f.oid::regprocedure; END IF;
    IF patched=f.prosrc OR strpos(d,f.prosrc)=0 THEN RAISE EXCEPTION 'GUDANG_LEGACY_DRIFT %',f.oid::regprocedure; END IF;
    EXECUTE replace(d,f.prosrc,patched);
  END LOOP;
END $legacy$;

-- Restrictive policies AND with the installed policies, including legacy grants
-- to all authenticated users. Require close_public_access first on production;
-- a schema exposing unprotected relations must not silently pass this migration.
DO $rls$
DECLARE t record;
BEGIN
  FOR t IN SELECT oid::regclass AS relation,relkind,relrowsecurity FROM pg_class
    WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p','v','m','f')
      AND has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
  LOOP
    IF NOT t.relrowsecurity OR t.relkind NOT IN ('r','p') THEN RAISE EXCEPTION 'GUDANG_UNPROTECTED %',t.relation; END IF;
    -- RLS cannot protect TRUNCATE or trigger creation; neither is a dashboard operation.
    EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON %s FROM authenticated',t.relation);
    IF has_table_privilege('authenticated',t.relation,'TRUNCATE,TRIGGER,REFERENCES') THEN
      RAISE EXCEPTION 'GUDANG_INHERITED_DDL %',t.relation;
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS gudang_boundary ON %s',t.relation);
    EXECUTE format('CREATE POLICY gudang_boundary ON %s AS RESTRICTIVE FOR ALL TO authenticated
      USING (NOT (SELECT public.is_gudang())) WITH CHECK (NOT (SELECT public.is_gudang()))',t.relation);
  END LOOP;
  DROP POLICY IF EXISTS gudang_boundary ON public.profiles;
  CREATE POLICY gudang_boundary ON public.profiles AS RESTRICTIVE FOR ALL TO authenticated
    USING (NOT (SELECT public.is_gudang()) OR id=(SELECT auth.uid())) WITH CHECK (NOT (SELECT public.is_gudang()));
END $rls$;
NOTIFY pgrst,'reload schema';
