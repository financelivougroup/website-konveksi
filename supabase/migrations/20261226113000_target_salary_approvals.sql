-- Planning basis only. Never create an Expense, transfer, or BONUS payment here.
-- Match the ledger's one-SALARY-per-staff/month rule. A posting wins over any
-- open requests for that period; otherwise use the latest active submission.
create or replace view public.target_salary_source as
with candidates as (
  select e.staff_id, e.vendor_name, e.entry_date, e.total_payment,
         true as posted, e.created_at, e.id::text as ref
  from public.expense_entries e
  left join public.expense_approvals a on a.id = e.approval_id
  where e.staff_id is not null and e.benefit_payment_id is null
    and upper(trim(e.main_category_name)) = 'MANPOWER'
    and upper(trim(e.sub_category_name)) = 'SALARY'
    and (e.approval_id is null or (a.stage = 'POSTED' and a.expense_id = e.id))
  union all
  -- submit/revise already validate staff_id and recompute total_payment.
  select (a.payload->>'staff_id')::integer, a.payload->>'vendor_name',
         (a.payload->>'entry_date')::date, (a.payload->>'total_payment')::numeric,
         false, a.created_at, a.id::text
  from public.expense_approvals a
  where a.transaction_type = 'Expense' and a.expense_id is null
    and a.stage in ('REVIEW','REVISION','PAYMENT','RECEIVE','FINANCE')
    and upper(trim(a.payload->>'main_category_name')) = 'MANPOWER'
    and upper(trim(a.payload->>'sub_category_name')) = 'SALARY'
    and a.payload->>'staff_id' is not null
    and not exists (select from public.expense_entries e where e.approval_id = a.id)
)
select distinct on (staff_id, date_trunc('month',entry_date::timestamp))
       staff_id, vendor_name, entry_date, total_payment
from candidates
where isfinite(entry_date) and total_payment > 0
order by staff_id, date_trunc('month',entry_date::timestamp), posted desc,
         created_at desc nulls last, ref desc;
revoke all on public.target_salary_source from public, anon, authenticated, service_role;

create or replace function public.target_salary_rows()
returns table(staff_id integer, vendor_name text, entry_date date, total_payment numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.dashboard_access_require('expense', false);
  return query
    select s.* from public.target_salary_source s
    where auth.uid() is not null and (public.is_owner() or public.is_finance()
      or s.staff_id = public.target_self_id())
    order by s.entry_date desc, s.staff_id;
end $$;
revoke all on function public.target_salary_rows() from public, anon, authenticated, service_role;
grant execute on function public.target_salary_rows() to authenticated;

-- Both planning_target_list and kpi_generate_targets use this private predicate.
CREATE OR REPLACE FUNCTION public.planning_target_pending()
 RETURNS TABLE(id bigint, nama_penjahit text, bulan_target text, product_note text, product text, warna text, size text, qty integer, target_id integer, salary boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select p.id, p.nama_penjahit, p.bulan_target, p.product_note, p.product, p.warna, p.size,
    p.qty - coalesce(e.qty, 0), t.id,
    exists (
      select from public.target_salary_source x
      join public.register_penjahit r on r.id = x.staff_id
      where to_char(x.entry_date, 'YYYY-MM') = p.bulan_target
        and (r.id = p.approved_tailor_id or (p.approved_tailor_id is null
          and btrim(r.pic_penjahit) = btrim(p.nama_penjahit)
          and not exists (select from public.register_penjahit other
            where other.id <> r.id and btrim(other.pic_penjahit) = btrim(p.nama_penjahit))))
    )
  from public.planning_produksi p
  left join lateral (
    select k.id from public.target_jahit k
    where k.nama = p.nama_penjahit
      and k."bulanTahun" in (p.bulan_target, to_char(to_date(p.bulan_target, 'YYYY-MM'), 'FMMonth YYYY'))
    order by k."bulanTahun" = p.bulan_target desc
    limit 1
  ) t on true
  left join public.planning_target_entries e on e.planning_id = p.id and e.target_id = t.id
  where p.status = 'approved'
    and nullif(btrim(p.nama_penjahit), '') is not null
    and nullif(btrim(p.product), '') is not null
    and p.bulan_target ~ '^\d{4}-(0[1-9]|1[0-2])$'
    and p.qty > coalesce(e.qty, 0)
$function$;
revoke all on function public.planning_target_pending() from public, anon, authenticated, service_role;

-- Replace only the salary CTE; retain rate, payment, finality and identity logic.
-- A salary dated at month-end already sets this month's target before transfer.
do $migration$
declare
  definition text := pg_get_functiondef('public.staff_settlement_months(integer,date)'::regprocedure);
  old_source text := $old$FROM public.expense_entries e WHERE e.staff_id=p_staff AND e.sub_category_name='SALARY' AND e.benefit_payment_id IS NULL AND e.entry_date<=p_until$old$;
  new_source text := $new$FROM public.target_salary_source e WHERE e.staff_id=p_staff AND e.entry_date < date_trunc('month',p_until::timestamp) + interval '1 month'$new$;
begin
  if strpos(definition, new_source) = 0 then
    if array_length(string_to_array(definition, old_source), 1) is distinct from 2 then
      raise exception 'Unexpected staff_settlement_months salary source';
    end if;
    execute replace(definition, old_source, new_source);
  end if;
end $migration$;
notify pgrst, 'reload schema';
