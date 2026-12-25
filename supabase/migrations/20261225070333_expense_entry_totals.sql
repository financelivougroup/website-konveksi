-- Total biaya mengikuti jumlah, harga, ongkir, dan diskonnya.
--
-- Semula `total` dan `total_payment` kolom GENERATED. Sejak impor Excel keduanya
-- kolom biasa (nilai yang benar-benar dibayar bisa beda dari jumlah x harga),
-- tetapi layanan edit dan pembayaran benefit tetap mengandalkan database untuk
-- menghitungnya. Akibatnya total tidak berubah saat harga diedit, dan catatan
-- benefit tersimpan tanpa total.
--
-- Trigger ini menghitung ulang HANYA saat salah satu angkanya berubah, atau saat
-- catatan baru datang tanpa total. Total hasil impor tidak ditimpa.
do $migration$
begin
  -- Database yang kolomnya masih GENERATED sudah menghitung sendiri.
  if exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'expense_entries' and column_name = 'total' and is_generated = 'ALWAYS') then
    return;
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
end $migration$;
