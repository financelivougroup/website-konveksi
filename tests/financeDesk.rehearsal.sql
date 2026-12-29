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
-- The restore has no Auth, profile, access-rule or invoice rows.
insert into auth.users(id)
 select ('20000000-0000-4000-8000-00000000000'||n)::uuid from generate_series(1,6) n;
insert into public.profiles(id,username,display_name,role)
 select ('20000000-0000-4000-8000-00000000000'||n)::uuid,'dummy_'||n,'Dummy '||n,r
 from unnest(array['owner','finance','staff','inventory','supervisor','owner']) with ordinality f(r,n);
insert into public.dashboard_access_roles(name,base,system_role) values ('Dummy finance','finance',true);
insert into public.invoices(id,invoice_code,invoice_date,total_amount,client_name,finance_validation)
 values ('30000000-0000-4000-8000-000000000001','DUMMY-INV-1','2001-01-02',50000,'Dummy Client','Partial Paid');
insert into public.invoice_payments(id,invoice_id,payment_type,payment_date,amount)
 values ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','cash','2001-01-04',12345);

-- Only test-session helpers; callers retain their own privileges.
create function pg_temp.actor(n int) returns void language plpgsql as $$
declare uid uuid:=('20000000-0000-4000-8000-00000000000'||n)::uuid;
begin
 perform set_config('request.jwt.claim.sub',uid::text,true);
 perform set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
end $$;
create function pg_temp.expect_error(command text, expected text) returns void language plpgsql as $$
begin
 begin
  execute command;
 exception when others then
  if sqlerrm<>expected then raise; end if;
  return;
 end;
 raise exception 'Expected %: %',expected,command;
end $$;

-- Read the effective ACL, including grants inherited from PUBLIC, after owner transfer.
do $$
declare
 expected_owner oid:=(select relowner from pg_class where oid='public.expense_entries'::regclass);
 r record; api text; n int:=0; rpc_count int:=0; helper_count int:=0;
begin
 if not (public.dashboard_access_levels() ?& array['kas-kecil','mutasi-bank','rekonsiliasi','expense','invoicing'])
    or (select count(*) from public.cash_accounts)<>3 then raise exception 'modules/wallets'; end if;
 for r in select * from pg_class where relnamespace='public'::regnamespace and relkind in ('r','v')
    and relname ~ '^(cash_|bank_mutation|finance_desk_)' loop
  n:=n+1;
  if r.relowner<>expected_owner or (r.relkind='r' and not r.relrowsecurity)
     or exists(select from pg_policy where polrelid=r.oid) then raise exception 'owner/RLS: %',r.relname; end if;
  if exists(select from aclexplode(r.relacl) where grantee<>expected_owner) then
   raise exception 'Unexpected grant on %',r.relname; end if;
  foreach api in array array['anon','authenticated','service_role'] loop
   if has_table_privilege(api,r.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'Direct table access: % %',api,r.relname;
   end if;
  end loop;
 end loop;
 for r in select oid,proname,proowner,proacl,prosecdef,proname not like 'finance_desk_%' as rpc
          from pg_proc where pronamespace='public'::regnamespace and proname ~ '^(cash_|bank_mutation|bank_reconcile_|finance_desk_)' loop
  if r.proowner<>expected_owner or not r.prosecdef then raise exception 'owner/definer: %',r.proname; end if;
  if exists(select from aclexplode(r.proacl) where grantee<>expected_owner
      and not (r.rpc and grantee='authenticated'::regrole and not is_grantable)) then
   raise exception 'Unexpected function ACL: %',r.proname; end if;
  if r.rpc then rpc_count:=rpc_count+1; else helper_count:=helper_count+1; end if;
  foreach api in array array['anon','authenticated','service_role'] loop
   if has_function_privilege(api,r.oid,'EXECUTE') is distinct from (r.rpc and api='authenticated') then
    raise exception 'EXECUTE: % %',api,r.proname;
   end if;
  end loop;
 end loop;
 if (n,rpc_count,helper_count) is distinct from (10,14,10) then raise exception 'surface: % % %',n,rpc_count,helper_count; end if;
end $$;
select 'PASS: owners, seed, RLS, ACL of all tables/views, helpers and RPCs' as result;

-- All 14 endpoints, including read-by-id and the shared bank list.
do $$
declare
 reads text[]:=array['cash_overview()', 'cash_movements(''deposit-cash'',''2001-01'')',
  'cash_file(''balance'',null)','cash_topup_comments(null)','bank_mutation_list(''{}'')','bank_reconcile_candidates()'];
 writes text[]:=array['cash_month_close(''{}'')','cash_topup_submit(''{}'')','cash_topup_step(''{}'')',
  'cash_topup_comment_add(null,null)','bank_mutation_import(''{}'')','bank_mutation_match(null,null,null)',
  'bank_mutation_unmatch(null)','bank_mutation_ignore(null,true)'];
 test text; api text; n int; level text;
begin
 perform pg_temp.actor(1);
 foreach api in array array['anon','service_role'] loop
  execute format('set local role %I',api);
  foreach test in array reads||writes loop
   begin execute 'select public.'||test; raise exception '% can execute %',api,test;
   exception when insufficient_privilege then
    if sqlerrm<>'permission denied for function '||split_part(test,'(',1) then raise; end if;
   end;
  end loop;
  reset role;
 end loop;
 -- Base roles cannot gain access even when no additional restriction applies.
 for n in 2..5 loop
  if n=2 then
   update public.dashboard_access_roles set rules='{"kas-kecil":"none","rekonsiliasi":"none","mutasi-bank":"none"}'
    where base='finance' and system_role;
  end if;
  perform pg_temp.actor(n);
  set local role authenticated;
  foreach test in array reads||writes loop
   begin execute 'select public.'||test; raise exception 'actor % can execute %',n,test;
   exception when insufficient_privilege then if sqlerrm<>'DASHBOARD_ACCESS_DENIED' then raise; end if; end;
  end loop;
  reset role;
 end loop;
 -- The Owner can read every endpoint even while Finance is denied everywhere.
 perform pg_temp.actor(1);
 set local role authenticated;
 foreach test in array reads loop execute 'select public.'||test; end loop;
 reset role;
 perform pg_temp.actor(2);
 update public.dashboard_access_roles set rules='{"kas-kecil":"view","rekonsiliasi":"view","mutasi-bank":"view"}'
  where base='finance' and system_role;
 set local role authenticated;
 foreach test in array reads loop execute 'select public.'||test; end loop;
 foreach test in array writes loop
  begin execute 'select public.'||test; raise exception 'view can execute %',test;
  exception when insufficient_privilege then if sqlerrm<>'DASHBOARD_ACCESS_DENIED' then raise; end if; end;
 end loop;
 reset role;
 foreach level in array array['mutasi-bank','rekonsiliasi'] loop
  update public.dashboard_access_roles set rules=jsonb_build_object('mutasi-bank','none','rekonsiliasi','none')
    ||jsonb_build_object(level,'view') where base='finance' and system_role;
  set local role authenticated;
  perform public.bank_mutation_list('{}');
  reset role;
 end loop;
 update public.dashboard_access_roles set rules='{}' where base='finance' and system_role;
end $$;
select 'PASS: all 14 RPCs denied to anon/service_role/staff/inventory/supervisor/finance-none; finance-view read only' as result;

do $test$
declare
 inv uuid:='40000000-0000-4000-8000-000000000001';
 today date:=(now() at time zone 'Asia/Jakarta')::date;
 f jsonb:='{"name":"test.png","dataUrl":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}';
 close_req jsonb:='{"accountId":"deposit-cash","period":"2001-01","endingBalance":90000,"expectedRevision":null}';
 b jsonb; t jsonb; s jsonb; j jsonb; line jsonb; imp jsonb; m uuid; twin uuid; credit uuid; link uuid; invoice_link uuid; first_at text; first_name text;
 initial int:=(select count(*) from public.expense_entries);
begin
 insert into public.expense_entries(id,entry_date,quantity,unit_price,flow_transaction,item_name) values
 (-99001,'2001-01-10',2,5000,'DEPOSIT CASH','probe'),(-99002,'2001-01-11',1,15000,'TRANSFER','probe');
 perform pg_temp.actor(2);
 set local role authenticated;
 perform pg_temp.expect_error(format('select public.cash_month_close(%L)',close_req||'{"extra":1}'),'INVALID_INPUT: extra');
 perform pg_temp.expect_error(format('select public.cash_month_close(%L)',close_req),'PROOF_REQUIRED');
 perform pg_temp.expect_error(format('select public.cash_month_close(%L)',close_req||'{"period":"9999-01"}'),'INVALID_INPUT: period');
 b:=public.cash_month_close(close_req||jsonb_build_object('proof',f));
 b:=public.cash_month_close(close_req||jsonb_build_object('expectedRevision',b->'revision','endingBalance',95000));
 if public.cash_file('balance',(b->>'id')::uuid) is distinct from f->>'dataUrl' or b->>'endingBalance'<>'95000' then raise exception 'balance'; end if;
 if not (public.cash_overview()->'spend' @> '[{"period":"2001-01","accountId":"deposit-cash","total":10000,"count":1}]') or public.cash_movements('deposit-cash','2001-01')#>>'{0,amount}'<>'10000' then raise exception 'spend'; end if;
 j:=jsonb_build_object('accountId','deposit-cash','period','2001-01','amount',50000,'balanceId',b->>'id','actionKey',gen_random_uuid());
 perform pg_temp.expect_error(format('select public.cash_topup_submit(%L)',j||'{"accountId":"saldo-shopee"}'),'INVALID_INPUT: balanceId');
 perform pg_temp.expect_error(format('select public.cash_topup_submit(%L)',j||'{"amount":"50000"}'),'INVALID_INPUT: amount');
 t:=public.cash_topup_submit(j);
 perform pg_temp.expect_error(format('select public.cash_topup_submit(%L)',j||'{"amount":15000}'),'STALE_STATE');
 if public.cash_topup_submit(j) is distinct from t or t->>'requestNo' !~ '^KK-2001-[0-9]{4}$' then raise exception 'idempotency'; end if;
 perform public.cash_topup_comment_add((t->>'id')::uuid,'tes');
 if public.cash_topup_comments((t->>'id')::uuid)#>>'{0,body}' is distinct from 'tes' then raise exception 'comment'; end if;
 s:=jsonb_build_object('id',t->>'id','action','advance','expectedStatus','SUBMITTED','expectedRevision',1);
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s),'FORBIDDEN: SUBMITTED');
 perform pg_temp.actor(1);
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s||'{"action":"reject"}'),'REASON_REQUIRED');
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s||'{"expectedRevision":2}'),'STALE_STATE');
 t:=public.cash_topup_step(s);
 if t->>'status' is distinct from 'APPROVED' or t->>'revision' is distinct from '2' then raise exception 'approval'; end if;
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s),'STALE_STATE');
 s:=s||'{"expectedStatus":"APPROVED","expectedRevision":2}';
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s),'PROOF_REQUIRED');
 reset role;
 insert into public.bulan_status(bulan,status) values('2001-01-01','final') on conflict(bulan) do update set status='final';
 perform pg_temp.actor(1);
 set local role authenticated;
 perform pg_temp.expect_error(format('select public.cash_month_close(%L)',close_req),'Periode 01/2001 sudah ditutup.');
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s||jsonb_build_object('proof',f)),'Periode 01/2001 sudah ditutup.');
 reset role;
 update public.bulan_status set status='terbuka' where bulan='2001-01-01';
 perform pg_temp.actor(1);
 set local role authenticated;
 t:=public.cash_topup_step(s||jsonb_build_object('proof',f));
 if t->>'status' is distinct from 'PAID' or public.cash_file('payment',(t->>'id')::uuid) is distinct from f->>'dataUrl' then raise exception 'payment'; end if;
 s:=s||'{"expectedStatus":"PAID","expectedRevision":3}';
 reset role;
 update public.bulan_status set status='final' where bulan='2001-01-01';
 perform pg_temp.actor(1);
 set local role authenticated;
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s||'{"action":"reject","reason":"tes"}'),'Periode 01/2001 sudah ditutup.');
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s),'FORBIDDEN: PAID');
 perform pg_temp.actor(2);
 set local role authenticated;
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s),'PROOF_REQUIRED');
 line:='{"date":null,"pending":true,"description":"tes-kas-rekon","amount":1500000.00,"direction":"DEBIT","raw":{"Tanggal":"PEND"}}';
 imp:=jsonb_build_object('bank','BCA','accountNo','0001','fileName','probe.csv','rows',jsonb_build_array(line,line,line||'{"direction":"CREDIT"}'));
 if public.bank_mutation_import(imp) is distinct from '{"total":3,"inserted":3,"duplicate":0,"settled":0}'::jsonb then raise exception 'import'; end if;
 if public.bank_mutation_import(imp)->>'duplicate' is distinct from '3' then raise exception 'duplicate'; end if;
 reset role;
 select id into m from public.bank_mutations where description='tes-kas-rekon' and direction='DEBIT' and occurrence=1 and pending and date=today;
 select id into twin from public.bank_mutations where description='tes-kas-rekon' and direction='DEBIT' and occurrence=2;
 select id into credit from public.bank_mutations where description='tes-kas-rekon' and direction='CREDIT';
 if num_nonnulls(m,twin,credit)<>3 then raise exception 'twins'; end if;
 perform pg_temp.actor(2);
 set local role authenticated;
 j:=public.bank_reconcile_candidates();
 if (j->'items' @> '[{"refId":"-99001"}]') or not j->'items' @> '[{"refId":"-99002","amount":15000}]' then raise exception 'candidates'; end if;
 perform pg_temp.expect_error(format('select public.bank_mutation_match(%L,''EXPENSE'',''-99001'')',m),'NOT_RECONCILABLE');
 perform pg_temp.expect_error(format('select public.bank_mutation_match(%L,''TOPUP'',%L)',credit,t->>'id'),'DIRECTION_MISMATCH');
 if public.bank_mutation_ignore(array[twin],true)<>1 then raise exception 'ignore'; end if;
 if not public.bank_mutation_list('{}')->'items' @> jsonb_build_array(jsonb_build_object('id',twin,'status','IGNORED')) then raise exception 'ignore status'; end if;
 perform pg_temp.expect_error(format('select public.bank_mutation_match(%L,''EXPENSE'',''-99002'')',twin),'MUTATION_IGNORED');
 if public.bank_mutation_ignore(array[twin],false)<>1 or not public.bank_mutation_list('{}')->'items' @> jsonb_build_array(jsonb_build_object('id',twin,'status','UNMATCHED')) then raise exception 'undo ignore'; end if;
 j:=public.bank_mutation_match(m,'TOPUP',t->>'id');
 link:=(j#>>'{matches,0,id}')::uuid; first_at:=j->>'importedAt'; first_name:=j->>'importedBy';
 j:=public.bank_mutation_match(m,'EXPENSE','-99002');
 if j->>'status' is distinct from 'RECONCILED' or jsonb_array_length(j->'matches')<>2 or (select sum((x->>'amount')::numeric) from jsonb_array_elements(j->'matches') x)<>65000 then raise exception 'multi'; end if;
 perform pg_temp.expect_error(format('select public.bank_mutation_match(%L,''INVOICE_PAYMENT'',%L)',m,inv),'DIRECTION_MISMATCH');
 perform pg_temp.expect_error(format('select public.bank_mutation_match(%L,''EXPENSE'',''-99002'')',credit),'DIRECTION_MISMATCH');
 j:=public.bank_mutation_match(credit,'INVOICE_PAYMENT',inv::text);
 invoice_link:=(j#>>'{matches,0,id}')::uuid;
 if j#>>'{matches,0,title}' is distinct from 'DUMMY-INV-1' or j#>>'{matches,0,subtitle}' is distinct from 'Dummy Client'
    or j#>>'{matches,0,amount}' is distinct from '12345' then raise exception 'credit match'; end if;
 if public.bank_reconcile_candidates()->'items' is distinct from '[]'::jsonb then raise exception 'matched candidate'; end if;
 perform pg_temp.expect_error(format('select public.bank_mutation_match(%L,''EXPENSE'',''-99002'')',twin),'ALREADY_MATCHED');
 perform pg_temp.expect_error(format('select public.bank_mutation_ignore(%L,true)',array[m,twin]),'MUTATION_MATCHED');
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s||'{"action":"reject","reason":"tes"}'),'RECONCILED_LOCKED');
 t:=public.cash_topup_step(s||jsonb_build_object('proof',f));
 if t->>'status' is distinct from 'RECEIVED' or public.cash_file('receipt',(t->>'id')::uuid) is distinct from f->>'dataUrl' then raise exception 'receipt'; end if;
 s:=s||'{"expectedStatus":"RECEIVED","expectedRevision":4}';
 perform pg_temp.actor(1);
 perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s),'FORBIDDEN: RECEIVED');
 perform pg_temp.actor(2);
 t:=public.cash_topup_step(s);
 if t->>'status' is distinct from 'VALIDATED' or public.cash_overview()::text like '%dataUrl%' then raise exception 'validate'; end if;
 reset role;
 update public.bulan_status set status='terbuka' where bulan='2001-01-01';
 perform pg_temp.expect_error('update public.expense_entries set unit_price=10 where id=-99002','RECONCILED_LOCKED');
 perform pg_temp.expect_error('delete from public.expense_entries where id=-99002','RECONCILED_LOCKED');
 perform pg_temp.actor(1);
 set local role authenticated;
 line:=line||jsonb_build_object('date',today-7,'pending',false,'amount',1500000,'raw','{"Tanggal":"booked"}'::jsonb);
 j:=imp||jsonb_build_object('rows',jsonb_build_array(line,line),'fileName','second.csv');
 if public.bank_mutation_import(j)->>'settled' is distinct from '2' then raise exception 'settle'; end if;
 if public.bank_mutation_import(j)->>'duplicate' is distinct from '2' then raise exception 'settle replay'; end if;
 if public.bank_mutation_import(imp)->>'duplicate' is distinct from '3' then raise exception 'pending replay'; end if;
 select x into j from jsonb_array_elements(public.bank_mutation_list('{}')->'items') x where x->>'id'=m::text;
 if j is null or j->>'importedAt' is distinct from first_at or j->>'importedBy' is distinct from first_name or j->>'sourceFile'<>'probe.csv' or j->>'pending'<>'false' or j#>>'{matches,0,id}' is distinct from link::text then raise exception 'identity'; end if;
 j:=public.bank_mutation_unmatch(link);
 j:=public.bank_mutation_unmatch((j#>>'{matches,0,id}')::uuid);
 if j->>'status' is distinct from 'UNMATCHED' then raise exception 'unlink'; end if;
 j:=public.bank_mutation_unmatch(invoice_link);
 if j->>'status' is distinct from 'UNMATCHED' or jsonb_array_length(public.bank_reconcile_candidates()->'items') is distinct from 3 then raise exception 'unlink candidates'; end if;
 reset role;
 update public.expense_entries set unit_price=10 where id=-99002;
 if (select count(*) from public.expense_entries)<>initial+2 or (select count(*) from public.bank_mutations where description='tes-kas-rekon')<>3 then raise exception 'counts'; end if;
 if (select count(distinct entity) from public.control_events where entity in ('cash_month_balances','cash_topups','bank_mutation_imports','bank_mutation_matches'))<>4 then raise exception 'audit'; end if;
 perform pg_temp.actor(1);
 set local role authenticated;
 -- Boundary: an eighth day is a distinct entry; a 5,001-line call must fail atomically.
 j:=imp||jsonb_build_object('rows',jsonb_build_array(line||jsonb_build_object('date',today-8,'direction','CREDIT')));
 if public.bank_mutation_import(j)->>'inserted' is distinct from '1' then raise exception 'outside window'; end if;
 j:=imp||jsonb_build_object('bank','BRI','rows',(select jsonb_agg(line) from generate_series(1,5001)));
 perform pg_temp.expect_error(format('select public.bank_mutation_import(%L)',j),'INVALID_INPUT: rows');
 j:=jsonb_set(j,'{rows}',(j->'rows')-5000);
 if public.bank_mutation_import(j)->>'inserted' is distinct from '5000' then raise exception 'import limit'; end if;
 j:=public.bank_mutation_list('{}');
 if jsonb_array_length(j->'items')<>5000 or j->>'truncated' is distinct from 'true' then raise exception 'list limit'; end if;
 reset role;
 if exists(select from public.bank_mutations where description='tes-kas-rekon' and bank='BCA' and direction='DEBIT'
    and (pending or date<>today-7 or raw->>'Tanggal' is distinct from 'PEND' or settled_raw->>'Tanggal' is distinct from 'booked')) then raise exception 'PEND raw'; end if;
end $test$;
select 'PASS: access, cash, periods, twins, PEND, matches, locks, audit' as result;

-- Duplicate counts are per file/date, not per batch of saved rows or running balance.
do $$
declare
 day0 date:=(now() at time zone 'Asia/Jakarta')::date;
 line jsonb:='{"date":"2001-02-01","pending":false,"description":"overlap","amount":300,"direction":"DEBIT","raw":{"A":"dummy"}}';
 pend jsonb:='{"date":null,"pending":true,"description":"same in one file","amount":300,"direction":"DEBIT","raw":{"Tanggal":"PEND"}}';
 booked jsonb:=pend||jsonb_build_object('pending',false,'date',day0,'raw','{"Tanggal":"booked"}'::jsonb);
 batch jsonb:='{"accountNo":"0112","fileName":"overlap.csv","bank":"BRI"}';
 j jsonb;
begin
 perform pg_temp.actor(2);
 set local role authenticated;
 perform pg_temp.expect_error(format('select public.bank_mutation_import(%L)',batch||jsonb_build_object('rows',
   jsonb_build_array(line,line||'{"unknown":1}'))),'INVALID_INPUT: unknown');
 perform pg_temp.expect_error(format('select public.bank_mutation_import(%L)',batch||jsonb_build_object('rows',
   jsonb_build_array(line,line||'{"date":"2001-02-30"}'))),'INVALID_INPUT: date');
 j:=public.bank_mutation_import(batch||jsonb_build_object('rows',jsonb_build_array(line,line||'{"date":"2001-02-02"}')));
 if j->>'inserted' is distinct from '2' then raise exception 'first period %',j; end if;
 j:=public.bank_mutation_import(batch||jsonb_build_object('rows',jsonb_build_array(
  line||'{"date":"2001-02-02","balance":200}',line||'{"date":"2001-02-03"}',line||'{"date":"2001-02-02","amount":300.00,"balance":100}')));
 if j is distinct from '{"total":3,"inserted":2,"duplicate":1,"settled":0}'::jsonb then raise exception 'overlap %',j; end if;
 j:=public.bank_mutation_list('{"from":"2001-02-02","to":"2001-02-03"}');
 if jsonb_array_length(j->'items') is distinct from 3 or j#>>'{items,0,date}' is distinct from '2001-02-03' then raise exception 'period list'; end if;
 j:=public.bank_mutation_import(batch||jsonb_build_object('rows',jsonb_build_array(pend,booked)));
 if j is distinct from '{"total":2,"inserted":1,"duplicate":0,"settled":1}'::jsonb then raise exception 'in-file PEND %',j; end if;
 j:=public.bank_mutation_import(batch||jsonb_build_object('rows',jsonb_build_array(booked,pend)));
 if j->>'duplicate' is distinct from '2' then raise exception 'in-file replay'; end if;
 reset role;
 if not exists(select from public.bank_mutations where description='same in one file' and not pending
    and raw->>'Tanggal'='PEND' and settled_raw->>'Tanggal'='booked') then raise exception 'raw/settled_raw evidence'; end if;
end $$;
select 'PASS: overlapping periods, inclusive date filters, PEND within a file and replay' as result;

-- Walk the queue using an Owner as requester (a different Owner cannot confirm
-- receipt). At every open stage verify both the advance/reject permissions and
-- the optimistic revision; changing the actor must not mask a stale write.
do $$
declare
 f jsonb:='{"name":"test.png","dataUrl":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}';
 b jsonb; t jsonb; s jsonb; j jsonb; k int; i int; denied int;
 stages text[]:=array['SUBMITTED','APPROVED','PAID','RECEIVED','VALIDATED'];
begin
 perform pg_temp.actor(1);
 set local role authenticated;
 b:=public.cash_month_close(jsonb_build_object('accountId','saldo-lalamove','period','2001-03','endingBalance',1234,'proof',f));
 j:=jsonb_build_object('accountId','saldo-lalamove','period','2001-03','amount',500,'balanceId',b->>'id');
 perform pg_temp.expect_error(format('select public.cash_topup_submit(%L)',j||jsonb_build_object('actionKey',gen_random_uuid(),'period','2001-02')),'INVALID_INPUT: balanceId');
 -- Reject three requests at intermediate steps; the fourth is rejected after
 -- receipt. The final request goes all the way to validation.
 for k in 1..5 loop
  perform pg_temp.actor(1);
  t:=public.cash_topup_submit(j||jsonb_build_object('actionKey',gen_random_uuid()));
  if k=1 then
   perform public.cash_topup_comment_add((t->>'id')::uuid,'Dummy owner comment');
   if public.cash_topup_comments((t->>'id')::uuid)#>>'{0,body}' is distinct from 'Dummy owner comment' then
    raise exception 'owner comment'; end if;
  end if;
  for i in 1..least(k,4) loop
   if (t->>'status') is distinct from stages[i] or (t->>'revision')::int is distinct from i then raise exception 'stage %',i; end if;
   s:=jsonb_build_object('id',t->>'id','expectedStatus',stages[i],'expectedRevision',i,
    'action',case when k=i then 'reject' else 'advance' end,'reason',case when k=i then 'dummy' end,
    'proof',case when k<>i and i in (2,3) then f end);
   denied:=case when i<3 then 2 when i=3 then 6 else 1 end;
   if i<>3 or k<>i then
    perform pg_temp.actor(denied);
    perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s),'FORBIDDEN: '||stages[i]);
   end if;
   perform pg_temp.actor(case when i=4 then 2 when i=3 and k=i then 6 else 1 end);
   if k=i then
    perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s||'{"reason":"  "}'),'REASON_REQUIRED');
   end if;
   perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s||jsonb_build_object('expectedRevision',i+1)),'STALE_STATE');
   if i=4 and k=4 then
    reset role;
    insert into public.bulan_status(bulan,status) values('2001-03-01','final');
    set local role authenticated;
    perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s),'Periode 03/2001 sudah ditutup.');
    reset role;
    update public.bulan_status set status='terbuka' where bulan='2001-03-01';
    set local role authenticated;
   end if;
   t:=public.cash_topup_step(s);
   perform pg_temp.expect_error(format('select public.cash_topup_step(%L)',s),'STALE_STATE');
  end loop;
  if t->>'status' is distinct from (case when k<5 then 'REJECTED' else 'VALIDATED' end) then raise exception 'terminal stage %',t; end if;
 end loop;
 reset role;
 if exists(select from public.expense_entries where entry_date='2001-03-01') then raise exception 'topup reached ledger'; end if;
end $$;
select 'PASS: top-up roles, owner/requester, rejection reasons, stale revisions and double clicks' as result;

-- Legacy paths use their real preview, locks, revision, proof checks and RLS.
-- Restart transactionally; ROLLBACK also restores sequence state.
alter table public.expense_entries alter column id restart with 9000001;
alter sequence public.audit_logs_id_seq restart with 9000001;
create function pg_temp.business_state() returns jsonb language sql as $$
 select jsonb_build_object(
  'expenses',(select jsonb_agg(e order by e.id) from public.expense_entries e),
  'approvals',(select jsonb_agg(a order by a.id) from public.expense_approvals a),
  'benefits',(select jsonb_agg(b order by b.id) from public.staff_benefit_payments b),
  'invoices',(select jsonb_agg(i order by i.id) from public.invoices i),
  'payments',(select jsonb_agg(p order by p.id) from public.invoice_payments p),
  'files',(select jsonb_agg(f order by f.id) from public.invoice_payment_files f),
  'jobs',(select count(*) from public.deletion_cleanup_jobs),
  'audit',(select count(*) from public.audit_logs),
  'events',(select count(*) from public.control_events),
  'matches',(select jsonb_agg(m order by m.id) from public.bank_mutation_matches m));
$$;
create function pg_temp.remove_rows(module text, ids text[]) returns jsonb language plpgsql as $$
declare preview jsonb:=public.permanent_delete_preview(module,ids);
begin
 return public.permanent_delete_execute(module,ids,preview->>'fingerprint');
end $$;
insert into public.invoices(id,invoice_code,invoice_date,total_amount,client_name,finance_validation)
 values ('30000000-0000-4000-8000-000000000002','DUMMY-INV-2','2001-01-02',50000,'Other Dummy Client','Collect Payment');
insert into public.invoice_payment_files(payment_id,file_name,file_path,file_url)
 values ('40000000-0000-4000-8000-000000000001','dummy.png','dummy/proof.png','https://example.invalid/dummy.png');
insert into public.register_penjahit(id,pic_penjahit,status,posisi) values(-8001,'Dummy Staff','aktif','penjahit');
insert into public.expense_entries(id,entry_date,quantity,unit_price,flow_transaction,item_name,staff_id,benefit_payment_id)
 values (-8001,'2001-03-01',1,17000,'Cash','Dummy benefit',-8001,'50000000-0000-4000-8000-000000000001'),
        (-8002,'2001-03-01',1,13000,'TRANSFER','Dummy expense',null,null),
        (-8003,'2001-03-02',1,12000,'TRANSFER','Dummy expense 2',null,null);
insert into public.staff_benefit_payments(id,staff_id,expense_id,cutoff_month,paid_date,amount,reason,actor,request_id,allocations)
 values ('50000000-0000-4000-8000-000000000001',-8001,-8001,'2001-02-01','2001-03-01',17000,'dummy',
 '20000000-0000-4000-8000-000000000001',gen_random_uuid(),'[{"month":"2001-02-01","amount":17000}]');
do $$
declare
 f jsonb:='{"name":"test.png","dataUrl":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}';
 approval uuid:='60000000-0000-4000-8000-000000000001';
 benefit uuid:='50000000-0000-4000-8000-000000000001';
 inv uuid:='30000000-0000-4000-8000-000000000001';
 payment uuid:='40000000-0000-4000-8000-000000000001';
 debit uuid; credit uuid; posted text; j jsonb; link jsonb; before_state jsonb;
begin
 perform pg_temp.actor(1);
 set local role authenticated;
 perform public.expense_approval_submit(approval,'{"entry_date":"2001-03-03","type_name":"EXPENSE","main_category_name":"Dummy","sub_category_name":"Dummy","item_name":"Dummy","vendor_name":"Dummy","quantity":2,"unit_price":2500,"flow_transaction":"TRANSFER"}', 'Expense','Transfer',f);
 if not (public.bank_reconcile_candidates()->'pending' @> jsonb_build_array(jsonb_build_object('refId',approval,'stage','REVIEW','amount',5000))) then raise exception 'pending approval missing'; end if;
 perform public.expense_approval_step_v2(0,approval,'REVIEW',null,null,null);
 perform public.expense_approval_step_v2(1,approval,'PAYMENT',null,f,null);
 perform public.expense_approval_step_v2(2,approval,'RECEIVE',null,f,'2001-03-04');
 reset role;
 select expense_id::text into strict posted from public.expense_approvals where id=approval and stage='POSTED';
 set local role authenticated;
 perform public.bank_mutation_import('{"bank":"BCA","accountNo":"0003","fileName":"dummy.csv","rows":[
  {"date":"2001-03-05","description":"Dummy debit","pending":false,"amount":35000,"direction":"DEBIT","raw":{}},
  {"date":"2001-03-05","description":"Dummy credit","pending":false,"amount":12345,"direction":"CREDIT","raw":{}}]}');
 j:=public.bank_mutation_list('{"from":"2001-03-05","to":"2001-03-05"}');
 select (x->>'id')::uuid into strict debit from jsonb_array_elements(j->'items') x where x->>'direction'='DEBIT';
 select (x->>'id')::uuid into strict credit from jsonb_array_elements(j->'items') x where x->>'direction'='CREDIT';
 if public.bank_mutation_ignore(array[debit,credit],true) is distinct from 2 then raise exception 'owner ignore'; end if;
 if public.bank_mutation_ignore(array[debit,credit],false) is distinct from 2 then raise exception 'owner undo'; end if;
 perform public.bank_mutation_match(debit,'EXPENSE',posted);
 perform public.bank_mutation_match(debit,'EXPENSE','-8001');
 perform public.bank_mutation_match(debit,'EXPENSE','-8002');
 perform public.bank_mutation_match(credit,'INVOICE_PAYMENT',payment::text);
 reset role;
 before_state:=pg_temp.business_state();
 set local role authenticated;
 perform pg_temp.expect_error(format('select public.expense_approval_step_v2(3,%L,''POSTED'',''dummy'',null,null)',approval),'RECONCILED_LOCKED');
 perform pg_temp.expect_error(format('select public.staff_benefit_void(%L,''dummy'')',benefit),'RECONCILED_LOCKED');
 perform pg_temp.expect_error($q$select pg_temp.remove_rows('expense_entries',array['-8003','-8002'])$q$,'RECONCILED_LOCKED');
 perform pg_temp.expect_error($q$select pg_temp.remove_rows('expense_entries',array['-8001'])$q$,'RECONCILED_LOCKED');
 perform pg_temp.expect_error(format('select pg_temp.remove_rows(''invoice_payments'',array[%L])',payment),'RECONCILED_LOCKED');
 perform pg_temp.expect_error(format('select pg_temp.remove_rows(''invoices'',array[%L])',inv),'RECONCILED_LOCKED');
 perform pg_temp.expect_error(format('update public.invoice_payments set amount=amount+1 where id=%L',payment),'RECONCILED_LOCKED');
 perform pg_temp.expect_error(format('delete from public.invoice_payments where id=%L',payment),'RECONCILED_LOCKED');
 perform pg_temp.expect_error(format('update public.invoice_payments set id=gen_random_uuid() where id=%L',payment),'RECONCILED_LOCKED');
 perform pg_temp.expect_error(format('update public.invoice_payments set invoice_id=''30000000-0000-4000-8000-000000000002'' where id=%L',payment),'RECONCILED_LOCKED');
 perform pg_temp.expect_error(format('update public.expense_entries set unit_price=unit_price+1 where id=%L',posted),'RECONCILED_LOCKED');
 reset role;
 if pg_temp.business_state() is distinct from before_state then raise exception 'partial reconciled write'; end if;
 update public.expense_entries set proof_path='dummy/benefit.png' where id=-8001;
 set local role authenticated;
 perform pg_temp.expect_error(format('select public.staff_benefit_void(%L,''dummy'')',benefit),'RECONCILED_LOCKED');
 -- Remove each link through the RPC; the former business rules must now apply again.
 for link in select x from jsonb_array_elements(public.bank_mutation_list('{"from":"2001-03-05","to":"2001-03-05"}')->'items') item
             cross join lateral jsonb_array_elements(item->'matches') x loop
  perform public.bank_mutation_unmatch((link->>'id')::uuid);
 end loop;
 perform pg_temp.expect_error(format('select public.expense_approval_step_v2(3,%L,''POSTED'',''dummy'',null,null)',approval),'STALE_STAGE');
 perform pg_temp.expect_error(format('select public.staff_benefit_void(%L,''dummy'')',benefit),'BENEFIT_PROOF_REQUIRES_CLEANUP');
 perform pg_temp.expect_error($q$select pg_temp.remove_rows('expense_entries',array['-8001'])$q$,'DELETE_BLOCKED');
 perform pg_temp.expect_error(format('select pg_temp.remove_rows(''invoices'',array[%L])',inv),'Invoice dengan pembayaran tidak dapat dihapus.');
 reset role;
 update public.expense_entries set proof_path=null where id=-8001;
 set local role authenticated;
 perform public.staff_benefit_void(benefit,'dummy');
 perform pg_temp.remove_rows('expense_entries',array['-8002','-8003']);
 update public.invoice_payments set amount=amount+1 where id=payment;
 if (select amount from public.invoice_payments where id=payment) is distinct from 12346 then raise exception 'unmatched update'; end if;
 perform pg_temp.remove_rows('invoice_payments',array[payment::text]);
 if exists(select from public.invoice_payments where id=payment)
    or (select finance_validation from public.invoices where id=inv) is distinct from 'Collect Payment' then raise exception 'payment deletion'; end if;
 perform pg_temp.remove_rows('invoices',array[inv::text]);
 reset role;
 if exists(select from public.invoice_payment_files where payment_id=payment) or exists(select from public.invoices where id=inv)
    or exists(select from public.expense_entries where id in (-8001,-8002,-8003))
    or not exists(select from public.staff_benefit_payments where id=benefit and voided_at is not null and expense_id is null and original_expense_id=-8001)
    or not exists(select from public.expense_entries where id=posted::bigint and total_payment=5000) then raise exception 'unmatched state'; end if;
end $$;
select 'PASS: approval step, benefit void, permanent deletion, authenticated payment writes, rollback and unmatched paths' as result;
select 'PASS: Owner successfully called all 14 RPCs; stage-specific Finance validation enforced' as result;

do $$
declare log jsonb; expected int; visible jsonb;
begin
 select count(*) into expected from public.control_events where entity in ('cash_month_balances','cash_topups','bank_mutation_imports','bank_mutation_matches');
 if expected=0 or exists(select from public.control_events where entity='bank_mutations'
     or concat(prev::text,post::text) ~* 'dataUrl|base64|test[.]png|dummy/proof|payment_proof|receipt_proof') then
  raise exception 'audit scope or proof disclosure'; end if;
 perform pg_temp.actor(2);
 set local role authenticated;
 log:=public.control_audit('{"entities":["cash_month_balances","cash_topups","bank_mutation_imports","bank_mutation_matches"],"page":1,"size":100}');
 if (log->>'total')::int is distinct from expected or jsonb_array_length(log->'rows')=0 then raise exception 'activity log missing'; end if;
 visible:=jsonb_build_array(log,public.cash_overview(),public.cash_movements('deposit-cash','2001-01'),
   public.bank_mutation_list('{"from":"2001-03-01","to":"2001-03-31"}'),public.bank_reconcile_candidates());
 if visible::text ~* 'dataUrl|base64|test[.]png|dummy/proof|payment_proof|receipt_proof|settled_raw|"raw":' then
  raise exception 'list proof disclosure'; end if;
 reset role;
end $$;
set constraints all immediate;
select 'PASS: proof omitted from lists, activity log and stored events' as result;
rollback;
