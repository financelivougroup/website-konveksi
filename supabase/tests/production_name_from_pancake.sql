-- Jalankan setelah migrasi 20261225173500. Semua data uji dibatalkan.
begin;
do $uji$
declare
  lain bigint; own uuid; links jsonb; r record; gagal text[] := '{}';
begin
  select c.id into strict lain from public.register_client c where upper(btrim(c.kode_client)) not in ('01-LVU', '02-CSC') order by c.id limit 1;

  insert into public.production_orders (id, product_note, brand, product_id, product, created_by, created_at)
  select v.id, v.id, c.nama_client, v.sku, v.nama, 'excel-migration:uji', v.waktu::timestamptz
  from (values
    ('uji-nama-1', '01-LVU', 'LVU-UJI-901', 'Nama Order Lama', '2026-01-01'),
    ('uji-nama-2', '01-LVU', 'LVU-UJI-901', 'Nama Order Baru', '2027-01-01'),
    ('uji-nama-3', '01-LVU', 'LVU-UJI-904', 'Hanya Order', '2026-01-01'),
    ('uji-nama-6', '01-LVU', 'LVU-UJI-907', 'Nama Order', '2026-01-01'),
    ('uji-nama-4', null, 'UJI-905', 'Nama Terbaru', '2027-01-01'),
    ('uji-nama-5', null, 'UJI-905', 'Nama Lama', '2026-01-01')
  ) v(id, kode, sku, nama, waktu)
  join public.register_client c on case when v.kode is null then c.id = lain else upper(btrim(c.kode_client)) = v.kode end;

  insert into public.pancake_purchases (id, raw) values ('uji-nama', '{}');
  insert into public.pancake_stock_items (id, purchase_id, raw, product_note, product_custom_id, product_name, date_request, pancake_inserted_at)
  select 'uji-nama-' || row_number() over (), 'uji-nama', '{}', 'PDFF_' || v.sku || '_B-00_PRDN', v.sku, v.nama, v.diminta::timestamp, v.masuk::timestamp
  from (values
    -- Tanggal request yang menentukan, bukan kapan barisnya masuk; nama kosong tidak dihitung.
    ('LVU-UJI-901', 'Nama Pancake Lama', '2026-01-01', '2026-12-31'),
    ('LVU-UJI-901', 'Nama Pancake | LVU-UJI-901', '2026-06-01', '2026-06-01'),
    ('LVU-UJI-901', '  ', '2026-07-01', '2026-07-01'),
    ('LVU-UJI-902', 'Masuk Dulu', '2026-06-01', '2026-06-01 08:00'),
    ('LVU-UJI-902', 'Masuk Terakhir', '2026-06-01', '2026-06-01 09:00'),
    ('CSC-UJI-903', 'Set | CSC-UJI-999', '2026-06-01', '2026-06-01'),
    ('CSC-UJI-906', 'Sheen | CSC-UJI-906', '2026-06-01', '2026-06-01'),
    ('LVU-UJI-907', 'Pancake Tanpa Tanggal', null, null)
  ) v(sku, nama, diminta, masuk);

  for r in
    select v.*, p.product, p.orders, count(*) over (partition by v.sku) as baris
    from (values
      ('nama Pancake terbaru menang atas nama order, tanpa akhiran ID', 'LVU-UJI-901', 'Nama Pancake', 2),
      ('tanggal request sama: yang terakhir masuk', 'LVU-UJI-902', 'Masuk Terakhir', 0),
      ('akhiran Product ID sendiri dibuang', 'CSC-UJI-906', 'Sheen', 0),
      ('akhiran Product ID lain dibiarkan', 'CSC-UJI-903', 'Set | CSC-UJI-999', 0),
      ('nama Pancake tanpa tanggal tetap menang', 'LVU-UJI-907', 'Pancake Tanpa Tanggal', 1),
      ('Livou tanpa data Pancake memakai nama order', 'LVU-UJI-904', 'Hanya Order', 1),
      ('client lain memakai nama order terbaru', 'UJI-905', 'Nama Terbaru', 2)
    ) v(kasus, sku, nama, jumlah)
    left join public.design_production_products() p on p.product_id = v.sku
  loop
    if r.product is distinct from r.nama or r.orders is distinct from r.jumlah or r.baris <> 1 then
      gagal := gagal || format('%s: %s x%s, harus %s x%s', r.kasus, coalesce(r.product, '(tidak ada)'), r.orders, r.nama, r.jumlah);
    end if;
  end loop;

  -- Hitungan order seluruh produk nyata sama dengan jumlah order-nya.
  for r in
    select p.product_id, p.orders, (select count(*) from public.production_orders o where upper(btrim(o.product_id)) = p.product_id
      and lower(btrim(o.brand)) = lower(btrim(p.client)) and btrim(o.product) <> '') as nyata
    from public.design_production_products() p
  loop
    if r.orders <> r.nyata then gagal := gagal || format('hitungan order %s: %s, harus %s', r.product_id, r.orders, r.nyata); end if;
  end loop;

  -- Yang dibaca aplikasi ikut berubah, dan fungsi dalamnya tetap tertutup.
  select p.id into strict own from public.profiles p where p.role = 'owner' order by p.id limit 1;
  perform set_config('request.jwt.claim.sub', own::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);
  set local role authenticated;
  links := public.design_product_links();
  reset role;
  if (select j->>'product' from jsonb_array_elements(links) j where j->>'productId' = 'LVU-UJI-901') is distinct from 'Nama Pancake' then
    gagal := gagal || 'design_product_links() belum memakai nama Pancake'::text;
  end if;
  select p.* into strict r from pg_catalog.pg_proc p where p.oid = 'public.design_production_products()'::regprocedure;
  if not r.prosecdef or r.provolatile <> 's' or r.proconfig is distinct from array['search_path=""']
    or pg_get_function_result(r.oid) <> 'TABLE(client_id bigint, client text, product_id text, product text, orders integer)'
    or has_function_privilege('anon', r.oid, 'execute') or has_function_privilege('authenticated', r.oid, 'execute') then
    gagal := gagal || 'bentuk atau hak akses fungsi berubah'::text;
  end if;

  if gagal <> '{}' then raise exception 'PRODUCTION_NAME_FROM_PANCAKE: %', array_to_string(gagal, ' || '); end if;
end $uji$;
select 'PRODUCTION_NAME_FROM_PANCAKE_OK' as hasil;
rollback;
