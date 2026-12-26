-- DEV only. Run after the migration in the SAME rollback transaction.
begin;
do $test$
declare
  actor uuid; outsider uuid; design record; req uuid := gen_random_uuid();
  rejected uuid := gen_random_uuid(); plan bigint := 1900000999;
  worker integer := 1900000999; label text := 'DUMMY SALARY DEC';
  result jsonb; payload jsonb; n integer;
  proof jsonb := '{"name":"dummy.png","dataUrl":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}';
begin
  if current_database() <> 'konveksi_local' then raise exception 'DEV only'; end if;
  -- RESTART is transactional, unlike nextval().
  alter table public.target_jahit alter column id restart with 1900000999;
  alter table public.expense_entries alter column id restart with 1900000999;
  alter sequence public.target_jahit_detail_id_seq restart with 1900000999;
  select id into strict actor from public.profiles where role='owner' limit 1;
  select id into strict outsider from public.profiles where role='staff' limit 1;
  select c.* into strict design from public.tailor_design_catalog c
    where c.code is not null and c.brand is not null and c.version is not null
      and (select count(*) from public.tailor_design_catalog x
        where c.code in (x.code,x.raw_code) and x.product=c.product)=1 limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  insert into public.register_penjahit(id,pic_penjahit,status,posisi) overriding system value
    values(worker,label,'Aktif','Penjahit');
  insert into public.tailor_design_tests(id,tailor_id,tailor,design_key,product,brand,version,test_date,
    qty,note,submitted_by,status,reviewed_by,reviewed_at,photos)
    values(gen_random_uuid(),worker,label,design.design_key,design.product,design.brand,design.version,
      '2026-12-01',1,'DUMMY',actor,'approved',actor,now(),array[proof->>'dataUrl']);
  insert into public.planning_produksi(id,nama_penjahit,product,product_note,qty,bulan_target,status)
    values(plan,label,design.product,design.code,7,'2026-12','approved');
  payload := jsonb_build_object('entry_date','2026-12-01','staff_id',worker,'vendor_name','DUMMY ALIAS',
    'type_name','NO DIVISION','main_category_name','MANPOWER','sub_category_name','SALARY',
    'item_name','DUMMY','quantity',1,'unit_price',3000000,'total_payment',1);
  if has_function_privilege('anon','public.target_salary_rows()','execute') or
     has_table_privilege('authenticated','public.target_salary_source','select') or
     has_function_privilege('authenticated','public.planning_target_pending()','execute') then
    raise exception 'salary ACL leak';
  end if;
  set local role authenticated;
  perform public.expense_approval_submit(rejected,payload,'Expense','Transfer',null);
  perform public.expense_approval_step_v2(0,rejected,'REVIEW','DUMMY reject',null);
  perform public.expense_approval_submit(gen_random_uuid(),payload,'Procurement','Transfer',null);
  perform public.expense_approval_submit(gen_random_uuid(),payload||'{"sub_category_name":"BONUS"}','Expense','Transfer',null);
  perform public.expense_approval_submit(gen_random_uuid(),payload||'{"entry_date":"2026-11-01"}','Expense','Transfer',null);
  result := public.kpi_generate_targets(array[plan]);
  if result->>'skippedNoSalary' is distinct from '1' then raise exception 'invalid eligibility'; end if;
  perform public.expense_approval_submit(req,payload,'Expense','Transfer',null);
  if not exists(select from jsonb_array_elements(public.planning_target_list()) q
    where (q->>'id')::bigint=plan and (q->>'salary')::boolean) then raise exception 'missing New'; end if;
  if (select total_payment from public.target_salary_rows() where staff_id=worker and entry_date='2026-12-01')
     is distinct from 3000000 then raise exception 'New salary'; end if;
  result := public.kpi_generate_targets(array[plan]);
  if result->>'created' is distinct from '1' then raise exception 'generation failed'; end if;
  perform public.expense_approval_return(req,0,'DUMMY correction');
  perform public.expense_approval_revise(req,1,'REVISION',payload||'{"unit_price":3500000}',
    'Expense','Transfer',null,null,false);
  if (select total_payment from public.target_salary_rows() where staff_id=worker and entry_date='2026-12-01')
     is distinct from 3500000 then raise exception 'revision not reflected'; end if;
  result := public.staff_settlement_read(worker);
  if not exists(select from jsonb_array_elements(result->0->'months') m
    where m->>'month'='2026-12-01' and (m->>'salary')::numeric=3500000 and (m->>'target')::numeric=7)
    then raise exception 'settlement not refreshed'; end if;
  reset role;
  if exists(select from public.expense_entries where staff_id=worker) or not exists(
    select from public.target_jahit t join public.target_jahit_detail d on d.target_jahit_id=t.id
    where t.nama=label and t.target_monthly=7 and d.qty_target=7 and t.target_cost_posisi is null)
    then raise exception 'ledger or target mismatch'; end if;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',outsider,'role','authenticated')::text,true);
  set local role authenticated;
  begin
    if exists(select from public.target_salary_rows() where staff_id=worker) then raise exception 'staff leak'; end if;
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  perform public.expense_approval_step_v2(2,req,'REVIEW',null,proof);
  perform public.expense_approval_step_v2(3,req,'PAYMENT',null,proof);
  perform public.expense_approval_step_v2(4,req,'RECEIVE',null,proof,'2026-12-02');
  perform public.expense_approval_submit(gen_random_uuid(),payload,'Expense','Transfer',null);
  if (select sum(total_payment) from public.target_salary_rows() where staff_id=worker and entry_date='2026-12-01')
     is distinct from 3500000 then raise exception 'posted duplicated'; end if;
  reset role;
  select count(*) into n from public.expense_entries e join public.expense_approvals a
    on a.id=e.approval_id and e.id=a.expense_id where a.id=req and a.stage='POSTED' and e.total_payment=3500000;
  if n<>1 then raise exception 'posting mismatch'; end if;
end $test$;
set constraints all immediate;
select 'PASS salary New / generate / revise / ACL / posted' as result;
rollback;
