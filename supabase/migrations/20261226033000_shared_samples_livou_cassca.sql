-- Satu sample dipakai Livou dan Cassca tanpa membuat sample kembar.
--   Pemilik  = client di sampling_requests. Foto, BOM, dan riwayat attempt tetap satu, milik pemilik.
--   Peminjam = brand pasangannya yang punya sambungan (design_product_links) ke desain itu.
-- Peminjam mendapat baris master_products sendiri, supaya P, B, dan G dihitung per brand.
-- Hanya Livou dan Cassca; client lain tetap terpisah. Kode yang sudah terbit tidak diubah.
-- Aman dijalankan dua kali.

-- Satu attempt sekarang boleh punya satu baris per client.
alter table public.master_products drop constraint if exists master_products_sampling_attempt_key;
do $kunci$
begin
  if not exists (select from pg_catalog.pg_constraint c
    where c.conrelid = 'public.master_products'::regclass and c.conname = 'master_products_client_attempt_key') then
    alter table public.master_products add constraint master_products_client_attempt_key unique (client_id, sampling_attempt_id);
  end if;
end $kunci$;

-- Satu-satunya tempat yang menentukan siapa boleh berbagi sample.
create or replace function public.design_share_allowed(p_a bigint, p_b bigint) returns boolean
language sql stable security definer set search_path to '' as $f$
  select exists (
    select from public.register_client a, public.register_client b
    where a.id = p_a and b.id = p_b
      and (upper(btrim(a.kode_client)), upper(btrim(b.kode_client))) in (('01-LVU', '02-CSC'), ('02-CSC', '01-LVU'))
  )
$f$;

-- Client yang memesan. Brand order harus pemilik sample atau brand pasangannya.
create or replace function public.design_share_order_client(p_brand text, p_owner_id bigint) returns bigint
language plpgsql stable security definer set search_path to '' as $f$
declare klien bigint;
begin
  select c.id into klien from public.register_client c
  where c.nama_client = p_brand and (c.id = p_owner_id or public.design_share_allowed(c.id, p_owner_id))
  order by c.id <> p_owner_id limit 1;
  if klien is null then raise exception 'SAMPLE_IDENTITY_MISMATCH'; end if;
  return klien;
end $f$;

-- Baris pemilik untuk satu baris master_products. Baris milik sendiri mengembalikan dirinya.
create or replace function public.master_product_owner_id(p_id integer) returns integer
language sql stable security definer set search_path to '' as $f$
  select coalesce((
    select o.id
    from public.master_products m
    join public.sampling_attempts a on a.id = m.sampling_attempt_id
    join public.sampling_requests r on r.id = a.request_id and r.client_id <> m.client_id
    join public.master_products o on o.client_id = r.client_id
    join public.sampling_attempts oa on oa.id = o.sampling_attempt_id and public.design_code(oa.sample_code) = public.design_code(a.sample_code)
    where m.id = p_id order by o.id limit 1
  ), p_id)
$f$;

-- Kunci nomor P satu client, dan pasangannya kalau ada. Kuncinya sama dengan yang dipakai penerbit kode order.
-- Selalu urut id, supaya dua proses yang mengunci Livou dan Cassca bersamaan tidak macet (deadlock).
create or replace function public.master_product_lock(p_client_id bigint) returns void
language plpgsql security definer set search_path to '' as $f$
declare klien bigint;
begin
  for klien in select c.id from public.register_client c
    where c.id = p_client_id or public.design_share_allowed(c.id, p_client_id) order by c.id
  loop
    perform pg_advisory_xact_lock(hashtextextended('master_product_client:' || klien::text, 0));
  end loop;
end $f$;

-- Baris baru dengan nomor berikutnya, lalu diurutkan menurut tanggal approve. Dipakai pemilik dan peminjam.
-- Pemanggil sudah memegang master_product_lock dan memastikan barisnya belum ada.
create or replace function public.master_product_add(p_client_id bigint, p_product text, p_attempt_id uuid) returns public.master_products
language plpgsql security definer set search_path to '' as $f$
declare nomor integer; kode text; baris public.master_products;
begin
  insert into public.client_product_counters (client_id, last_seq) values (p_client_id, 0) on conflict (client_id) do nothing;
  -- Nomor yang sudah ada tidak pernah dibagikan lagi, walau penghitungnya tertinggal.
  update public.client_product_counters c set last_seq = 1 + greatest(c.last_seq, coalesce(
    (select max(substring(m.kode_produk from '^P([0-9]+)$')::integer) from public.master_products m where m.client_id = p_client_id), 0))
  where c.client_id = p_client_id returning c.last_seq into nomor;
  kode := 'P' || lpad(nomor::text, 3, '0');
  insert into public.master_products (client_id, kode_produk, product, brand, product_id, status_product, sampling_attempt_id)
  select c.id, kode, btrim(p_product), c.nama_client, kode, 'Aktif', p_attempt_id from public.register_client c where c.id = p_client_id
  returning * into strict baris;
  perform public.master_product_renumber(p_client_id, p_attempt_id);
  select * into strict baris from public.master_products m where m.id = baris.id;
  return baris;
end $f$;

-- Samakan semua baris pinjaman satu client dengan sambungannya. Baris milik sendiri tidak pernah disentuh.
create or replace function public.master_product_share_sync(p_client_id bigint) returns void
language plpgsql security definer set search_path to '' as $f$
declare r record;
begin
  if not exists (select from public.register_client c where public.design_share_allowed(c.id, p_client_id)) then return; end if;
  perform public.master_product_lock(p_client_id);

  -- Sambungan terakhirnya hilang dan nomornya belum dipakai order atau label: barisnya dihapus.
  delete from public.master_products m
  using public.sampling_attempts a join public.sampling_requests s on s.id = a.request_id
  where m.client_id = p_client_id and a.id = m.sampling_attempt_id and s.client_id <> m.client_id and m.label_issued_at is null
    and not exists (select from public.design_product_links l
      where l.client_id = m.client_id and l.sample_code = public.design_code(a.sample_code))
    and not exists (select from public.production_orders o
      join public.register_client c on lower(btrim(c.nama_client)) = lower(btrim(o.brand))
      where c.id = m.client_id and public.design_code(o.sampling_bom_snapshot->>'sampleCode') = public.design_code(a.sample_code));
  if found then perform public.master_product_renumber(p_client_id); end if;

  -- Desain pasangan yang tersambung dan sudah punya baris pemilik, tetapi belum punya baris pinjaman.
  -- Yang belum di-approve menyusul lewat master_product_register_attempt.
  for r in
    select m.product, m.sampling_attempt_id
    from public.master_products m
    join public.sampling_attempts a on a.id = m.sampling_attempt_id
    join public.sampling_requests s on s.id = a.request_id and s.client_id = m.client_id
    where public.design_share_allowed(m.client_id, p_client_id)
      and exists (select from public.design_product_links l
        where l.client_id = p_client_id and l.sample_code = public.design_code(a.sample_code))
      and not exists (select from public.master_products x join public.sampling_attempts xa on xa.id = x.sampling_attempt_id
        where x.client_id = p_client_id and public.design_code(xa.sample_code) = public.design_code(a.sample_code))
    order by public.master_product_approval_date(a.decision) nulls last, public.master_product_approval_at(a.decision) nulls last, a.id
  loop
    perform public.master_product_add(p_client_id, r.product, r.sampling_attempt_id);
  end loop;
end $f$;

-- Approve sample: daftarkan pemiliknya, lalu peminjam yang sudah tersambung lebih dulu.
create or replace function public.master_product_register_attempt(p_attempt_id uuid) returns jsonb
language plpgsql security definer set search_path to 'pg_catalog' as $f$
declare
  v_attempt public.sampling_attempts%rowtype;
  v_client_id bigint;
  v_product text;
  v_row public.master_products%rowtype;
  v_borrower bigint;
begin
  select * into v_attempt from public.sampling_attempts where id = p_attempt_id for update;
  if not found then
    raise exception 'SAMPLING_ATTEMPT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_attempt.decision->>'value' is distinct from 'APPROVED' then
    raise exception 'SAMPLING_NOT_APPROVED' using errcode = '22023';
  end if;
  select r.client_id, r.product into v_client_id, v_product
  from public.sampling_requests r join public.register_client c on c.id = r.client_id
  where r.id = v_attempt.request_id;
  if not found then
    raise exception 'SAMPLING_REQUEST_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform public.master_product_lock(v_client_id);
  -- Baris pemilik dari attempt ini, atau dari attempt lain untuk desain yang sama.
  select m.* into v_row from public.master_products m
  join public.sampling_attempts a on a.id = m.sampling_attempt_id
  where m.client_id = v_client_id and (a.id = p_attempt_id or (v_attempt.sample_code ~ '^SMPL_.*_AT-[0-9]+$'
    and split_part(a.sample_code, '_AT-', 1) = split_part(v_attempt.sample_code, '_AT-', 1)))
  order by (a.id = p_attempt_id) desc, m.id limit 1;
  if not found then
    v_row := public.master_product_add(v_client_id, v_product, p_attempt_id);
  end if;

  for v_borrower in select c.id from public.register_client c where public.design_share_allowed(c.id, v_client_id) order by c.id loop
    perform public.master_product_share_sync(v_borrower);
  end loop;
  return public.master_product_project(v_row);
end $f$;

-- Register Product -> Nama Produksi: produk boleh disambungkan ke desain sendiri atau desain brand pasangan.
create or replace function public.design_product_link_set(p_input jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare actor uuid := public.master_product_require_role(true); cid bigint; pid text; code text;
begin
  perform public.dashboard_access_require('master-product', true);
  perform public.sampling_check_keys(p_input, array['clientId', 'productId', 'sampleCode']);
  if coalesce(p_input->>'clientId', '') !~ '^[1-9][0-9]*$' then raise exception 'INVALID_INPUT: client' using errcode = '22023'; end if;
  cid := (p_input->>'clientId')::bigint;
  pid := upper(btrim(p_input->>'productId'));
  if coalesce(pid, '') = '' then raise exception 'INVALID_INPUT: product' using errcode = '22023'; end if;
  code := public.design_code(p_input->>'sampleCode');
  if code is null then
    delete from public.design_product_links where client_id = cid and product_id = pid;
  else
    if not exists (
      select from (select r.client_id, r.sample_code from public.sampling_requests r
        union all select d.client_id, d.sample_code from public.design_intake d) x
      where public.design_code(x.sample_code) = code and (x.client_id = cid or public.design_share_allowed(x.client_id, cid))
    ) then
      raise exception 'Desain % tidak ditemukan untuk client ini', code using errcode = '22023';
    end if;
    insert into public.design_product_links as l (client_id, product_id, sample_code, created_by) values (cid, pid, code, actor)
    on conflict (client_id, product_id) do update set sample_code = excluded.sample_code, updated_by = actor, updated_at = now()
    where l.sample_code <> excluded.sample_code;
  end if;
  -- Sesudah sambungan berubah, bukan sebelumnya: simpan order juga mengunci sambungan dulu baru nomor.
  perform public.master_product_share_sync(cid);
  return jsonb_build_object('clientId', cid::text, 'productId', pid, 'sampleCode', code);
end $f$;

-- Dipanggil saat menyimpan order. p_client_id = client yang memesan.
-- Sample sendiri: order pertama menyambungkan. Sample brand pasangan: harus sudah disambungkan orang.
create or replace function public.design_product_link_ensure(p_client_id bigint, p_product_id text, p_product text,
  p_sample_product text, p_sample_code text, p_actor uuid) returns void
language plpgsql security definer set search_path to '' as $f$
declare pid text := upper(btrim(p_product_id)); code text := public.design_code(p_sample_code); linked text; pinjam boolean;
begin
  pinjam := exists (select from public.sampling_requests r where r.sample_code = p_sample_code and r.client_id <> p_client_id);
  if coalesce(pid, '') = '' then
    if pinjam then
      raise exception 'Product ID wajib diisi untuk memakai sample % milik brand lain.', code using errcode = '22023';
    end if;
    -- Tanpa Product ID tidak ada kode untuk menyambungkan, jadi namanya harus sama.
    if p_product is distinct from p_sample_product then
      raise exception 'SAMPLE_IDENTITY_MISMATCH' using errcode = '22023';
    end if;
    return;
  end if;
  if not pinjam then
    insert into public.design_product_links (client_id, product_id, sample_code, created_by)
    values (p_client_id, pid, code, p_actor) on conflict (client_id, product_id) do nothing;
  end if;
  select l.sample_code into linked from public.design_product_links l where l.client_id = p_client_id and l.product_id = pid for share;
  if linked is null then
    raise exception 'Produk % (%) belum tersambung ke desain %. Sambungkan dulu di Register Product, Nama Produksi.', p_product, pid, code using errcode = '22023';
  elsif linked <> code then
    raise exception 'Produk % (%) sudah tersambung ke desain %, bukan %', p_product, pid, linked, code using errcode = '22023';
  end if;
end $f$;

-- Satu baris per brand dan desain. Foto, PIC, dan revisi baris pinjaman dibaca dari baris pemilik.
create or replace function public.design_register_list() returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
begin
  perform public.dashboard_access_require('master-product', false);
  perform public.master_product_require_role(false);
  return (
    with items as (
      select m.id, m.brand, m.client_id, m.product, m.kode_produk,
        coalesce(d.sample_code, split_part(a.sample_code, '_AT-', 1)) as code,
        case when o.design_revision = 0 then coalesce(o.pic, r.request_details->>'picClient') else o.pic end as pic,
        coalesce(d.created_at, r.created_at) as created, o.design_revision as rev,
        o.id as media_id, case when o.id <> m.id then o.brand end as shared_from
      from public.master_products m
      join public.sampling_attempts a on a.id = m.sampling_attempt_id
      join public.sampling_requests r on r.id = a.request_id
      join public.master_products o on o.id = case when m.client_id = r.client_id then m.id else public.master_product_owner_id(m.id) end
      left join public.design_intake d on d.master_id = o.id
      where a.decision->>'value' = 'APPROVED'
      union all
      select -d.id, c.nama_client, d.client_id, d.product, null, d.sample_code, d.pic, d.created_at, d.revision, -d.id, null
      from public.design_intake d join public.register_client c on c.id = d.client_id
      where d.master_id is null
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'brand', i.brand, 'clientId', i.client_id, 'product', i.product,
      'kodeProduk', i.kode_produk, 'sampleCode', i.code, 'pic', i.pic, 'createdAt', i.created, 'revision', i.rev,
      'mediaCount', (select count(*) from public.design_register_media f where f.product_id = i.media_id or f.intake_id = -i.media_id),
      'coverId', (select f.id from public.design_register_media f where f.product_id = i.media_id or f.intake_id = -i.media_id order by f.position limit 1),
      'sharedFrom', i.shared_from) order by i.created desc, i.id desc), '[]')
    from items i
  );
end $f$;

-- Kelayakan penjahit dinilai per desain, jadi hanya baris pemilik yang masuk katalog.
-- borrowed = order dari brand peminjam. Nama dan brand desainnya tetap mengikuti pemilik.
create or replace view public.tailor_design_catalog with (security_invoker = true) as
with source as (
  select o.id as oid, o.product_note as raw_code,
    case when o.client_production_code like 'PO/%' and o.product_note not like 'PO/%' then o.client_production_code else o.product_note end as code,
    o.product, o.brand,
    case
      when a.id is not null then 'sample:' || a.request_id || ':v' || coalesce(a.design_version, 1)
      when o.sampling_bom_snapshot #>> '{source,attemptId}' is not null then 'external:' || (o.sampling_bom_snapshot #>> '{source,attemptId}')
      when nullif(trim(o.product_id), '') is not null then 'legacy:' || jsonb_build_array(o.brand, o.product_id, o.product)::text
      else 'order:' || o.id
    end as design_key,
    coalesce(a.design_version, 1) as version, a.media_refs,
    coalesce(lower(btrim(c.nama_client)) <> lower(btrim(o.brand)), false) as borrowed
  from public.production_orders o
  left join public.sampling_attempts a on a.id::text = o.sampling_bom_snapshot #>> '{source,attemptId}'
    and a.request_id::text = o.sampling_bom_snapshot #>> '{source,requestId}'
  left join public.sampling_requests r on r.id = a.request_id
  left join public.register_client c on c.id = r.client_id
  union all
  select null::text, null::text, null::text, m.product, m.brand,
    'sample:' || a.request_id || ':v' || coalesce(a.design_version, 1), coalesce(a.design_version, 1), a.media_refs, false
  from public.master_products m
  join public.sampling_attempts a on a.id = m.sampling_attempt_id
  join public.sampling_requests r on r.id = a.request_id and r.client_id = m.client_id
  where a.decision->>'value' = 'APPROVED'
)
select s.oid, s.code, s.raw_code, s.design_key, s.product, s.brand, s.version,
  (select x.value->>'path' from jsonb_array_elements(s.media_refs) x where x.value->>'mediaType' = 'PHOTO' limit 1) as photo,
  s.borrowed
from source s;

-- Perubahan satu baris di fungsi panjang ditambal di tempat. Jangkarnya harus tepat satu.
do $tambal$
declare
  t record; f regprocedure; d text; n integer; tersimpan integer := 0;
begin
  for t in select * from (values
    -- Foto selalu dibaca dan disimpan di baris pemilik.
    ('design_media_list', 'where product_id=p_product_id or', 'where product_id=(select public.master_product_owner_id(p_product_id)) or'),
    ('design_register_save', 'where mp.id=p_product_id and', 'where mp.id=public.master_product_owner_id(p_product_id) and'),
    -- Desain pinjaman bukan desain client ini, jadi tidak menghalangi nama desain barunya.
    ('design_register_create', 'where m.client_id=cid and (split_part(', 'where m.client_id=cid and public.master_product_owner_id(m.id)=m.id and (split_part('),
    -- Nama sample dicari lewat kode desain, karena pemiliknya bisa brand pasangan.
    ('design_product_links', 'where r.client_id = l.client_id and public.design_code(', 'where public.design_code('),
    ('design_product_links', 'where d.client_id = l.client_id and public.design_code(', 'where public.design_code('),
    ('master_product_sync_sampling', 'WHERE m.sampling_attempt_id = a.id)', 'WHERE m.sampling_attempt_id = a.id AND m.client_id = r.client_id)'),
    ('tailor_design_list', 'max(product) product,max(brand) brand,',
      'coalesce(max(product) filter(where not borrowed),max(product)) product,coalesce(max(brand) filter(where not borrowed),max(brand)) brand,'),
    ('tailor_design_submit', $a$where design_key=p_input->>'designKey' limit 1$a$, $a$where design_key=p_input->>'designKey' order by borrowed limit 1$a$),
    -- selection.clientId tetap pemilik sample; yang disambungkan dan diberi nomor adalah brand order.
    ('order_entry_save_with_sample%', $a$ SELECT nama_client INTO name FROM public.register_client WHERE id=s.client_id;
 IF o->>'brand' IS DISTINCT FROM name THEN RAISE EXCEPTION 'SAMPLE_IDENTITY_MISMATCH'; END IF;
 PERFORM public.design_product_link_ensure(s.client_id, o->>'productId',$a$,
      $a$ PERFORM public.design_product_link_ensure(public.design_share_order_client(o->>'brand', s.client_id), o->>'productId',$a$),
    -- Naik ke Costing: brand order boleh pasangan pemilik sample, asal produknya tersambung.
    ('production_lifecycle_advance', $a$c.nama_client=order_row.brand AND (s.product=order_row.product OR EXISTS (SELECT FROM public.design_product_links l WHERE l.client_id=s.client_id AND l.product_id=upper(btrim(order_row.product_id))))$a$,
      $a$EXISTS (SELECT FROM public.register_client oc WHERE oc.nama_client=order_row.brand
            AND (oc.id=s.client_id OR public.design_share_allowed(oc.id,s.client_id))
            AND (oc.id=s.client_id AND s.product=order_row.product
              OR EXISTS (SELECT FROM public.design_product_links l WHERE l.client_id=oc.id AND l.product_id=upper(btrim(order_row.product_id)))))$a$)
  ) v(nama, lama, baru)
  loop
    for f in select p.oid::regprocedure from pg_catalog.pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname like t.nama
    loop
      d := pg_get_functiondef(f);
      n := (length(d) - length(replace(d, t.lama, ''))) / length(t.lama);
      if t.nama like 'order%' then
        -- Di dev jangkarnya ada di _inhouse, di live langsung di order_entry_save_with_sample.
        if n = 0 and position('design_share_order_client' in d) = 0 then continue; end if;
        tersimpan := tersimpan + 1;
      end if;
      if n = 0 and position(t.baru in d) > 0 then continue; end if;
      -- Versi lama fungsi ini tidak memeriksa brand order sama sekali.
      if n = 0 and t.nama = 'production_lifecycle_advance' and position('order_row.brand' in d) = 0 then continue; end if;
      if n <> 1 then raise exception 'Bentuk % tidak dikenal: % jangkar untuk "%"', f, n, left(t.lama, 60); end if;
      execute replace(d, t.lama, t.baru);
    end loop;
    if not found then raise exception 'Fungsi % tidak ada', t.nama; end if;
  end loop;
  if tersimpan <> 1 then raise exception 'Harus ada tepat satu fungsi simpan order dengan sample, ditemukan %', tersimpan; end if;
end $tambal$;

-- Fungsi dalam tidak boleh dipanggil dari aplikasi. Di live, fungsi baru otomatis terbuka langsung untuk
-- anon, authenticated, dan service_role, jadi mencabut dari public saja tidak cukup.
do $akses$
declare
  pemilik text;
  dalam constant text := 'public.design_share_allowed(bigint, bigint), public.design_share_order_client(text, bigint),
    public.master_product_owner_id(integer), public.master_product_lock(bigint),
    public.master_product_add(bigint, text, uuid), public.master_product_share_sync(bigint)';
begin
  execute format('revoke all on function %s from public, anon, authenticated, service_role', dalam);
  -- Pemilik fungsi pemanggil bisa berbeda dari pemilik fungsi baru ini.
  for pemilik in select distinct p.proowner::regrole::text from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosrc ~ 'design_share_(allowed|order_client)|master_product_(owner_id|lock|add|share_sync)\(' loop
    execute format('grant execute on function %s to %s', dalam, pemilik);
  end loop;
end $akses$;

-- Empat sambungan yang disetujui user 25 Des 2026. Produk yang sudah tersambung dibiarkan.
insert into public.design_product_links (client_id, product_id, sample_code)
select c.id, v.produk, v.desain
from (values
  ('01-LVU', 'LVU-PNT-05', 'SMPL_CSC-04'), -- Lume Satin Pants <- Satin Pants
  ('01-LVU', 'LVU-SKT-04', 'SMPL_CSC-09'), -- Elaya Skirt <- A-line Skirt
  ('01-LVU', 'LVU-SHT-03', 'SMPL_CSC-02'), -- Bloom Shirt <- Barrel Shirt
  ('02-CSC', 'CSC-PNT-02', 'SMPL_LVU-01')  -- Noir Pants <- Pleats Pants
) v(kode, produk, desain)
join public.register_client c on upper(btrim(c.kode_client)) = v.kode
where exists (select from public.sampling_requests r
  where public.design_code(r.sample_code) = v.desain and public.design_share_allowed(r.client_id, c.id))
on conflict (client_id, product_id) do nothing;

do $selaras$
declare klien bigint;
begin
  for klien in select c.id from public.register_client c order by c.id loop
    perform public.master_product_share_sync(klien);
  end loop;
end $selaras$;

notify pgrst, 'reload schema';
