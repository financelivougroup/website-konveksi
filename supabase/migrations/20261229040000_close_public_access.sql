-- Khusus live. Database dev memakai pratinjau tanpa login, jadi jangan dipasang di sana.

-- Tabel ini dulu tanpa RLS: terbaca tanpa login, dan sebagian besar bisa diubah oleh akun mana pun.
-- Aplikasi memakainya hanya lewat fungsi SECURITY DEFINER, jadi akses langsungnya ditutup.
do $$
declare t text;
begin
  foreach t in array array[
    'app_settings','audit_logs','deleted_business_references','deletion_cleanup_jobs','excel_migration_rows','excel_migration_source',
    'master_raw_data','staff_settlement_release','v_produksi_harian','backup_20261123_daftar_libur','backup_20261123_excel_migration',
    'backup_20261123_expense_entries','backup_20261123_master','backup_20261123_master_imports','backup_20261123_production_orders',
    'backup_20261123_raw_product_monitoring','backup_20261123_target_jahit','backup_20261123_variations','backup_20261123_work_orders'
  ] loop
    if to_regclass(format('public.%I', t)) is null then continue; end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- GoTrue masih menerima pendaftaran umum. Akun baru hanya sah bila Owner membuatnya di Atur Akses, yang
-- mengisi profilnya dalam transaksi yang sama. Selain itu penyimpanannya dibatalkan.
create or replace function public.require_provisioned_account() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select from public.profiles where id = new.id) then
    raise exception 'SIGNUP_DISABLED' using errcode = '42501';
  end if;
  return null;
end $$;
alter function public.require_provisioned_account() owner to postgres;
revoke all on function public.require_provisioned_account() from public, anon, authenticated, service_role;
drop trigger if exists require_provisioned_account on auth.users;
create constraint trigger require_provisioned_account after insert on auth.users
  deferrable initially deferred for each row execute function public.require_provisioned_account();

-- Profil dibaca langsung sesudah login, dan hanya oleh akun yang punya profil.
alter table public.profiles enable row level security;
revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using ((select public.dashboard_access_me()) is not null);

notify pgrst, 'reload schema';
