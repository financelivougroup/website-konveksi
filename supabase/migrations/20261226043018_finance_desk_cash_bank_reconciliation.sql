CREATE OR REPLACE FUNCTION public.dashboard_access_levels()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select jsonb_object_agg(module, '["full","edit","view","none"]'::jsonb)
  from (values
    ('production-monitoring'),('delivery'),
    ('sampling'),
    ('planning-produksi'),('rekomendasi-jahit'),
    ('target-jahit'),
    ('master-product'),
    ('register-material'),('material-inventory'),
    ('register-harga'),
    ('kategori-biaya'),
    ('contact'),
    ('invoicing'),
    ('expense'),('kas-kecil'),('mutasi-bank'),('rekonsiliasi'),
    ('complain-penalti'),
    ('laporan-kinerja-produksi'),
    ('pancake'),
    ('stock-monitoring'),
    ('profit-loss'),
    ('receive-barang'),
    ('qr-operator'),
    ('laporan-target-jahit')
  ) as choices(module)
$function$;

create table public.cash_accounts (
 id text primary key, name text not null, flow text not null unique, sort int not null, active boolean not null default true
);
insert into public.cash_accounts(id,name,flow,sort) values
 ('deposit-cash','Deposit Cash','DEPOSIT CASH',1), ('saldo-shopee','ShopeePay','SALDO SHOPEE',2), ('saldo-lalamove','Lalamove','SALDO LALAMOVE',3);
create table public.cash_month_balances (
 id uuid primary key default gen_random_uuid(), account_id text not null references public.cash_accounts,
 period text not null check(period ~ '^[0-9]{4}-(0[1-9]|1[012])$'), ending_balance bigint not null check(ending_balance>=0),
 proof jsonb not null, note text, revision int not null default 1, recorded_by uuid not null, recorded_by_name text not null,
 recorded_at timestamptz not null default clock_timestamp(), unique(account_id,period), unique(id,account_id)
);
create table public.cash_topups (
 id uuid primary key default gen_random_uuid(), request_no text not null unique, action_key uuid not null unique,
 account_id text not null references public.cash_accounts, period text not null check(period ~ '^[0-9]{4}-(0[1-9]|1[012])$'),
 amount bigint not null check(amount>0), note text, status text not null default 'SUBMITTED'
 check(status in ('SUBMITTED','APPROVED','PAID','RECEIVED','VALIDATED','REJECTED')), revision int not null default 1,
 balance_id uuid not null, foreign key(balance_id,account_id) references public.cash_month_balances(id,account_id),
 submitted_by uuid not null, submitted_by_name text not null, submitted_at timestamptz not null default clock_timestamp(),
 reviewed_by uuid, reviewed_by_name text, reviewed_at timestamptz,
 paid_by uuid, paid_by_name text, paid_at timestamptz, payment_proof jsonb,
 received_by uuid, received_by_name text, received_at timestamptz, receipt_proof jsonb,
 validated_by uuid, validated_by_name text, validated_at timestamptz,
 rejected_by uuid, rejected_by_name text, rejected_at timestamptz, rejection_reason text
);
create table public.cash_topup_comments (
 id uuid primary key default gen_random_uuid(), topup_id uuid not null references public.cash_topups on delete cascade,
 body text not null check(length(trim(body)) between 1 and 2000), author uuid not null, author_name text not null, created_at timestamptz not null default clock_timestamp()
);
create index on public.cash_topup_comments(topup_id,created_at);
create table public.bank_mutation_imports (
 id uuid primary key default gen_random_uuid(), bank text not null check(bank in ('BCA','BRI')), account_no text not null,
 file_name text not null, total int not null, inserted int not null, duplicate int not null, settled int not null,
 imported_by uuid not null, imported_by_name text not null, imported_at timestamptz not null default clock_timestamp()
);
create table public.bank_mutations (
 id uuid primary key default gen_random_uuid(), import_id uuid not null references public.bank_mutation_imports,
 fingerprint text not null unique, occurrence int not null check(occurrence>0), bank text not null check(bank in ('BCA','BRI')),
 account_no text not null default '', date date not null, pending boolean not null, description text not null, branch text,
 amount numeric(16,2) not null check(amount>0), direction text not null check(direction in ('DEBIT','CREDIT')),
 balance numeric(16,2), raw jsonb not null, settled_raw jsonb, source_file text not null,
 imported_by uuid not null, imported_by_name text not null, imported_at timestamptz not null default clock_timestamp(),
 ignored_by uuid, ignored_by_name text, ignored_at timestamptz
);
create index on public.bank_mutations(date desc,imported_at desc,id);
create index on public.bank_mutations(bank,account_no,amount,direction,occurrence,date);
create table public.bank_mutation_matches (
 id uuid primary key default gen_random_uuid(), mutation_id uuid not null references public.bank_mutations on delete restrict,
 expense_id bigint unique references public.expense_entries, topup_id uuid unique references public.cash_topups,
 invoice_payment_id uuid unique references public.invoice_payments, check(num_nonnulls(expense_id,topup_id,invoice_payment_id)=1),
 matched_by uuid not null, matched_by_name text not null, matched_at timestamptz not null default clock_timestamp()
);
create index on public.bank_mutation_matches(mutation_id);
alter table public.cash_accounts enable row level security;
alter table public.cash_month_balances enable row level security;
alter table public.cash_topups enable row level security;
alter table public.cash_topup_comments enable row level security;
alter table public.bank_mutation_imports enable row level security;
alter table public.bank_mutations enable row level security;
alter table public.bank_mutation_matches enable row level security;
revoke all on public.cash_accounts, public.cash_month_balances, public.cash_topups, public.cash_topup_comments, public.bank_mutation_imports, public.bank_mutations, public.bank_mutation_matches from public, anon, authenticated, service_role;
create trigger control_log after insert or update or delete on public.cash_month_balances for each row execute function public.control_capture('account_id,period,ending_balance,revision','id');
create trigger control_log after insert or update or delete on public.cash_topups for each row execute function public.control_capture('request_no,account_id,period,amount,status,revision,rejection_reason','id');
create trigger control_log after insert or update or delete on public.bank_mutation_imports for each row execute function public.control_capture('bank,total,inserted,duplicate,settled','id');
create trigger control_log after insert or update or delete on public.bank_mutation_matches for each row execute function public.control_capture('mutation_id,expense_id,topup_id,invoice_payment_id','id');

-- Private projections: the same source amounts and titles feed candidates and existing matches.
create view public.finance_desk_sources as
 select 'EXPENSE'::text kind,e.id::text ref,'DEBIT'::text direction,e.entry_date dt,
  coalesce(nullif(e.nama_barang,''),e.item_name,'Expense') title,concat_ws(' · ',coalesce(nullif(e.vendor_name,''),staff.pic_penjahit),e.flow_transaction) subtitle,e.total_payment amount
 from public.expense_entries e left join public.register_penjahit staff on staff.id=e.staff_id where not exists(select from public.cash_accounts c where c.flow=e.flow_transaction) and e.entry_date is not null
 union all
 select 'TOPUP',t.id::text,'DEBIT',(t.paid_at at time zone 'Asia/Jakarta')::date,c.name,t.request_no||' · '||t.period,t.amount
 from public.cash_topups t join public.cash_accounts c on c.id=t.account_id where t.status in ('PAID','RECEIVED','VALIDATED')
 union all
 select 'INVOICE_PAYMENT',p.id::text,'CREDIT',p.payment_date,coalesce(i.invoice_code,'Invoice'),i.client_name,p.amount
 from public.invoice_payments p join public.invoices i on i.id=p.invoice_id;
create view public.finance_desk_links as
 select m.*,case when expense_id is not null then 'EXPENSE' when topup_id is not null then 'TOPUP' else 'INVOICE_PAYMENT' end kind,
  coalesce(expense_id::text,topup_id::text,invoice_payment_id::text) ref from public.bank_mutation_matches m;
revoke all on public.finance_desk_sources, public.finance_desk_links from public, anon, authenticated, service_role;

create function public.finance_desk_require(p_module text, p_write boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare a uuid:=auth.uid();
begin
 if not exists(select from public.profiles where id=a and role in ('owner','finance')) then
  raise exception 'DASHBOARD_ACCESS_DENIED' using errcode='42501';
 end if;
 perform public.dashboard_access_require(p_module,p_write);
 return a;
end
$$;
revoke all on function public.finance_desk_require(text,boolean) from public, anon, authenticated, service_role;

create function public.finance_desk_name(a uuid) returns text
language sql security definer set search_path = public as $$
select coalesce(nullif(display_name,''),username,id::text) from public.profiles where id=a
$$;
revoke all on function public.finance_desk_name(uuid) from public, anon, authenticated, service_role;

create function public.finance_desk_keys(j jsonb, spec jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare k text; typ text;
begin
 if jsonb_typeof(j) is distinct from 'object' then raise exception 'INVALID_INPUT: object'; end if;
 for k in select jsonb_object_keys(j) loop
  if not spec ? k then raise exception 'INVALID_INPUT: %',k; end if;
 end loop;
 for k,typ in select * from jsonb_each_text(spec) loop
  if coalesce(jsonb_typeof(j->k),'null')='null' and right(typ,1)='?' then continue; end if;
  if jsonb_typeof(j->k) is distinct from rtrim(typ,'?') then raise exception 'INVALID_INPUT: %',k; end if;
 end loop;
end
$$;
revoke all on function public.finance_desk_keys(jsonb,jsonb) from public, anon, authenticated, service_role;

create function public.finance_desk_date(s text, field text) returns date
language plpgsql security definer set search_path = public as $$
begin
 if s !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'INVALID_INPUT: %',field; end if;
 return s::date;
exception when data_exception then raise exception 'INVALID_INPUT: %',field;
end
$$;
revoke all on function public.finance_desk_date(text,text) from public, anon, authenticated, service_role;

create function public.finance_desk_uuid(s text, field text) returns uuid
language plpgsql security definer set search_path = public as $$
begin return s::uuid; exception when data_exception then raise exception 'INVALID_INPUT: %',field; end
$$;
revoke all on function public.finance_desk_uuid(text,text) from public, anon, authenticated, service_role;

create function public.finance_desk_period(p text) returns void
language plpgsql security definer set search_path = public as $$
begin
 if not pg_try_advisory_xact_lock_shared(626019,6) then raise exception 'Periode sedang diproses. Coba lagi.'; end if;
 if exists(select from public.bulan_status where bulan=(p||'-01')::date and status='final') then
  raise exception 'Periode % sudah ditutup.',to_char((p||'-01')::date,'MM/YYYY');
 end if;
end
$$;
revoke all on function public.finance_desk_period(text) from public, anon, authenticated, service_role;

create function public.finance_desk_balance(b public.cash_month_balances) returns jsonb
language sql security definer set search_path = public as $$
select jsonb_build_object('id',b.id,'accountId',b.account_id,'period',b.period,'endingBalance',b.ending_balance,
 'note',b.note,'hasProof',b.proof is not null,'revision',b.revision,'recordedBy',b.recorded_by_name,'recordedAt',b.recorded_at)
$$;
revoke all on function public.finance_desk_balance(public.cash_month_balances) from public, anon, authenticated, service_role;

create function public.finance_desk_topup(t public.cash_topups) returns jsonb
language sql security definer set search_path = public as $$
select jsonb_build_object('id',t.id,'requestNo',t.request_no,'accountId',t.account_id,'period',t.period,'amount',t.amount,
 'note',t.note,'status',t.status,'revision',t.revision,'balanceId',t.balance_id,
 'submittedById',t.submitted_by,'submittedBy',t.submitted_by_name,'submittedAt',t.submitted_at,
 'reviewedBy',t.reviewed_by_name,'reviewedAt',t.reviewed_at,'paidBy',t.paid_by_name,'paidAt',t.paid_at,'hasPaymentProof',t.payment_proof is not null,
 'receivedBy',t.received_by_name,'receivedAt',t.received_at,'hasReceiptProof',t.receipt_proof is not null,
 'validatedBy',t.validated_by_name,'validatedAt',t.validated_at,'rejectedBy',t.rejected_by_name,'rejectedAt',t.rejected_at,
 'rejectionReason',t.rejection_reason,'commentCount',(select count(*) from public.cash_topup_comments where topup_id=t.id))
$$;
revoke all on function public.finance_desk_topup(public.cash_topups) from public, anon, authenticated, service_role;

create function public.cash_overview() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('kas-kecil',false);
begin
 return jsonb_build_object(
  'accounts',array(select jsonb_build_object('id',id,'name',name,'flow',flow) from public.cash_accounts where active order by sort),
  'balances',array(select public.finance_desk_balance(b) from public.cash_month_balances b order by period desc),
  'topups',array(select public.finance_desk_topup(t) from public.cash_topups t order by submitted_at desc),
  'spend',array(select jsonb_build_object('accountId',c.id,'period',to_char(e.entry_date,'YYYY-MM'),'total',sum(e.total_payment),'count',count(*))
   from public.cash_accounts c join public.expense_entries e on e.flow_transaction=c.flow where e.entry_date is not null
   group by c.id,to_char(e.entry_date,'YYYY-MM')));
end
$$;
revoke all on function public.cash_overview() from public, anon, authenticated, service_role;
grant execute on function public.cash_overview() to authenticated;

create function public.cash_movements(p_account text, p_period text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('kas-kecil',false);
d date:=public.finance_desk_date(p_period||'-01','period');
begin
 return to_jsonb(array(select jsonb_build_object('id',e.id::text,'date',e.entry_date,'item',e.item_name,'goods',e.nama_barang,
  'vendor',coalesce(nullif(e.vendor_name,''),(select pic_penjahit from public.register_penjahit where id=e.staff_id)),'note',e.note,'amount',e.total_payment) from public.expense_entries e join public.cash_accounts c on c.flow=e.flow_transaction
  where c.id=p_account and e.entry_date>=d and e.entry_date<d+interval '1 month' order by e.entry_date desc,e.id desc));
end
$$;
revoke all on function public.cash_movements(text,text) from public, anon, authenticated, service_role;
grant execute on function public.cash_movements(text,text) to authenticated;

create function public.cash_month_close(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('kas-kecil',true);
c text:=p_input->>'accountId'; p text:=p_input->>'period'; b public.cash_month_balances;
 f jsonb:=nullif(p_input->'proof','null'); n numeric;
begin
 perform public.finance_desk_keys(p_input,'{"accountId":"string","period":"string","endingBalance":"number","note":"string?","proof":"object?","expectedRevision":"number?"}');
 if public.finance_desk_date(p||'-01','period')>(now() at time zone 'Asia/Jakarta')::date then raise exception 'INVALID_INPUT: period'; end if;
 n:=(p_input->>'endingBalance')::numeric;
 if n not between 0 and 9007199254740991 or trunc(n)<>n then raise exception 'INVALID_INPUT: endingBalance'; end if;
 if not exists(select from public.cash_accounts where id=c and active) then raise exception 'INVALID_INPUT: accountId'; end if;
 perform public.finance_desk_period(p);
 perform pg_advisory_xact_lock(hashtextextended(c||p,0));
 select * into b from public.cash_month_balances where account_id=c and period=p for update;
 if (p_input->>'expectedRevision')::numeric is distinct from b.revision then raise exception 'STALE_STATE'; end if;
 if f is not null then
  perform public.finance_desk_keys(f,'{"name":"string","dataUrl":"string"}');
  perform public.expense_check_attachment(f); elsif b.id is null then raise exception 'PROOF_REQUIRED'; end if;
 insert into public.cash_month_balances(account_id,period,ending_balance,proof,note,recorded_by,recorded_by_name)
 values(c,p,n,coalesce(f,b.proof),p_input->>'note',a,public.finance_desk_name(a))
 on conflict(account_id,period) do update set ending_balance=n,proof=excluded.proof,note=excluded.note,
  recorded_by=a,recorded_by_name=excluded.recorded_by_name,recorded_at=clock_timestamp(),revision=b.revision+1 returning * into b;
 return public.finance_desk_balance(b);
end
$$;
revoke all on function public.cash_month_close(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.cash_month_close(jsonb) to authenticated;

create function public.cash_topup_submit(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('kas-kecil',true);
c text:=p_input->>'accountId'; p text:=p_input->>'period'; k uuid; b uuid; t public.cash_topups; n numeric; prefix text; seq int;
begin
 perform public.finance_desk_keys(p_input,'{"accountId":"string","period":"string","amount":"number","note":"string?","balanceId":"string","actionKey":"string"}');
 perform public.finance_desk_date(p||'-01','period');
 k:=public.finance_desk_uuid(p_input->>'actionKey','actionKey'); b:=public.finance_desk_uuid(p_input->>'balanceId','balanceId');
 n:=(p_input->>'amount')::numeric;
 if n not between 1 and 9007199254740991 or trunc(n)<>n then raise exception 'INVALID_INPUT: amount'; end if;
 perform pg_advisory_xact_lock(hashtextextended(k::text,0));
 select * into t from public.cash_topups where action_key=k;
 if found then
  if (t.submitted_by,t.account_id,t.period,t.amount,t.balance_id,t.note) is distinct from (a,c,p,n::bigint,b,p_input->>'note') then raise exception 'STALE_STATE'; end if;
  return public.finance_desk_topup(t);
 end if;
 if not exists(select from public.cash_month_balances m join public.cash_accounts w on w.id=m.account_id where m.id=b and m.account_id=c and m.period<=p and w.active) then raise exception 'INVALID_INPUT: balanceId'; end if;
 prefix:='KK-'||left(p,4)||'-';
 perform pg_advisory_xact_lock(hashtextextended(prefix,0));
 select coalesce(max(substr(request_no,9)::int),0)+1 into seq from public.cash_topups where request_no like prefix||'%';
 insert into public.cash_topups(request_no,action_key,account_id,period,amount,note,balance_id,submitted_by,submitted_by_name)
 values(prefix||lpad(seq::text,greatest(4,length(seq::text)),'0'),k,c,p,n,p_input->>'note',b,a,public.finance_desk_name(a)) returning * into t;
 return public.finance_desk_topup(t);
end
$$;
revoke all on function public.cash_topup_submit(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.cash_topup_submit(jsonb) to authenticated;

create function public.cash_topup_step(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('kas-kecil',true);
t public.cash_topups; who text:=public.finance_desk_name(a); r text; reject boolean; f jsonb:=nullif(p_input->'proof','null'); why text:=regexp_replace(p_input->>'reason','^[[:space:]]+|[[:space:]]+$','','g');
begin
 perform public.finance_desk_keys(p_input,'{"id":"string","expectedStatus":"string","expectedRevision":"number","action":"string","reason":"string?","proof":"object?"}');
 if p_input->>'action' not in ('advance','reject') then raise exception 'INVALID_INPUT: action'; end if;
 reject:=p_input->>'action'='reject';
 select role into r from public.profiles where id=a;
 select * into t from public.cash_topups where id=public.finance_desk_uuid(p_input->>'id','id') for update;
 if not found then raise exception 'NOT_FOUND'; end if;
 if t.status<>p_input->>'expectedStatus' or t.revision<>(p_input->>'expectedRevision')::numeric or t.status in ('REJECTED','VALIDATED') then raise exception 'STALE_STATE'; end if;
 if (t.status in ('SUBMITTED','APPROVED') and r<>'owner') or (t.status='RECEIVED' and r<>'finance')
  or (t.status='PAID' and not reject and r<>'finance' and t.submitted_by<>a) then raise exception 'FORBIDDEN: %',t.status; end if;
 if reject and coalesce(why,'')='' then raise exception 'REASON_REQUIRED'; end if;
 if reject and exists(select from public.bank_mutation_matches where topup_id=t.id) then raise exception 'RECONCILED_LOCKED'; end if;
 if (reject and t.status in ('PAID','RECEIVED')) or (not reject and t.status='APPROVED') then perform public.finance_desk_period(t.period); end if;
 if not reject and t.status in ('APPROVED','PAID') then
  if f is null then raise exception 'PROOF_REQUIRED'; end if;
  perform public.finance_desk_keys(f,'{"name":"string","dataUrl":"string"}');
  perform public.expense_check_attachment(f);
 end if;
 if reject then
  update public.cash_topups set status='REJECTED',revision=revision+1,rejected_by=a,rejected_by_name=who,rejected_at=clock_timestamp(),rejection_reason=why where id=t.id returning * into t;
 elsif t.status='SUBMITTED' then
  update public.cash_topups set status='APPROVED',revision=revision+1,reviewed_by=a,reviewed_by_name=who,reviewed_at=clock_timestamp() where id=t.id returning * into t;
 elsif t.status='APPROVED' then
  update public.cash_topups set status='PAID',revision=revision+1,paid_by=a,paid_by_name=who,paid_at=clock_timestamp(),payment_proof=f where id=t.id returning * into t;
 elsif t.status='PAID' then
  update public.cash_topups set status='RECEIVED',revision=revision+1,received_by=a,received_by_name=who,received_at=clock_timestamp(),receipt_proof=f where id=t.id returning * into t;
 else
  update public.cash_topups set status='VALIDATED',revision=revision+1,validated_by=a,validated_by_name=who,validated_at=clock_timestamp() where id=t.id returning * into t;
 end if;
 return public.finance_desk_topup(t);
end
$$;
revoke all on function public.cash_topup_step(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.cash_topup_step(jsonb) to authenticated;

create function public.cash_file(p_kind text, p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('kas-kecil',false);
begin
 case p_kind
  when 'balance' then return (select proof->>'dataUrl' from public.cash_month_balances where id=p_id);
  when 'payment' then return (select payment_proof->>'dataUrl' from public.cash_topups where id=p_id);
  when 'receipt' then return (select receipt_proof->>'dataUrl' from public.cash_topups where id=p_id);
  else raise exception 'INVALID_INPUT: kind';
 end case;
end
$$;
revoke all on function public.cash_file(text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.cash_file(text,uuid) to authenticated;

create function public.cash_topup_comments(p_topup uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('kas-kecil',false);
begin return to_jsonb(array(select jsonb_build_object('id',id,'body',body,'author',author_name,'createdAt',created_at) from public.cash_topup_comments where topup_id=p_topup order by created_at,id));
end
$$;
revoke all on function public.cash_topup_comments(uuid) from public, anon, authenticated, service_role;
grant execute on function public.cash_topup_comments(uuid) to authenticated;

create function public.cash_topup_comment_add(p_topup uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('kas-kecil',true);
j jsonb;
begin
 if coalesce(length(regexp_replace(p_body,'^[[:space:]]+|[[:space:]]+$','','g')),0) not between 1 and 2000 then raise exception 'INVALID_INPUT: body'; end if;
 if not exists(select from public.cash_topups where id=p_topup) then raise exception 'NOT_FOUND'; end if;
 insert into public.cash_topup_comments(topup_id,body,author,author_name) values(p_topup,regexp_replace(p_body,'^[[:space:]]+|[[:space:]]+$','','g'),a,public.finance_desk_name(a)) returning jsonb_build_object('id',id,'body',body,'author',author_name,'createdAt',created_at) into j;
 return j;
end
$$;
revoke all on function public.cash_topup_comment_add(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.cash_topup_comment_add(uuid,text) to authenticated;

create function public.bank_mutation_import(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('mutasi-bank',true);
bk text:=p_input->>'bank'; acct text:=trim(p_input->>'accountNo'); file text:=trim(p_input->>'fileName');
 who text:=public.finance_desk_name(a); batch uuid; total_rows int; added int:=0; booked int:=0;
 rec record; j jsonb; pend boolean; d date; amt numeric; bal numeric; fp text; target uuid;
begin
 perform public.finance_desk_keys(p_input,'{"bank":"string","accountNo":"string","fileName":"string","rows":"array"}');
 if bk not in ('BCA','BRI') then raise exception 'INVALID_INPUT: bank'; end if;
 if length(acct)>100 or acct !~ '^[0-9]*$' then raise exception 'INVALID_INPUT: accountNo'; end if;
 if file='' then raise exception 'INVALID_INPUT: fileName'; end if;
 total_rows:=jsonb_array_length(p_input->'rows');
 if total_rows not between 1 and 5000 then raise exception 'INVALID_INPUT: rows'; end if;
 perform pg_advisory_xact_lock(hashtextextended(bk||acct,0));
 insert into public.bank_mutation_imports(bank,account_no,file_name,total,inserted,duplicate,settled,imported_by,imported_by_name)
 values(bk,acct,file,total_rows,0,0,0,a,who) returning id into batch;
 -- Count identical lines within this file, independently of file name and the bank's running balance.
 for rec in select value, row_number() over(partition by value->'date',value->'description',value->'amount',value->'direction' order by ord) as nth
  from jsonb_array_elements(p_input->'rows') with ordinality as lines(value,ord) order by ord loop
  j:=rec.value;
  perform public.finance_desk_keys(j,'{"date":"string?","pending":"boolean","description":"string","branch":"string?","amount":"number","direction":"string","balance":"number?","raw":"object"}');
  if exists(select from jsonb_each(j->'raw') where jsonb_typeof(value)<>'string') then raise exception 'INVALID_INPUT: raw'; end if;
  pend:=(j->>'pending')::boolean;
  if pend is distinct from ((j->>'date') is null) then raise exception 'INVALID_INPUT: date'; end if;
  d:=case when pend then (now() at time zone 'Asia/Jakarta')::date else public.finance_desk_date(j->>'date','date') end;
  amt:=(j->>'amount')::numeric; bal:=(j->>'balance')::numeric;
  if amt<=0 or round(amt,2)<>amt or amt>=1e14 then raise exception 'INVALID_INPUT: amount'; end if;
  if abs(bal)>=1e14 or round(bal,2)<>bal then raise exception 'INVALID_INPUT: balance'; end if;
  if j->>'direction' not in ('DEBIT','CREDIT') then raise exception 'INVALID_INPUT: direction'; end if;
  if trim(j->>'description')='' then raise exception 'INVALID_INPUT: description'; end if;
  fp:=encode(sha256(convert_to(jsonb_build_array(bk,acct,d,pend,j->>'description',amt::numeric(16,2),j->>'direction',rec.nth)::text,'UTF8')),'hex');
  if exists(select from public.bank_mutations where fingerprint=fp) then continue; end if;
  select m.id into target from public.bank_mutations m where m.bank=bk and m.account_no=acct and m.direction=j->>'direction'
    and m.amount=amt and m.description=j->>'description' and m.occurrence=rec.nth and m.date between d-7 and d+7 and (pend or m.pending)
    order by abs(m.date-d),m.imported_at,m.id limit 1 for update;
  if found then
   if not pend then
    -- Preserve original PEND evidence, importer, identity and matches.
    update public.bank_mutations set pending=false,date=d,fingerprint=fp,branch=j->>'branch',balance=bal,settled_raw=j->'raw' where id=target;
    booked:=booked+1;
   end if;
  else
   insert into public.bank_mutations(import_id,fingerprint,occurrence,bank,account_no,date,pending,description,branch,amount,direction,balance,raw,source_file,imported_by,imported_by_name)
    values(batch,fp,rec.nth,bk,acct,d,pend,j->>'description',j->>'branch',amt,j->>'direction',bal,j->'raw',file,a,who);
   added:=added+1;
  end if;
 end loop;
 update public.bank_mutation_imports set inserted=added,duplicate=total_rows-added-booked,settled=booked where id=batch;
 return jsonb_build_object('total',total_rows,'inserted',added,'duplicate',total_rows-added-booked,'settled',booked);
end
$$;
revoke all on function public.bank_mutation_import(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.bank_mutation_import(jsonb) to authenticated;

create function public.finance_desk_mutation(m public.bank_mutations) returns jsonb
language sql security definer set search_path = public as $$
select jsonb_build_object('id',m.id,'bank',m.bank,'accountNo',m.account_no,'date',m.date,'pending',m.pending,
 'description',m.description,'branch',m.branch,'amount',m.amount,'direction',m.direction,'balance',m.balance,
 'sourceFile',m.source_file,'importedBy',m.imported_by_name,'importedAt',m.imported_at,
 'status',case when count(*)>0 then 'RECONCILED' when m.ignored_at is not null then 'IGNORED' else 'UNMATCHED' end,
 'ignoredBy',m.ignored_by_name,'ignoredAt',m.ignored_at,
 'matches',coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',s.kind,'refId',s.ref,'date',s.dt,'title',s.title,'subtitle',s.subtitle,
  'amount',s.amount,'matchedBy',l.matched_by_name,'matchedAt',l.matched_at) order by l.matched_at,l.id),'[]'))
 from public.finance_desk_links l join public.finance_desk_sources s using(kind,ref) where l.mutation_id=m.id
$$;
revoke all on function public.finance_desk_mutation(public.bank_mutations) from public, anon, authenticated, service_role;

create function public.bank_mutation_list(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
lo date; hi date; result jsonb;
begin
 begin perform public.finance_desk_require('mutasi-bank',false);
 exception when insufficient_privilege then perform public.finance_desk_require('rekonsiliasi',false); end;
 perform public.finance_desk_keys(p_input,'{"from":"string?","to":"string?"}');
 lo:=public.finance_desk_date(p_input->>'from','from'); hi:=public.finance_desk_date(p_input->>'to','to');
 if lo>hi then raise exception 'INVALID_INPUT: to'; end if;
 with page as materialized (select m as row_data,row_number() over(order by date desc,imported_at desc,id) rn from public.bank_mutations m
  where (lo is null or date>=lo) and (hi is null or date<=hi) order by date desc,imported_at desc,id limit 5001)
 select jsonb_build_object('items',coalesce(jsonb_agg(public.finance_desk_mutation(row_data) order by rn) filter(where rn<=5000),'[]'),'truncated',count(*)>5000) into result from page;
 return result;
end
$$;
revoke all on function public.bank_mutation_list(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.bank_mutation_list(jsonb) to authenticated;

create function public.bank_reconcile_candidates() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('rekonsiliasi',false);
begin
 return jsonb_build_object('items',array(select jsonb_build_object('kind',kind,'refId',ref,'direction',direction,'date',dt,'title',title,'subtitle',subtitle,'amount',amount)
  from public.finance_desk_sources s where not exists(select from public.finance_desk_links l where l.kind=s.kind and l.ref=s.ref) order by dt desc,kind,ref),
 'pending',array(select jsonb_build_object('refId',id::text,'requestNo',request_no,'stage',stage,'date',coalesce(nullif(payload->>'entry_date',''),to_char(created_at at time zone 'Asia/Jakarta','YYYY-MM-DD')),
  'title',coalesce(nullif(payload->>'nama_barang',''),payload->>'item_name','Expense'),'subtitle',concat_ws(' · ',coalesce(nullif(payload->>'vendor_name',''),(select pic_penjahit from public.register_penjahit where id::text=payload->>'staff_id')),payload->>'flow_transaction'),
  'amount',coalesce((payload->>'total_payment')::numeric,(payload->>'total')::numeric)) from public.expense_approvals e where stage in ('REVIEW','PAYMENT','RECEIVE','FINANCE')
  and expense_id is null and not exists(select from public.cash_accounts c where c.flow=e.payload->>'flow_transaction') order by created_at desc));
end
$$;
revoke all on function public.bank_reconcile_candidates() from public, anon, authenticated, service_role;
grant execute on function public.bank_reconcile_candidates() to authenticated;

create function public.bank_mutation_match(p_mutation uuid, p_kind text, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('rekonsiliasi',true);
m public.bank_mutations; e bigint; t uuid; i uuid; dir text;
begin
 select * into m from public.bank_mutations where id=p_mutation for update;
 if not found then raise exception 'NOT_FOUND'; end if;
 if m.ignored_at is not null then raise exception 'MUTATION_IGNORED'; end if;
 case p_kind
  when 'EXPENSE' then select id into e from public.expense_entries where id::text=p_ref for update;
  when 'TOPUP' then select id into t from public.cash_topups where id::text=p_ref for update;
  when 'INVOICE_PAYMENT' then select id into i from public.invoice_payments where id::text=p_ref for update;
  else raise exception 'NOT_RECONCILABLE';
 end case;
 select direction into dir from public.finance_desk_sources where kind=p_kind and ref=p_ref;
 if dir is null then raise exception 'NOT_RECONCILABLE'; end if;
 if dir<>m.direction then raise exception 'DIRECTION_MISMATCH'; end if;
 insert into public.bank_mutation_matches(mutation_id,expense_id,topup_id,invoice_payment_id,matched_by,matched_by_name)
 values(p_mutation,e,t,i,a,public.finance_desk_name(a)) on conflict do nothing;
 if not found then raise exception 'ALREADY_MATCHED'; end if;
 return public.finance_desk_mutation(m);
end
$$;
revoke all on function public.bank_mutation_match(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.bank_mutation_match(uuid,text,text) to authenticated;

create function public.bank_mutation_unmatch(p_match uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('rekonsiliasi',true);
m public.bank_mutations;
begin
 select * into m from public.bank_mutations where id=(select mutation_id from public.bank_mutation_matches where id=p_match) for update;
 delete from public.bank_mutation_matches where id=p_match;
 if not found then raise exception 'NOT_FOUND'; end if;
 return public.finance_desk_mutation(m);
end
$$;
revoke all on function public.bank_mutation_unmatch(uuid) from public, anon, authenticated, service_role;
grant execute on function public.bank_mutation_unmatch(uuid) to authenticated;

create function public.bank_mutation_ignore(p_ids uuid[], p_ignored boolean) returns int
language plpgsql security definer set search_path = public as $$
declare a uuid:=public.finance_desk_require('rekonsiliasi',true);
n int;
begin
 if coalesce(cardinality(p_ids),0)=0 or array_position(p_ids,null) is not null or p_ignored is null then raise exception 'INVALID_INPUT: ids'; end if;
 perform id from public.bank_mutations where id=any(p_ids) order by id for update;
 get diagnostics n=row_count;
 if n<>(select count(distinct x) from unnest(p_ids) x) then raise exception 'NOT_FOUND'; end if;
 if p_ignored and exists(select from public.bank_mutation_matches where mutation_id=any(p_ids)) then raise exception 'MUTATION_MATCHED'; end if;
 update public.bank_mutations set ignored_by=case when p_ignored then a end,ignored_by_name=case when p_ignored then public.finance_desk_name(a) end,
  ignored_at=case when p_ignored then clock_timestamp() end where id=any(p_ids) and (ignored_at is not null)<>p_ignored;
 get diagnostics n=row_count;
 return n;
end
$$;
revoke all on function public.bank_mutation_ignore(uuid[],boolean) from public, anon, authenticated, service_role;
grant execute on function public.bank_mutation_ignore(uuid[],boolean) to authenticated;

create function public.finance_desk_lock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if tg_table_name='expense_entries' then
  if exists(select from public.bank_mutation_matches where expense_id=old.id) and
   (tg_op='DELETE' or new.total_payment is distinct from old.total_payment or new.entry_date is null or exists(select from public.cash_accounts where flow=new.flow_transaction)) then raise exception 'RECONCILED_LOCKED'; end if;
 elsif tg_table_name='invoice_payments' then
  if exists(select from public.bank_mutation_matches where invoice_payment_id=old.id) and (tg_op='DELETE' or new.amount is distinct from old.amount) then raise exception 'RECONCILED_LOCKED'; end if;
 elsif exists(select from public.bank_mutation_matches where topup_id=old.id) and
  (tg_op='DELETE' or new.amount is distinct from old.amount or new.status not in ('PAID','RECEIVED','VALIDATED')) then raise exception 'RECONCILED_LOCKED';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end
$$;
revoke all on function public.finance_desk_lock() from public, anon, authenticated, service_role;

create trigger a_reconciled_delete before delete on public.expense_entries for each row execute function public.finance_desk_lock();
create trigger f_reconciled_amount before update on public.expense_entries for each row execute function public.finance_desk_lock();
create trigger a_reconciled_guard before update or delete on public.invoice_payments for each row execute function public.finance_desk_lock();
create trigger a_reconciled_guard before update or delete on public.cash_topups for each row execute function public.finance_desk_lock();
notify pgrst, 'reload schema';
