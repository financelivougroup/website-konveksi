-- Disposable, schema-only database only; psql -X -v ON_ERROR_STOP=1 as the migration role.
-- Keep the transaction open for the entire file. No production or shared dev data.
begin;
do $$
begin
 if exists(select from public.profiles) or exists(select from public.expense_entries)
    or exists(select from public.invoice_payments) or exists(select from public.bank_mutations) then
   raise exception 'Use an empty, isolated schema restore';
 end if;
 if current_setting('server_version_num')::int >= 170000 then
   load 'safeupdate';
 end if;
end $$;
set local statement_timeout='8s';
insert into auth.users(id) values ('20000000-0000-4000-8000-000000000001');
insert into public.profiles(id,username,display_name,role)
 values ('20000000-0000-4000-8000-000000000001','dummy_owner','Dummy Owner','owner');

-- One in ten expenses is paid from a wallet, never a bank candidate.
insert into public.expense_entries(id,entry_date,quantity,unit_price,flow_transaction,item_name,nama_barang,vendor_name)
select -n,'2001-01-20',1,10000,case when n%10=0 then 'DEPOSIT CASH' else 'TRANSFER' end,
       'Dummy','Dummy '||n,'Vendor uji' from generate_series(1,10000) n;
analyze public.expense_entries;
set local request.jwt.claim.sub='20000000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;

-- Same amount but distinct descriptions: avoid assuming a selective amount index.
do $$
declare payload jsonb; receipt jsonb; started timestamptz; elapsed interval;
begin
 select jsonb_build_object('bank','BRI','accountNo','0001','fileName','dummy.csv','rows',
   jsonb_agg(jsonb_build_object('date','2001-01-20','pending',false,'description','Dummy '||n,
     'amount',10000,'direction','DEBIT','branch',null,'balance',null,'raw',jsonb_build_object('Ref',n::text)) order by n))
 into payload from generate_series(1,5000) n;
 started:=clock_timestamp();
 receipt:=public.bank_mutation_import(payload);
 elapsed:=clock_timestamp()-started;
 raise notice 'import 5000: %',elapsed;
 if receipt is distinct from '{"total":5000,"inserted":5000,"duplicate":0,"settled":0}'::jsonb
    or elapsed >= interval '3 seconds' then raise exception 'import budget/receipt: %',receipt; end if;
end $$;
reset role;
-- Build the load fixture in bulk; functional coverage calls the matching RPC separately.
insert into public.bank_mutation_matches(mutation_id,expense_id,matched_by,matched_by_name)
select m.id,e.id,auth.uid(),'Dummy Owner'
from public.bank_mutations m join public.expense_entries e on e.nama_barang=m.description
where e.flow_transaction='TRANSFER' order by e.id desc limit 2000;
analyze public.bank_mutations;
analyze public.bank_mutation_matches;
set local role authenticated;

do $$
declare result jsonb; started timestamptz:=clock_timestamp(); elapsed interval;
begin
 result:=public.bank_mutation_list('{}');
 elapsed:=clock_timestamp()-started;
 raise notice 'list 5000/2000: %',elapsed;
 if jsonb_array_length(result->'items') is distinct from 5000 or result->>'truncated' is distinct from 'false'
    or (select count(*) from jsonb_array_elements(result->'items') x
        where x->>'status'='RECONCILED' and x#>>'{matches,0,title}'=x->>'description'
          and x#>>'{matches,0,amount}'='10000' and jsonb_array_length(x->'matches')=1)<>2000
    or elapsed >= interval '3 seconds' then raise exception 'list budget/contents'; end if;
end $$;

do $$
declare result jsonb; started timestamptz:=clock_timestamp(); elapsed interval;
begin
 result:=public.bank_reconcile_candidates();
 elapsed:=clock_timestamp()-started;
 raise notice 'candidates 10000: %',elapsed;
 if jsonb_array_length(result->'items') is distinct from 7000 or elapsed >= interval '3 seconds' then
  raise exception 'candidate budget/contents'; end if;
 started:=clock_timestamp();
 result:=public.cash_overview();
 elapsed:=clock_timestamp()-started;
 raise notice 'cash_overview 10000: %',elapsed;
 if result->'spend' is distinct from '[{"accountId":"deposit-cash","period":"2001-01","count":1000,"total":10000000}]'::jsonb
    or elapsed >= interval '3 seconds' then raise exception 'overview budget/contents'; end if;
end $$;
reset role;
set constraints all immediate;
select 'PASS: authenticated import, list, candidates, overview < 3s' as result;
rollback;
