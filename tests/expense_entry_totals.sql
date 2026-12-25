-- Gladi trigger `expense_entry_totals`. Semuanya dibatalkan: blok ini selalu
-- berakhir dengan exception, dan `REHEARSAL_PASS` berarti lulus.
do $gladi$
declare o uuid; b public.expense_entries%rowtype; k int;
begin
  select id into o from public.profiles where role='owner' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub',o,'role','authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', o::text, true);
  -- Database yang kolomnya masih GENERATED sudah menghitung sendiri.
  if exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'expense_entries' and column_name = 'total' and is_generated = 'ALWAYS') then
    raise exception 'SUDAH_GENERATED';
  end if;

  execute $create$
create or replace function public.expense_entry_totals() returns trigger
language plpgsql set search_path to '' as $function$
begin
  if tg_op = 'UPDATE' and new.quantity is not distinct from old.quantity
    and new.unit_price is not distinct from old.unit_price
    and coalesce(new.shipping_admin, 0) = coalesce(old.shipping_admin, 0)
    and coalesce(new.discount_cashback, 0) = coalesce(old.discount_cashback, 0) then
    return new;
  end if;
  if tg_op = 'UPDATE' or new.total is null then
    new.total := round(new.quantity * new.unit_price);
  end if;
  if tg_op = 'UPDATE' or new.total_payment is null then
    new.total_payment := round(new.quantity * new.unit_price + coalesce(new.shipping_admin, 0) - coalesce(new.discount_cashback, 0));
  end if;
  return new;
end $function$
  $create$;
  revoke all on function public.expense_entry_totals() from public, anon, authenticated;
  drop trigger if exists expense_entry_totals on public.expense_entries;
  create trigger expense_entry_totals before insert or update on public.expense_entries
    for each row execute function public.expense_entry_totals();

  update public.expense_entries set nama_barang='uji', shipping_admin=1778, discount_cashback=0 where id=261 returning * into b;
  if b.total<>172470 or b.total_payment<>172470 then raise exception 'GAGAL: ganti nama mengubah total % %', b.total, b.total_payment; end if;
  update public.expense_entries set unit_price=30000 where id=261 returning * into b;
  if b.total<>240000 or b.total_payment<>241778 then raise exception 'GAGAL: harga % %', b.total, b.total_payment; end if;
  update public.expense_entries set discount_cashback=1778 where id=261 returning * into b;
  if b.total<>240000 or b.total_payment<>240000 then raise exception 'GAGAL: diskon % %', b.total, b.total_payment; end if;
  insert into public.expense_entries(entry_date,type_name,main_category_name,sub_category_name,item_name,category_path,note,vendor_name,quantity,unit_price,shipping_admin,discount_cashback,flow_transaction,nama_barang,pic)
  values('2026-12-25','EXPENSE','MANPOWER','BENEFIT','','EXPENSE > MANPOWER > BENEFIT','uji','uji',1,55000,0,0,'Cash','uji','uji') returning * into b;
  if b.total is distinct from 55000 or b.total_payment is distinct from 55000 then raise exception 'GAGAL: tanpa total % %', b.total, b.total_payment; end if;
  insert into public.expense_entries(entry_date,type_name,main_category_name,sub_category_name,item_name,category_path,note,vendor_name,quantity,unit_price,flow_transaction,nama_barang,pic,total,total_payment)
  values('2026-12-25','EXPENSE','X','Y','','X > Y','uji','uji',8,22500,'Cash','uji','uji',172470,172470) returning * into b;
  if b.total<>172470 or b.total_payment<>172470 then raise exception 'GAGAL: total impor tertimpa %', b.total; end if;
  select count(*) into k from public.expense_entries where total is null or total_payment is null;
  raise exception 'REHEARSAL_PASS total ikut harga, impor tidak tertimpa, null=%', k;
end $gladi$;
