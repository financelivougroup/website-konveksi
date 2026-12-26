-- Kode Produksi Konveksi PO/<client>/<YYMM>/P###/B##/G####
--   P = nomor produk di Register Product (urut tanggal approve sampling per client)
--   B = produksi ke berapa untuk produk itu
--   G = produksi ke berapa untuk client itu
-- Sebelumnya P dan B memakai penghitung per Product ID. Order tanpa Product ID berbagi satu kunci
-- kosong, dan setiap kunci baru selalu mendapat P001/B01, jadi Slip X Dress (P002) terbit sebagai P001/B02.
-- Kode yang sudah terbit tidak diubah. Aman dijalankan dua kali.

-- Nomor berikutnya untuk satu produk, tanpa mengubah apa pun. Pratinjau dan penerbitan sama-sama
-- membaca dari sini supaya hasilnya tidak pernah beda. Produk = desain sample dan semua Product ID
-- yang tersambung ke desain itu; dicocokkan lewat kode, bukan nama.
create or replace function public.production_code_product(p_brand text, p_product_id text, p_sample_code text, p_date date)
returns table (client_id bigint, client text, product_key text, p integer, b integer, g integer, code text)
language sql stable security definer set search_path to '' as $f$
  with klien as (
    select c.id, btrim(c.nama_client) as nama, public.production_code_client_segment(c.kode_client, c.urutan::integer) as segmen
    from (select r.id, r.nama_client, r.kode_client, row_number() over (order by r.id) as urutan from public.register_client r) c
    where lower(btrim(c.nama_client)) = lower(btrim(p_brand)) and c.kode_client is not null
    order by c.id limit 1
  ), produk as (
    select k.*, i.pid, l.sample_code as tersambung, coalesce(nullif(public.design_code(p_sample_code), ''), l.sample_code) as desain
    from klien k
    cross join (select nullif(upper(btrim(p_product_id)), '') as pid) i
    left join public.design_product_links l on l.client_id = k.id and l.product_id = i.pid
  ), kunci as (
    select r.*, array(
      select r.desain where r.desain is not null
      union
      select l.product_id from public.design_product_links l where l.client_id = r.id and l.sample_code = r.desain
      union
      -- Product ID yang belum tersambung akan disambungkan saat order disimpan. Milik desain lain tidak dihitung.
      select r.pid where r.pid is not null and coalesce(r.tersambung, r.desain) is not distinct from r.desain
    ) as semua
    from produk r
  ), nomor as (
    select k.*,
      coalesce(
        (select substring(m.kode_produk from '^P([0-9]+)$')::integer
          from public.master_products m join public.sampling_attempts a on a.id = m.sampling_attempt_id
          where m.client_id = k.id and public.design_code(a.sample_code) = k.desain order by m.id limit 1),
        -- Produk lama yang belum ada di Register Product meneruskan nomor P yang pernah terbit untuk Product ID itu.
        (select max(c.next_value) - 1 from public.production_code_counters c
          where c.scope = 'P' and lower(btrim(c.brand)) = lower(k.nama) and upper(btrim(c.product_key)) = k.pid)
      ) as p,
      greatest(1,
        (select count(*) + 1 from public.production_orders o where lower(btrim(o.brand)) = lower(k.nama)
          and (public.design_code(o.sampling_bom_snapshot->>'sampleCode') = k.desain or upper(btrim(o.product_id)) = any (k.semua)))::integer,
        -- Penghitung hanya maju, jadi nomor order yang sudah dihapus tidak dipakai ulang.
        (select max(c.next_value) from public.production_code_counters c
          where c.scope = 'B' and lower(btrim(c.brand)) = lower(k.nama) and upper(btrim(c.product_key)) = any (k.semua))
      ) as b,
      coalesce((select max(c.next_value) from public.production_code_counters c
        where c.scope = 'G' and lower(btrim(c.brand)) = lower(k.nama) and c.product_key = ''), 1) as g
    from kunci k
  )
  -- Lebar angka adalah minimum: B100 tidak boleh terpotong menjadi B10. Bagian yang belum pasti ditulis ….
  select n.id, n.nama, coalesce(n.desain, n.pid), n.p, n.b, n.g,
    'PO/' || n.segmen || '/' || to_char(coalesce(p_date, (now() at time zone 'Asia/Jakarta')::date), 'YYMM')
      || '/P' || coalesce(lpad(n.p::text, greatest(3, length(n.p::text)), '0'), '…')
      || '/B' || case when n.p is null then '…' else lpad(n.b::text, greatest(2, length(n.b::text)), '0') end
      || '/G' || lpad(n.g::text, greatest(4, length(n.g::text)), '0')
  from nomor n
$f$;

-- Tanda tangan lama harus hilang, kalau tidak PostgREST bingung memilih (PGRST203).
drop function if exists public.production_code_allocate(text, text, date);
drop function if exists public.production_code_preview(text, text);

create or replace function public.production_code_allocate(p_brand text, p_product_id text, p_date date, p_sample_code text default null)
returns text language plpgsql security definer set search_path to '' as $f$
declare klien bigint; n record;
begin
  if auth.uid() is not null or current_setting('role') in ('anon','authenticated') then perform public.dashboard_access_require('production-monitoring',true); end if;
  select c.id into klien from public.register_client c
    where lower(btrim(c.nama_client)) = lower(btrim(p_brand)) and c.kode_client is not null order by c.id limit 1;
  if klien is null then raise exception 'UNKNOWN_CLIENT'; end if;
  -- Kunci yang sama dengan approve sampling, supaya nomor P tidak bergeser dan dua order tidak berebut nomor.
  perform pg_advisory_xact_lock(hashtextextended('master_product_client:' || klien::text, 0));
  select * into strict n from public.production_code_product(p_brand, p_product_id, p_sample_code, p_date);
  if n.p is null then
    raise exception 'Produk ini belum ada di Register Product. Pilih sample yang sudah Approved dulu.' using errcode = '22023';
  end if;
  insert into public.production_code_counters as c (scope, brand, product_key, next_value)
  values ('B', n.client, n.product_key, n.b + 1), ('G', n.client, '', n.g + 1)
  on conflict (scope, brand, product_key) do update set next_value = greatest(c.next_value, excluded.next_value);
  return n.code;
end $f$;

create or replace function public.production_code_preview(p_brand text, p_product_id text default null, p_sample_code text default null)
returns text language plpgsql stable security definer set search_path to '' as $f$
begin
  perform public.dashboard_access_require('production-monitoring',false);
  return (select n.code from public.production_code_product(p_brand, p_product_id, p_sample_code, null) n);
end $f$;

-- Nomor hanya boleh terbit lewat penyimpanan order. Di live, fungsi baru otomatis terbuka langsung untuk
-- anon, authenticated, dan service_role, jadi mencabut dari public saja tidak cukup.
revoke all on function public.production_code_product(text, text, text, date),
  public.production_code_allocate(text, text, date, text),
  public.production_code_preview(text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.production_code_preview(text, text, text) to authenticated;
do $akses$
declare pemilik text;
begin
  -- Pemilik trigger kode dan fungsi simpan bisa berbeda dari pemilik fungsi baru ini.
  for pemilik in select distinct p.proowner::regrole::text from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::regnamespace and (p.proname = 'production_code_apply' or p.proname like 'order\_entry\_save%') loop
    execute format('grant execute on function public.production_code_product(text, text, text, date),
      public.production_code_allocate(text, text, date, text) to %s', pemilik);
  end loop;
end $akses$;

-- Badan fungsi berikut berbeda antara dev dan live, jadi ditambal di tempat lewat jangkar yang harus tepat satu.
do $tambal$
declare
  f regprocedure; d text; n integer; awal integer; akhir integer; tersimpan integer := 0;
  simpan constant text := $a$ detail:=public.order_entry_save(oid,o->>'productionCode',$a$;
  terbit constant text := 'public.production_code_allocate(NEW.brand, NEW.product_id, NEW.production_date)';
  label constant text := '  IF v_has_label THEN';
  alasan constant text := $a$'LABEL_QR_TERBIT: tanggal approve produk ini lebih awal (urutan ke-%s) dari produk yang label/QR-nya sudah terbit, jadi kode tidak digeser; produk memakai nomor berikutnya %s.'$a$;
begin
  -- 1. Saat order di-INSERT, snapshot sample belum terisi. Fungsi simpan menitipkan kode sample-nya ke trigger.
  for f in select p.oid::regprocedure from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('order_entry_save_with_sample', 'order_entry_save_with_sample_inhouse') loop
    d := pg_get_functiondef(f);
    if position('konveksi.order_sample' in d) > 0 then tersimpan := tersimpan + 1; continue; end if;
    n := (length(d) - length(replace(d, simpan, ''))) / length(simpan);
    if n = 0 then continue; end if;
    if n > 1 or position('s.sample_code' in d) = 0 then raise exception 'Bentuk % tidak dikenal: % jangkar simpan order', f, n; end if;
    awal := position(simpan in d);
    akhir := awal + position(';' in substring(d from awal)) - 1;
    execute left(d, awal - 1)
      || $a$ PERFORM set_config('konveksi.order_sample',s.sample_code,true);$a$ || E'\n'
      || substring(d from awal for akhir - awal + 1) || E'\n'
      || $a$ PERFORM set_config('konveksi.order_sample','',true);$a$
      || substring(d from akhir + 1);
    tersimpan := tersimpan + 1;
  end loop;
  if tersimpan <> 1 then raise exception 'Harus ada tepat satu fungsi simpan order dengan sample, ditemukan %', tersimpan; end if;

  -- 2. Trigger meneruskan kode sample itu ke penerbit kode.
  f := 'public.production_code_apply()'::regprocedure;
  d := pg_get_functiondef(f);
  if position('konveksi.order_sample' in d) = 0 then
    n := (length(d) - length(replace(d, terbit, ''))) / length(terbit);
    if n <> 1 then raise exception 'Bentuk % tidak dikenal: % jangkar penerbit kode', f, n; end if;
    execute replace(d, terbit, $a$public.production_code_allocate(NEW.brand, NEW.product_id, NEW.production_date,
        nullif(current_setting('konveksi.order_sample', true), ''))$a$);
  end if;

  -- 3. Nomor P yang sudah tercetak di kode produksi tidak boleh digeser lagi, sama seperti label.
  -- Order hasil import Excel tidak punya snapshot sample dan nomor P-nya bukan dari Register, jadi tidak mengunci.
  f := 'public.master_product_renumber(bigint,uuid)'::regprocedure;
  d := pg_get_functiondef(f);
  if position('KODE_PRODUKSI_TERBIT' in d) = 0 then
    n := (length(d) - length(replace(d, label, ''))) / length(label);
    if n <> 1 then raise exception 'Bentuk % tidak dikenal: % jangkar label', f, n; end if;
    n := (length(d) - length(replace(d, alasan, ''))) / length(alasan);
    if n <> 1 then raise exception 'Bentuk % tidak dikenal: % jangkar alasan', f, n; end if;
    d := replace(d, label, $a$  IF v_has_label OR EXISTS (
    SELECT 1 FROM public.production_orders o
    JOIN public.register_client c ON lower(btrim(c.nama_client)) = lower(btrim(o.brand))
    WHERE c.id = p_client_id AND o.sampling_bom_snapshot IS NOT NULL
  ) THEN$a$);
    execute replace(d, alasan, 'CASE WHEN v_has_label THEN ' || alasan
      || $a$
            ELSE 'KODE_PRODUKSI_TERBIT: tanggal approve produk ini lebih awal (urutan ke-%s) dari produk yang nomornya sudah tercetak di kode produksi, jadi kode tidak digeser; produk memakai nomor berikutnya %s.' END$a$);
  end if;
end $tambal$;

-- Penghitung B per desain dilanjutkan dari order yang sudah ada, hanya boleh maju.
insert into public.production_code_counters as c (scope, brand, product_key, next_value)
select 'B', n.client, n.product_key, max(n.b)
from (select distinct o.brand, public.design_code(o.sampling_bom_snapshot->>'sampleCode') as desain from public.production_orders o) o
cross join lateral public.production_code_product(o.brand, null, o.desain, null) n
where o.desain <> ''
group by n.client, n.product_key
on conflict (scope, brand, product_key) do update set next_value = excluded.next_value where c.next_value < excluded.next_value;

-- Kunci kosong mencampur semua produk yang tidak punya Product ID.
delete from public.production_code_counters where scope in ('P', 'B') and btrim(product_key) = '';

do $periksa$
begin
  if (select count(*) from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('production_code_allocate', 'production_code_preview')) <> 2 then
    raise exception 'Masih ada tanda tangan lama production_code_allocate atau production_code_preview';
  end if;
end $periksa$;

notify pgrst, 'reload schema';
