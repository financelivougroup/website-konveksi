-- Additional ceilings for authenticated dashboard requests, not new entitlements.
-- Requires dashboard_access + target_report_avatars. Keep original role checks, ACLs,
-- QR station restrictions and public token workflows. No membership/rule backfill.
-- Dashboard-only reports (stock-monitoring, profit-loss) reuse shared source tables.
-- These are not isolation boundaries for all derivatives, legacy views or public links.
create or replace function public.dashboard_access_levels() returns jsonb
language sql immutable set search_path=pg_catalog as $$
  select jsonb_object_agg(module, case when mutable then '["full","edit","view","none"]'::jsonb
    else '["full","none"]'::jsonb end)
  from (values
    ('production-monitoring',true),
    ('sampling',true),
    ('planning-produksi',true),
    ('target-jahit',true),
    ('master-product',true),
    ('register-material',true),
    ('register-harga',true),
    ('kategori-biaya',true),
    ('contact',true),
    ('invoicing',true),
    ('expense',true),
    ('complain-penalti',true),
    ('laporan-kinerja-produksi',true),
    ('pancake',false),
    ('stock-monitoring',false),
    ('profit-loss',false),
    ('receive-barang',false),
    ('qr-operator',false),
    ('laporan-target-jahit',false)
  ) as choices(module,mutable)
$$;
revoke all on function public.dashboard_access_levels() from public,anon,authenticated,service_role;

create or replace function public.dashboard_access_me() returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('id',p.id,'role',p.role,'rules',coalesce((
    select jsonb_object_agg(k,level) from (
      select k, (array['none','view','edit','full'])[min(coalesce(
        array_position(array['none','view','edit','full'],v),1))] as level
      from public.dashboard_access_roles r cross join lateral jsonb_each_text(r.rules) e(k,v)
      where p.role <> 'owner' and r.base=p.role and (r.system_role or r.id=m.role_id)
      group by k
    ) effective
  ),'{}'::jsonb))
  from public.profiles p left join public.dashboard_access_members m on m.user_id=p.id and m.base=p.role
  where p.id=auth.uid()
$$;

CREATE OR REPLACE FUNCTION public.dashboard_access_admin()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
  if public.is_owner() is not true then raise exception 'OWNER_ONLY' using errcode='42501'; end if;
  return jsonb_build_object('levels',public.dashboard_access_levels(),'roles', (select jsonb_agg(jsonb_build_object(
    'id',id,'name',name,'base',base,'system',system_role,'rules',rules,'revision',revision)
    order by system_role desc,name) from public.dashboard_access_roles),
    'users',(select jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'username',p.username,
      'base',p.role,'custom',m.role_id) order by p.display_name,p.username)
      from public.profiles p left join public.dashboard_access_members m on m.user_id=p.id and m.base=p.role));
end $function$
;

CREATE OR REPLACE FUNCTION public.dashboard_access_save(p_input jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  r public.dashboard_access_roles%rowtype;
  label text:=btrim(p_input->>'name');
  b text:=p_input->>'base';
  ruleset jsonb:=p_input->'rules';
  members uuid[];
begin
  if public.is_owner() is not true then raise exception 'OWNER_ONLY' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(612190001);
  if jsonb_typeof(p_input) is distinct from 'object'
     or not p_input ?& array['id','revision','base','name','rules','members']
     or p_input - array['id','revision','base','name','rules','members'] <> '{}'
     or jsonb_typeof(p_input->'name') <> 'string' or length(label) not between 1 and 50
     or lower(label)='owner' or b is null or b not in ('finance','inventory','supervisor','staff')
     or jsonb_typeof(ruleset) <> 'object' or jsonb_typeof(p_input->'members') <> 'array'
     or jsonb_typeof(p_input->'revision') <> 'number' then raise exception 'INVALID_ROLE'; end if;
  if exists(select from jsonb_each(ruleset) e
    where jsonb_typeof(value)<>'string'
      or (public.dashboard_access_levels()->e.key ? (value #>> '{}')) is not true)
    then raise exception 'INVALID_PERMISSION'; end if;
  members:=array(select jsonb_array_elements_text(p_input->'members')::uuid);
  if p_input->'id'='null' then
    if p_input->'revision'<>'0' then raise exception 'STALE_ROLE'; end if;
    insert into public.dashboard_access_roles(name,base,rules,updated_by) values(label,b,ruleset,auth.uid()) returning * into r;
  else
    select * into r from public.dashboard_access_roles where id=(p_input->>'id')::uuid for update;
    if not found or r.base<>b or to_jsonb(r.revision)<>p_input->'revision' then raise exception 'STALE_ROLE'; end if;
    if r.system_role and (label<>r.name or cardinality(members)>0) then raise exception 'SYSTEM_ROLE'; end if;
    update public.dashboard_access_roles set name=label,rules=ruleset,revision=revision+1,updated_by=auth.uid(),updated_at=now() where id=r.id;
  end if;
  if not r.system_role then
    perform 1 from public.profiles where id=any(members) and role=b for share;
    if (select count(*) from public.profiles where id=any(members) and role=b)<>cardinality(members)
      or exists(select from public.dashboard_access_members where user_id=any(members) and role_id<>r.id and base=b)
      then raise exception 'INVALID_MEMBER'; end if;
    delete from public.dashboard_access_members where role_id=r.id or user_id=any(members);
    insert into public.dashboard_access_members(user_id,role_id,base) select u,r.id,b from unnest(members) u;
  end if;
  return r.id;
end $function$
;

-- Boolean guard remains in place on prior read/write RPCs. Deletion needs full.
create or replace function public.dashboard_access_require_full(p_module text) returns void
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare a jsonb:=public.dashboard_access_me();
begin
  if a is null or not (public.dashboard_access_levels() ? p_module)
     or coalesce(a->'rules'->>p_module,'full') <> 'full' then
    raise exception 'DASHBOARD_ACCESS_DENIED' using errcode='42501';
  end if;
end $$;
revoke all on function public.dashboard_access_require_full(text) from public,anon,authenticated,service_role;

-- One mapping for direct access and permanent-delete graphs. Never accept a client module alias.
create or replace function public.dashboard_access_tables() returns table(module text,relation_name text)
language sql immutable set search_path=pg_catalog as $$
  select m,unnest(string_to_array(names,' ')) from (values
    ('production-monitoring','production_orders production_order_variations production_order_prices production_order_price_components production_discussions work_orders cutting_records sewing_records kancing_records finishing_records production_code_sequence raw_product_monitoring master_imports'),
    ('sampling','sampling_requests sampling_attempts sampling_action_receipts sampling_deletion_receipts sampling_bom_revisions sampling_media_objects sampling_invoices sampling_invoice_items sample_order_actions'),
    ('planning-produksi','planning_produksi'),
    ('target-jahit','target_jahit target_jahit_detail selesai_jahit staff_benefit_payments'),
    ('master-product','master_products'),
    ('register-material','material_catalog'),
    ('register-harga','register_harga'),
    ('kategori-biaya','expense_categories'),
    ('contact','register_client register_penjahit vendors'),
    ('invoicing','invoices invoice_payment_files invoice_payments payments'),
    ('expense','expense_entries'),
    ('complain-penalti','complain_penalti complain_files'),
    ('laporan-kinerja-produksi','daftar_libur bulan_status kpi_price_versions kpi_price_baselines kpi_final_snapshots kpi_audit target_biaya'),
    ('pancake','pancake_products pancake_stock_items pancake_variations pancake_purchases pancake_sync_state')
  ) t(m,names)
$$;
revoke all on function public.dashboard_access_tables() from public,anon,authenticated,service_role;

create or replace function public.dashboard_access_table_guard(p_table text,p_delete boolean) returns void
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare m text;
begin
  select module into strict m from public.dashboard_access_tables() where relation_name=p_table;
  if p_delete then perform public.dashboard_access_require_full(m);
  else perform public.dashboard_access_require(m,false); end if;
end $$;
revoke all on function public.dashboard_access_table_guard(text,boolean) from public,anon,authenticated,service_role;

-- Existing RLS: add restrictive policies only. On legacy tables without RLS, preserve
-- authenticated ACL scope via a baseline policy, then intersect with the ceiling.
-- No anon baseline for internal tables. service_role bypasses RLS on this stack.
-- Preserve the existing QR projection writer policies; do not modify grants.
do $rls$
declare t record; target regclass; level_sql text; can_read text; can_write text; can_delete text;
begin
  for t in select * from public.dashboard_access_tables() loop
    target:=format('public.%I',t.relation_name)::regclass;
    if not (select relrowsecurity from pg_class where oid=target) then
      execute format('alter table %s enable row level security',target);
      execute format('create policy dashboard_existing_authenticated on %s for all to authenticated using(true) with check(true)',target);
    end if;
    -- Scalar subselect: one lookup per query, not per row.
    level_sql:=format('(select case when a is null then ''none'' else coalesce(a->''rules''->>%L,''full'') end from (select public.dashboard_access_me() a) s)',t.module);
    can_read:=level_sql||' in (''view'',''edit'',''full'')';
    can_write:=level_sql||' in (''edit'',''full'')';
    can_delete:=level_sql||' = ''full''';
    execute format('drop policy if exists dashboard_read on %s',target);
    execute format('drop policy if exists dashboard_insert on %s',target);
    execute format('drop policy if exists dashboard_update on %s',target);
    execute format('drop policy if exists dashboard_delete on %s',target);
    execute format('create policy dashboard_read on %s as restrictive for select to authenticated using(%s)',target,can_read);
    execute format('create policy dashboard_insert on %s as restrictive for insert to authenticated with check(%s)',target,can_write);
    execute format('create policy dashboard_update on %s as restrictive for update to authenticated using(%s) with check(%s)',target,can_write,can_write);
    execute format('create policy dashboard_delete on %s as restrictive for delete to authenticated using(%s)',target,can_delete);
  end loop;
end $rls$;

-- Dedicated security-definer entry points bypass table RLS. Insert the precondition
-- without replacing domain predicates, signatures, owners, ACLs or receipt logic.
-- Read/write wrappers calling an already guarded core keep that core's check.
do $rpc$
declare t record; body text; definition text; updated text;
  anchor constant text:='v_rows := v_graph->''rows'';';
  cascade_guard constant text:='perform public.dashboard_access_table_guard(key,true) from jsonb_each(v_rows) where jsonb_array_length(value)>0;';
begin
  for t in select * from (values
    ('public.sampling_action_get(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('sampling',false);$check$),
    ('public.sampling_billing_get(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('sampling',false);$check$),
    ('public.sampling_external_action_get(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('sampling',false);$check$),
    ('public.sampling_external_get(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('sampling',false);$check$),
    ('public.sampling_external_list(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('sampling',false);$check$),
    ('public.sampling_external_check_ready(uuid,text)'::regprocedure,$check$perform public.dashboard_access_require('sampling',false);$check$),
    ('public.sampling_external_production_snapshot(uuid,text)'::regprocedure,$check$perform public.dashboard_access_require('sampling',false);$check$),
    ('public.sampling_invoice_get(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('sampling',false);$check$),
    ('public.sampling_local_get(text)'::regprocedure,$check$perform public.dashboard_access_require('sampling',false);$check$),
    ('public.sampling_pattern_get(text)'::regprocedure,$check$perform public.dashboard_access_require('sampling',false);$check$),
    ('public.sampling_external_mutate(text,jsonb)'::regprocedure,$check$perform public.dashboard_access_require('sampling',true);$check$),
    ('public.sampling_external_media_reserve(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('sampling',true);$check$),
    ('public.sampling_invoice_issue(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('sampling',true);$check$),
    ('public.sampling_request_delete(jsonb)'::regprocedure,$check$perform public.dashboard_access_require_full('sampling');$check$),
    ('public.order_entry_available_pdff()'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',false);$check$),
    ('public.order_entry_sample_action_get(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',false);$check$),
    ('public.production_accessory_photos_get(text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',false);$check$),
    ('public.production_marker_gelar_get(text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',false);$check$),
    ('public.production_marker_remnants_get(text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',false);$check$),
    ('public.production_material_receipt_get(text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',false);$check$),
    ('public.production_material_sourcing_get(text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',false);$check$),
    ('public.production_preparation_get(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',false);$check$),
    ('public.qr_product_labels_get(text,integer,integer)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',false);$check$),
    ('public.production_code_preview(text,text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',false);$check$),
    ('public.order_entry_save(text,text,text,text,text,text,jsonb,jsonb,text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.order_entry_save_sample_once(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.order_entry_save_with_sample(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.order_entry_set_variation_photo(uuid,text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.production_accessory_photos_save(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.production_marker_gelar_save(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.production_marker_remnants_save(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.production_material_sourcing_save(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.production_order_price_save(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.production_preparation_save(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.pull_production_order_to_konveksi(text,text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.qr_product_labels_issue(text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.qr_customer_publish(uuid)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.qr_customer_tailor_display_set(uuid,text,text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.receive_form_link(text)'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.permanent_delete_recompute(text[])'::regprocedure,$check$perform public.dashboard_access_require('production-monitoring',true);$check$),
    ('public.production_code_allocate(text,text,date)'::regprocedure,$check$if auth.uid() is not null or current_setting('role') in ('anon','authenticated') then perform public.dashboard_access_require('production-monitoring',true); end if;$check$),
    ('public.cancel_production_order(text,text)'::regprocedure,$check$perform public.dashboard_access_require_full('production-monitoring');$check$),
    ('public.cancel_production_orders(text[],text)'::regprocedure,$check$perform public.dashboard_access_require_full('production-monitoring');$check$),
    ('public.qr_customer_revoke(uuid)'::regprocedure,$check$perform public.dashboard_access_require_full('production-monitoring');$check$),
    ('public.master_product_list(bigint)'::regprocedure,$check$perform public.dashboard_access_require('master-product',false);$check$),
    ('public.master_products_read(text,uuid,bigint,integer)'::regprocedure,$check$perform public.dashboard_access_require('master-product',false);$check$),
    ('public.design_register_list()'::regprocedure,$check$perform public.dashboard_access_require('master-product',false);$check$),
    ('public.design_media_list(integer)'::regprocedure,$check$perform public.dashboard_access_require('master-product',false);$check$),
    ('public.design_media_content(uuid)'::regprocedure,$check$perform public.dashboard_access_require('master-product',false);$check$),
    ('public.master_product_create_from_sampling(uuid)'::regprocedure,$check$perform public.dashboard_access_require('master-product',true);$check$),
    ('public.master_product_mark_label_issued(integer)'::regprocedure,$check$perform public.dashboard_access_require('master-product',true);$check$),
    ('public.master_product_sync_sampling(bigint)'::regprocedure,$check$perform public.dashboard_access_require('master-product',true);$check$),
    ('public.master_product_update(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('master-product',true);$check$),
    ('public.design_register_create(uuid,text,text,jsonb)'::regprocedure,$check$perform public.dashboard_access_require('master-product',true);$check$),
    ('public.design_register_save(integer,integer,text,jsonb)'::regprocedure,$check$perform public.dashboard_access_require('master-product',true);$check$),
    ('public.design_media_chunk(uuid,integer,text)'::regprocedure,$check$perform public.dashboard_access_require('master-product',true);$check$),
    ('public.material_catalog_list(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('register-material',false);$check$),
    ('public.material_catalog_save(jsonb)'::regprocedure,$check$perform public.dashboard_access_require('register-material',true);$check$),
    ('public.expense_approval_list()'::regprocedure,$check$perform public.dashboard_access_require('expense',false);$check$),
    ('public.expense_approval_file(uuid,text)'::regprocedure,$check$perform public.dashboard_access_require('expense',false);$check$),
    ('public.expense_approval_submit(uuid,jsonb,text,text,jsonb)'::regprocedure,$check$perform public.dashboard_access_require('expense',true);$check$),
    ('public.expense_approval_step(uuid,text,text,jsonb)'::regprocedure,$check$perform public.dashboard_access_require('expense',true);$check$),
    ('public.staff_benefit_pay(integer,integer,date,text,uuid,text)'::regprocedure,$check$perform public.dashboard_access_require('expense',true); perform public.dashboard_access_require('target-jahit',true);$check$),
    ('public.staff_benefit_pay_candidate(integer,integer,date,text,uuid,text)'::regprocedure,$check$perform public.dashboard_access_require('expense',true); perform public.dashboard_access_require('target-jahit',true);$check$),
    ('public.staff_benefit_void(uuid,text)'::regprocedure,$check$perform public.dashboard_access_require_full('expense'); perform public.dashboard_access_require_full('target-jahit');$check$),
    ('public.kpi_generate_targets(bigint[])'::regprocedure,$check$perform public.dashboard_access_require('target-jahit',true); perform public.dashboard_access_require('planning-produksi',true);$check$),
    ('public.kpi_produksi_harian(date,date,integer)'::regprocedure,$check$perform public.dashboard_access_require('laporan-kinerja-produksi',false);$check$),
    ('public.kpi_tarif_entries(date,date,integer)'::regprocedure,$check$perform public.dashboard_access_require('laporan-kinerja-produksi',false);$check$),
    ('public.permanent_delete_invoice_sequence()'::regprocedure,$check$perform public.dashboard_access_require('invoicing',false);$check$),
    ('public.qr_tailor_label(integer,text,boolean)'::regprocedure,$check$perform public.dashboard_access_require('contact',p_issue or p_avatar_key is not null);$check$),
    ('public.production_local_photo(text,text,text)'::regprocedure,$check$if nullif(btrim(p_token),'') is null then perform public.dashboard_access_require('production-monitoring',p_data is not null); end if;$check$),
    ('public.permanent_delete_execute(text,text[],text)'::regprocedure,$check$perform public.dashboard_access_table_guard(p_module,true);$check$),
    ('public.permanent_delete_rows(text,text[])'::regprocedure,$check$perform public.dashboard_access_table_guard(p_table,false);$check$)
  ) entry(fn,guard) loop
    select p.prosrc,pg_get_functiondef(p.oid) into strict body,definition
    from pg_proc p join pg_language l on p.prolang=l.oid
    where p.oid=t.fn and p.prosecdef and l.lanname='plpgsql';
    updated:=body;
    if strpos(updated,t.guard)=0 then
      updated:=regexp_replace(updated,'\mbegin\M([[:space:]])',E'BEGIN\n  '||t.guard||E'\\1','i');
    end if;
    -- A root can include other modules. Require full on every nonempty child too.
    if t.fn='public.permanent_delete_execute(text,text[],text)'::regprocedure and strpos(updated,cascade_guard)=0 then
      if strpos(updated,anchor)=0 then raise exception 'Unexpected delete graph'; end if;
      updated:=replace(updated,anchor,anchor||E'\n '||cascade_guard);
    end if;
    if updated<>body then execute replace(definition,body,updated); end if;
    if not exists(select from pg_proc where oid=t.fn and strpos(prosrc,t.guard)>0) then
      raise exception 'Missing dashboard guard %',t.fn;
    end if;
  end loop;
end $rpc$;
notify pgrst,'reload schema';
