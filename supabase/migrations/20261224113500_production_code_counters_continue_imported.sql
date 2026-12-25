-- Penghitung kode produksi tidak pernah diisi dari order hasil import, sehingga order
-- berikutnya mengulang G0001 dan B01. Kode produksi tidak bisa diubah setelah terbit.
-- GLOSSARY: G (per client) dan B (per produk) tidak dimulai ulang; P tetap sama saat
-- produk dipesan ulang. B memakai jumlah order produk itu, karena angka B pada kode
-- import di live tidak berurutan (1, 11, 21, ...). Penghitung hanya boleh maju.
with kode as (
  select btrim(brand) as brand, coalesce(btrim(product_id), '') as product_key,
    coalesce(substring(product_note from '^PO/[^/]+/[0-9]{4}/P([0-9]+)/'),
      substring(client_production_code from '^PO/[^/]+/[0-9]{4}/P([0-9]+)/'))::integer as p,
    coalesce(substring(product_note from '^PO/.*/G([0-9]+)$'),
      substring(client_production_code from '^PO/.*/G([0-9]+)$'))::integer as g
  from public.production_orders
  where nullif(btrim(brand), '') is not null
), lanjut as (
  select 'G' as scope, brand, '' as product_key, max(g) + 1 as next_value from kode where g is not null group by brand
  union all
  select 'P', brand, product_key, max(p) + 1 from kode where p is not null and product_key <> '' group by brand, product_key
  union all
  select 'B', brand, product_key, count(*)::integer + 1 from kode where product_key <> '' group by brand, product_key
)
insert into public.production_code_counters as c (scope, brand, product_key, next_value)
select scope, brand, product_key, next_value from lanjut
on conflict (scope, brand, product_key) do update
  set next_value = greatest(c.next_value, excluded.next_value)
  where c.next_value < excluded.next_value;
