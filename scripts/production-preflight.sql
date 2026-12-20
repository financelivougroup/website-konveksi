-- Read-only Supabase MCP deployment gate. Empty result = checked contracts present,
-- not proof of data sync, upload policies or user-specific authorization.
WITH funcs AS (SELECT sig,to_regprocedure('public.'||sig) AS f FROM unnest(ARRAY[
  'dashboard_access_admin()',
  'dashboard_access_me()',
  'dashboard_access_save(jsonb)',
  'design_register_create(uuid, text, text, jsonb)',
  'design_register_list()',
  'design_register_save(integer, integer, text, jsonb)',
  'expense_approval_file(uuid, text)',
  'expense_approval_list()',
  'expense_approval_return(uuid, integer, text)',
  'expense_approval_revise(uuid, integer, text, jsonb, text, text, jsonb, jsonb, boolean)',
  'expense_approval_step_v2(integer, uuid, text, text, jsonb)',
  'expense_approval_step(uuid, text, text, jsonb)',
  'expense_approval_submit(uuid, jsonb, text, text, jsonb)',
  'kpi_generate_targets(bigint[])',
  'order_entry_available_pdff()',
  'order_entry_save_sample_once(jsonb)',
  'production_cutting_save(text, uuid, integer, integer, date, text, timestamp with time zone)',
  'production_cutting_submit(text, uuid, text)',
  'production_material_sourcing_save(jsonb)',
  'receive_warehouse_history()',
  'receive_warehouse_queue()',
  'sampling_waiting_bundle(jsonb)',
  'staff_benefit_pay(integer, integer, date, text, uuid, text)',
  'staff_benefit_void(uuid, text)',
  'staff_settlement_read(integer)',
  'target_report_avatars()'
]) sig), relations AS (SELECT t FROM unnest(ARRAY[
  'pancake_products',
  'pancake_variations',
  'pancake_sync_state',
  'pancake_purchases',
  'pancake_stock_items',
  'expense_approvals',
  'receive_deliveries',
  'work_orders',
  'production_orders'
]) t), problems AS (
 SELECT sig AS object, CASE WHEN f IS NULL THEN 'missing RPC' ELSE 'authenticated cannot execute' END AS issue
 FROM funcs WHERE f IS NULL OR NOT has_function_privilege('authenticated',f,'EXECUTE')
 UNION ALL SELECT t,'missing table' FROM relations WHERE to_regclass('public.'||t) IS NULL
 UNION ALL SELECT 'production_quantity_guard','missing or disabled trigger' WHERE
 (SELECT count(*) FROM pg_trigger WHERE tgrelid IN (to_regclass('public.cutting_records'),to_regclass('public.sewing_records'),to_regclass('public.kancing_records'),to_regclass('public.finishing_records')) AND tgname IN ('production_quantity_limit','production_quantity_reduction') AND tgenabled IN ('O','A') AND tgfoid=to_regprocedure('public.production_quantity_guard()'))<>8
 UNION ALL SELECT 'production_invoice_guard','invoice checks absent' WHERE NOT EXISTS
 (SELECT FROM pg_trigger WHERE tgrelid=to_regclass('public.invoices') AND tgname='production_invoice_limit' AND tgenabled IN ('O','A') AND tgfoid=to_regprocedure('public.production_invoice_guard()'))
 OR NOT EXISTS (SELECT FROM pg_index WHERE indexrelid=to_regclass('public.invoices_one_per_production_order') AND indisvalid AND indisunique)
 OR NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('public.invoices') AND attname='id' AND atthasdef)
 UNION ALL SELECT 'production_lifecycle_events.cutting_note','missing column' WHERE NOT EXISTS
 (SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='production_lifecycle_events' AND column_name='cutting_note')
)
SELECT * FROM problems ORDER BY object;
