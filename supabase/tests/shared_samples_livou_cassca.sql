-- Jalankan setelah migrasi 20261226033000. Order disimpan lewat jalur form yang asli
-- (order_entry_save_sample_once sebagai authenticated). Semua data uji dibatalkan.
begin;
create temp table catatan (urut serial, isi text);

create function pg_temp.masuk(p_uid uuid) returns void language sql as $f$
  select set_config('request.jwt.claim.sub', p_uid::text, true), set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true)
$f$;

-- Sample yang menunggu keputusan client. Approve mengubah decision, jadi trigger pendaftaran yang asli ikut jalan.
create function pg_temp.sample(p_client bigint, p_kode text, p_produk text) returns uuid language plpgsql as $f$
declare rid uuid := gen_random_uuid(); aid uuid := gen_random_uuid(); own uuid := current_setting('request.jwt.claim.sub')::uuid;
begin
  insert into public.sampling_requests (id, sample_code, client_id, product, stage, active_attempt_id, created_by) values (rid, p_kode, p_client, p_produk, 'WAITING_CONFIRMATION', aid, own);
  insert into public.sampling_attempts (id, request_id, sequence, stage, sample_code, created_by) values (aid, rid, 1, 'WAITING_CONFIRMATION', p_kode, own);
  return aid;
end $f$;
create function pg_temp.approve(p_attempt uuid, p_tanggal date) returns void language sql as $f$
  update public.sampling_attempts set decision = jsonb_build_object('value', 'APPROVED', 'audit', jsonb_build_object('note', '', 'evidenceRef', null,
    'recordedBy', current_setting('request.jwt.claim.sub'), 'clientReportedDate', p_tanggal,
    'recordedAt', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"'))) where id = p_attempt
$f$;

-- Isi Register Product satu client: "P001 SMPL_CSC-02, P002 ...", dan id baris satu desain.
create function pg_temp.nomor(p_client bigint) returns text language sql as $f$
  select string_agg(m.kode_produk || ' ' || split_part(a.sample_code, '_AT-', 1), ', ' order by m.kode_produk)
  from public.master_products m join public.sampling_attempts a on a.id = m.sampling_attempt_id where m.client_id = p_client
$f$;
create function pg_temp.baris(p_client bigint, p_desain text) returns integer language sql as $f$
  select min(m.id) from public.master_products m join public.sampling_attempts a on a.id = m.sampling_attempt_id
  where m.client_id = p_client and split_part(a.sample_code, '_AT-', 1) = p_desain
$f$;

-- Register Product -> Nama Produksi. Mengembalikan desain tersimpan, 'lepas', atau pesan penolakan.
create function pg_temp.sambung(p_client bigint, p_product_id text, p_desain text) returns text language plpgsql as $f$
declare d jsonb; pesan text;
begin
  set local role authenticated;
  begin
    d := public.design_product_link_set(jsonb_build_object('clientId', p_client::text, 'productId', p_product_id, 'sampleCode', p_desain));
    pesan := coalesce(d->>'sampleCode', 'lepas');
  exception when sqlstate '22023' or insufficient_privilege then pesan := sqlerrm; end;
  reset role;
  return pesan;
end $f$;

-- Sample yang dipakai = attempt yang tercatat di Register Product untuk desain itu.
create function pg_temp.attempt(p_desain text) returns uuid language sql stable as $f$
  select a.id from public.sampling_attempts a join public.master_products m on m.sampling_attempt_id = a.id where split_part(a.sample_code, '_AT-', 1) = p_desain order by m.id limit 1
$f$;
create function pg_temp.simpan(p_brand text, p_desain text, p_product_id text, p_produk text, p_batch text, p_id text default null,
  p_kode text default 'pratinjau', p_qty integer default 10, p_client text default null) returns jsonb language plpgsql as $f$
declare muatan jsonb; d jsonb;
begin
  select jsonb_build_object('actionKey', gen_random_uuid(),
    'order', jsonb_build_object('id', p_id, 'productionCode', p_kode, 'clientProductionCode', 'PDFF_' || p_product_id || '_B-' || p_batch || '_PRDN',
      'productId', p_product_id, 'product', p_produk, 'brand', p_brand, 'components', '[]'::jsonb,
      'variations', jsonb_build_array(jsonb_build_object('color', 'Black', 'size', 'M', 'plannedQuantity', p_qty))),
    'selection', jsonb_build_object('clientId', coalesce(p_client, r.client_id::text), 'requestId', r.id, 'attemptId', a.id, 'bomRevision', b.revision))
  into strict muatan
  from public.sampling_attempts a join public.sampling_requests r on r.id = a.request_id
  join lateral (select revision from public.sampling_bom_revisions where attempt_id = a.id order by revision desc limit 1) b on true
  where a.id = pg_temp.attempt(p_desain);
  set local role authenticated;
  d := public.order_entry_save_sample_once(muatan);
  reset role;
  return d;
end $f$;

create function pg_temp.jejak() returns text language sql as $f$
  select md5((select string_agg(c::text, '|' order by c::text) from public.production_code_counters c)
    || (select string_agg(l::text, '|' order by l.id) from public.design_product_links l)
    || (select string_agg(m::text, '|' order by m.id) from public.master_products m) || (select count(*) from public.production_orders))
$f$;

-- Pratinjau harus sama persis dengan kode yang terbit, dan tidak mengubah apa pun.
create function pg_temp.uji(p_kasus text, p_harus text, p_brand text, p_desain text, p_product_id text, p_produk text, p_batch text) returns jsonb language plpgsql as $f$
declare kode_sample text; pratinjau text; d jsonb; g integer; harus text; sebelum text := pg_temp.jejak();
begin
  select a.sample_code into strict kode_sample from public.sampling_attempts a where a.id = pg_temp.attempt(p_desain);
  select c.next_value into strict g from public.production_code_counters c where c.scope = 'G' and c.brand = p_brand and c.product_key = '';
  harus := format('PO/%s/%s/%s/G%s', (select kode_client from public.register_client where nama_client = p_brand), to_char(now() at time zone 'Asia/Jakarta', 'YYMM'), p_harus, lpad(g::text, 4, '0'));
  set local role authenticated;
  pratinjau := public.production_code_preview(p_brand, p_product_id, kode_sample);
  reset role;
  if pg_temp.jejak() <> sebelum then raise exception '%: pratinjau mengubah data', p_kasus; end if;
  d := pg_temp.simpan(p_brand, p_desain, p_product_id, p_produk, p_batch);
  if d->>'productionCode' is distinct from harus then raise exception '%: terbit %, harus %', p_kasus, d->>'productionCode', harus; end if;
  if pratinjau is distinct from harus then raise exception '%: pratinjau %, terbit %', p_kasus, pratinjau, harus; end if;
  if d->>'brand' <> p_brand or d->>'product' <> p_produk or d->>'productId' <> p_product_id then raise exception '%: identitas order %', p_kasus, d; end if;
  insert into catatan (isi) values (p_kasus || ' = ' || harus);
  return d;
end $f$;

-- Penyimpanan harus ditolak dengan pesan ini, tanpa order, nomor, sambungan, atau baris yang tertinggal.
create function pg_temp.tolak(p_kasus text, p_pesan text, p_brand text, p_desain text, p_product_id text, p_produk text, p_client text default null) returns void language plpgsql as $f$
declare pesan text; sebelum text := pg_temp.jejak();
begin
  begin perform pg_temp.simpan(p_brand, p_desain, p_product_id, p_produk, '77', p_client => p_client); pesan := 'LOLOS';
  exception when others then pesan := sqlstate || ' ' || sqlerrm; end;
  if pesan is distinct from p_pesan then raise exception '%: %, harus %', p_kasus, pesan, p_pesan; end if;
  if pg_temp.jejak() <> sebelum then raise exception '%: penolakan meninggalkan jejak', p_kasus; end if;
  insert into catatan (isi) values (p_kasus || ' = ' || pesan);
end $f$;

-- Lengkapi material Request lalu naik ke Costing.
create function pg_temp.naik(p_order text) returns text language plpgsql as $f$
declare hasil text; bahan jsonb;
begin
  set local role authenticated;
  bahan := public.production_material_sourcing_get(p_order)->'rows'->0;
  perform public.production_material_sourcing_save(jsonb_build_object('orderId', p_order, 'rows', jsonb_build_array(bahan || '{"providedBy":"CLIENT","qtyPerPiece":1.3}')));
  begin hasil := public.production_lifecycle_advance(jsonb_build_object('actionKey', gen_random_uuid(), 'orderId', p_order, 'expectedStage', 'REQUEST', 'target', 'COSTING'))->>'stage';
  exception when others then hasil := sqlerrm; end;
  reset role;
  return hasil;
end $f$;

do $uji$
declare
  own uuid; stf uuid; lvu bigint; csc bigint; jcr bigint; awal_lvu text; awal_csc text; awal_jcr text; harus text; pesan text; sebelum text;
  daftar jsonb; pinjam jsonb; milik jsonb; d jsonb; lume jsonb; noir jsonb; bloom jsonb; gena jsonb; r record; aid uuid; foto uuid := gen_random_uuid(); foto2 uuid := gen_random_uuid(); intake integer; n integer; f text; fungsi text[];
  png constant text := 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
begin
  if current_database() <> 'konveksi_local' then raise exception 'local only'; end if;
  alter sequence public.production_lifecycle_events_id_seq restart with 10000000;
  select id into strict own from public.profiles where role = 'owner' order by id limit 1;
  select id into strict stf from public.profiles where role = 'staff' order by id limit 1;
  select id into strict lvu from public.register_client where kode_client = '01-LVU';
  select id into strict csc from public.register_client where kode_client = '02-CSC';
  select id into strict jcr from public.register_client where kode_client = '03-JCR';
  perform pg_temp.masuk(own);
  -- Angka di rancangan berlaku selama belum ada order dari sample di Livou dan Cassca. Kalau di dev sudah ada, disisihkan dulu di sini saja.
  if exists (select from public.production_orders o where o.brand in ('Livou', 'Cassca') and o.sampling_bom_snapshot is not null) then
    set local session_replication_role = replica;
    delete from public.production_orders o where o.brand in ('Livou', 'Cassca') and o.sampling_bom_snapshot is not null;
    delete from public.production_code_counters c where c.scope = 'B' and c.brand in ('Livou', 'Cassca') and c.product_key like 'SMPL\_%';
    set local session_replication_role = origin;
    perform public.master_product_renumber(lvu), public.master_product_renumber(csc);
  end if;
  awal_lvu := pg_temp.nomor(lvu); awal_csc := pg_temp.nomor(csc); awal_jcr := pg_temp.nomor(jcr);

  -- a. Nomor P sesudah migrasi.
  harus := 'P001 SMPL_CSC-02, P002 SMPL_CSC-09, P003 SMPL_LVU-01, P004 SMPL_CSC-04, P005 SMPL_LVU-06, P006 SMPL_LVU-14, P007 SMPL_LVU-13';
  if awal_lvu <> harus then raise exception 'a. Livou %', awal_lvu; end if;
  harus := 'P001 SMPL_CSC-02, P002 SMPL_CSC-10, P003 SMPL_CSC-09, P004 SMPL_LVU-01, P005 SMPL_CSC-04, P006 SMPL_CSC-01, P007 SMPL_CSC-13, '
    || 'P008 SMPL_CSC-14, P009 SMPL_CSC-15, P010 SMPL_CSC-17, P011 SMPL_CSC-19, P012 SMPL_CSC-18, P013 SMPL_CSC-20, P014 SMPL_CSC-28';
  if awal_csc <> harus then raise exception 'a. Cassca %', awal_csc; end if;
  if awal_jcr not like 'P001 SMPL\_JCR-01%' or awal_jcr ~ 'CSC|LVU' then raise exception 'a. Jojocara %', awal_jcr; end if;
  if exists (select from public.client_product_counters c where c.last_seq <> (select count(*) from public.master_products m where m.client_id = c.client_id)) then raise exception 'a. client_product_counters tidak sama dengan jumlah baris'; end if;
  -- Baris pinjaman: attempt dan nama desain sama dengan baris pemilik, brand milik peminjam.
  for r in select m.*, o.product as nama_pemilik, c.nama_client from public.master_products m join public.sampling_attempts a on a.id = m.sampling_attempt_id
    join public.sampling_requests s on s.id = a.request_id and s.client_id <> m.client_id join public.register_client c on c.id = m.client_id
    left join public.master_products o on o.client_id = s.client_id and o.sampling_attempt_id = m.sampling_attempt_id
  loop
    if r.product is distinct from r.nama_pemilik or r.brand <> r.nama_client or r.product_id <> r.kode_produk or r.kode_tertunda then raise exception 'a. baris pinjaman %', r; end if;
  end loop;
  insert into catatan (isi) values ('a. Livou ' || awal_lvu), ('a. Cassca ' || awal_csc), ('a. Jojocara ' || awal_jcr);

  -- d. Nama Produksi: sambung, sambungan kedua, ganti, dan lepas. Belum ada order, jadi nomor dirapatkan.
  if pg_temp.sambung(lvu, ' lvu-uji-91 ', 'smpl_csc-14_at-1') <> 'SMPL_CSC-14' then raise exception 'd. sambung'; end if;
  if pg_temp.nomor(lvu) <> replace(awal_lvu, 'P006 SMPL_LVU-14, P007 SMPL_LVU-13', 'P006 SMPL_CSC-14, P007 SMPL_LVU-14, P008 SMPL_LVU-13') then raise exception 'd. sambung: %', pg_temp.nomor(lvu); end if;
  perform pg_temp.sambung(lvu, 'LVU-UJI-92', 'SMPL_CSC-14');
  if pg_temp.sambung(lvu, 'LVU-UJI-91', 'SMPL_CSC-13') <> 'SMPL_CSC-13' or pg_temp.nomor(lvu) <> replace(awal_lvu, 'P006 SMPL_LVU-14, P007 SMPL_LVU-13', 'P006 SMPL_CSC-13, P007 SMPL_CSC-14, P008 SMPL_LVU-14, P009 SMPL_LVU-13') then
    raise exception 'd. desain yang masih dipakai produk lain ikut hilang: %', pg_temp.nomor(lvu); end if;
  if pg_temp.sambung(lvu, 'LVU-UJI-92', null) <> 'lepas' or pg_temp.nomor(lvu) <> replace(awal_lvu, 'P006 SMPL_LVU-14, P007 SMPL_LVU-13', 'P006 SMPL_CSC-13, P007 SMPL_LVU-14, P008 SMPL_LVU-13') then raise exception 'd. lepas: %', pg_temp.nomor(lvu); end if;
  if (select last_seq from public.client_product_counters where client_id = lvu) <> 8 then raise exception 'd. penghitung sesudah lepas'; end if;
  perform pg_temp.sambung(lvu, 'LVU-UJI-91', 'SMPL_LVU-06');
  if pg_temp.nomor(lvu) <> awal_lvu then raise exception 'd. ganti ke desain sendiri: %', pg_temp.nomor(lvu); end if;
  perform pg_temp.sambung(lvu, 'LVU-UJI-91', null);
  if pg_temp.nomor(lvu) <> awal_lvu or pg_temp.nomor(csc) <> awal_csc then raise exception 'd. baris pemilik ikut hilang: %', pg_temp.nomor(lvu); end if;
  if pg_temp.sambung(csc, 'CSC-UJI-91', 'SMPL_LVU-06') <> 'SMPL_LVU-06' or pg_temp.baris(csc, 'SMPL_LVU-06') is null then raise exception 'd. arah sebaliknya'; end if;
  perform pg_temp.sambung(csc, 'CSC-UJI-91', null);
  if pg_temp.nomor(csc) <> awal_csc or pg_temp.nomor(lvu) <> awal_lvu then raise exception 'd. arah sebaliknya dilepas: %', pg_temp.nomor(csc); end if;
  -- Client di luar pasangan tetap terpisah, ke dua arah.
  for r in select * from (values (jcr, 'JCR-UJI-91', 'SMPL_CSC-04'), (jcr, 'JCR-UJI-91', 'SMPL_LVU-01'), (lvu, 'LVU-UJI-91', 'SMPL_JCR-01'), (csc, 'CSC-UJI-91', 'SMPL_JCR-01'), (lvu, 'LVU-UJI-91', 'SMPL_CSC-9999')) v(client, produk, desain) loop
    pesan := pg_temp.sambung(r.client, r.produk, r.desain);
    if pesan <> 'Desain ' || r.desain || ' tidak ditemukan untuk client ini' then raise exception 'd. client % memilih %: %', r.client, r.desain, pesan; end if;
  end loop;
  insert into catatan (isi) values ('d. Jojocara memilih desain Cassca = ' || pg_temp.sambung(jcr, 'JCR-UJI-91', 'SMPL_CSC-04'));
  perform pg_temp.masuk(stf);
  sebelum := pg_temp.jejak();
  if pg_temp.sambung(lvu, 'LVU-UJI-91', 'SMPL_CSC-14') not in ('FORBIDDEN', 'DASHBOARD_ACCESS_DENIED') or pg_temp.jejak() <> sebelum then raise exception 'd. staff bisa menyambungkan'; end if;
  perform pg_temp.masuk(own);
  -- Nama sample milik brand pasangan ikut terbaca.
  set local role authenticated;
  daftar := public.design_product_links();
  reset role;
  select string_agg(j->>'client' || ' ' || (j->>'productId') || ' ' || (j->>'sampleCode') || ' ' || (j->>'sampleProduct'), ', ' order by j->>'productId') into pesan
    from jsonb_array_elements(daftar) j where j->>'productId' in ('LVU-PNT-05', 'LVU-SKT-04', 'LVU-SHT-03', 'CSC-PNT-02', 'LVU-PNT-02');
  if pesan <> 'Cassca CSC-PNT-02 SMPL_LVU-01 Pleats Pants, Livou LVU-PNT-02 SMPL_LVU-01 Pleats Pants, Livou LVU-PNT-05 SMPL_CSC-04 Satin Pants, Livou LVU-SHT-03 SMPL_CSC-02 Barrel Shirt, Livou LVU-SKT-04 SMPL_CSC-09 A-line Skirt' then raise exception 'd. design_product_links: %', pesan; end if;

  -- e. Disambungkan sejak masih desain masuk (belum ada sample). Barisnya baru muncul saat di-approve.
  set local role authenticated;
  intake := public.design_register_create(gen_random_uuid(), 'Uji Bersama', 'AD_CSC-901', jsonb_build_array(jsonb_build_object('id', foto, 'name', 'uji.png', 'dataUrl', png, 'drawing', '[]'::jsonb)));
  reset role;
  perform pg_temp.sambung(lvu, 'LVU-UJI-93', 'SMPL_CSC-901');
  aid := pg_temp.sample(csc, 'SMPL_CSC-901_AT-1', 'Uji Bersama');
  if pg_temp.nomor(lvu) <> awal_lvu or pg_temp.nomor(csc) <> awal_csc then raise exception 'e. baris muncul sebelum approve'; end if;
  -- Tanpa tanggal dari client berarti paling akhir, sesudah SMPL_CSC-28 yang juga tanpa tanggal.
  perform pg_temp.approve(aid, null);
  if pg_temp.nomor(csc) <> awal_csc || ', P015 SMPL_CSC-901' or pg_temp.nomor(lvu) <> awal_lvu || ', P008 SMPL_CSC-901' then raise exception 'e. sesudah approve: % | %', pg_temp.nomor(csc), pg_temp.nomor(lvu); end if;
  -- Foto desain masuk pindah ke baris pemilik, bukan peminjam.
  if (select d.master_id from public.design_intake d where d.id = -intake) is distinct from pg_temp.baris(csc, 'SMPL_CSC-901')
    or (select m.product_id from public.design_register_media m where m.id = foto) is distinct from pg_temp.baris(csc, 'SMPL_CSC-901') then raise exception 'e. foto tidak di baris pemilik'; end if;
  -- Attempt berikutnya dari desain yang sama tidak membuat baris baru.
  perform pg_temp.approve(pg_temp.sample(csc, 'SMPL_CSC-901_AT-2', 'Uji Bersama'), null);
  set local role authenticated;
  perform public.master_product_sync_sampling(null);
  reset role;
  if pg_temp.nomor(csc) <> awal_csc || ', P015 SMPL_CSC-901' or pg_temp.nomor(lvu) <> awal_lvu || ', P008 SMPL_CSC-901' then raise exception 'e. attempt berikutnya: % | %', pg_temp.nomor(csc), pg_temp.nomor(lvu); end if;
  -- Baris pinjaman tidak dianggap sebagai baris pemilik saat menyusulkan pendaftaran.
  perform pg_temp.sambung(csc, 'CSC-UJI-94', 'SMPL_LVU-13');
  delete from public.master_products where id = pg_temp.baris(lvu, 'SMPL_LVU-13');
  set local role authenticated;
  daftar := public.master_product_sync_sampling(lvu);
  reset role;
  if pg_temp.baris(lvu, 'SMPL_LVU-13') is null or pg_temp.nomor(lvu) <> awal_lvu || ', P008 SMPL_CSC-901' then raise exception 'e. baris pemilik tidak disusulkan: %', pg_temp.nomor(lvu); end if;
  perform pg_temp.sambung(csc, 'CSC-UJI-94', null);
  -- Desain pinjaman tidak menghalangi Livou mendaftarkan desainnya sendiri dengan nama yang sama.
  set local role authenticated;
  perform public.design_register_create(gen_random_uuid(), 'Uji Bersama', 'AD_LVU-902', '[]');
  begin perform public.design_register_create(gen_random_uuid(), 'Boatneck Boxy', 'AD_LVU-903', '[]'); pesan := 'LOLOS'; exception when others then pesan := sqlerrm; end;
  reset role;
  if pesan <> 'DUPLICATE_DESIGN' then raise exception 'e. desain kembar milik sendiri: %', pesan; end if;

  -- f. Daftar desain: satu baris per brand dan desain; foto, PIC, dan revisi dari baris pemilik.
  set local role authenticated;
  daftar := public.design_register_list();
  reset role;
  if (select count(*) <> count(distinct j->>'id') or count(*) <> count(distinct (j->>'brand') || (j->>'sampleCode')) or not bool_and(j ? 'sharedFrom') from jsonb_array_elements(daftar) j) then raise exception 'f. baris ganda atau sharedFrom hilang'; end if;
  select string_agg((j->>'brand') || ' ' || (j->>'kodeProduk') || ' ' || (j->>'sampleCode') || ' dari ' || (j->>'sharedFrom'), ', ' order by j->>'brand', j->>'kodeProduk') into pesan from jsonb_array_elements(daftar) j where j->>'sharedFrom' is not null;
  if pesan <> 'Cassca P004 SMPL_LVU-01 dari Livou, Livou P001 SMPL_CSC-02 dari Cassca, Livou P002 SMPL_CSC-09 dari Cassca, Livou P004 SMPL_CSC-04 dari Cassca, Livou P008 AD_CSC-901 dari Cassca' then raise exception 'f. sharedFrom: %', pesan; end if;
  insert into catatan (isi) values ('f. ' || pesan);
  select j into strict pinjam from jsonb_array_elements(daftar) j where j->>'id' = pg_temp.baris(lvu, 'SMPL_CSC-901')::text;
  select j into strict milik from jsonb_array_elements(daftar) j where j->>'id' = pg_temp.baris(csc, 'SMPL_CSC-901')::text;
  if pinjam - array['id', 'brand', 'clientId', 'kodeProduk', 'sharedFrom'] <> milik - array['id', 'brand', 'clientId', 'kodeProduk', 'sharedFrom'] or pinjam->>'coverId' <> foto::text or pinjam->>'mediaCount' <> '1'
    or milik->>'sharedFrom' is not null then raise exception 'f. isi baris pinjaman % | %', pinjam, milik; end if;
  -- Menyimpan lewat id baris pinjaman mengubah foto yang sama.
  set local role authenticated;
  if public.design_media_list((pinjam->>'id')::integer) <> public.design_media_list((milik->>'id')::integer) or public.design_media_list((pinjam->>'id')::integer)#>>'{0,id}' <> foto::text then raise exception 'f. foto lewat baris pinjaman'; end if;
  begin perform public.design_register_save((pinjam->>'id')::integer, (pinjam->>'revision')::integer + 1, 'Salah', '[]'); pesan := 'LOLOS'; exception when others then pesan := sqlerrm; end;
  if pesan <> 'STALE_REVISION' then raise exception 'f. revisi lama: %', pesan; end if;
  perform public.design_register_save((pinjam->>'id')::integer, (pinjam->>'revision')::integer, 'PIC Uji', jsonb_build_array(jsonb_build_object('id', foto2, 'name', 'kedua.png', 'dataUrl', png, 'drawing', '[]'::jsonb), jsonb_build_object('id', foto, 'name', 'uji.png', 'drawing', '[]'::jsonb)));
  daftar := public.design_register_list();
  reset role;
  for r in select j from jsonb_array_elements(daftar) j where j->>'id' in (pinjam->>'id', milik->>'id') loop
    if r.j->>'pic' <> 'PIC Uji' or r.j->>'coverId' <> foto2::text or r.j->>'mediaCount' <> '2' or (r.j->>'revision')::integer <> (pinjam->>'revision')::integer + 1 then raise exception 'f. sesudah simpan %', r.j; end if;
  end loop;
  if (select count(*) from public.design_register_media m where m.product_id = (milik->>'id')::integer) <> 2 or exists (select from public.master_products m where m.id = (pinjam->>'id')::integer and (m.design_revision <> 0 or m.pic is not null)) then raise exception 'f. tersimpan di baris pinjaman'; end if;
  -- Melepas pinjaman tidak ikut menghapus foto pemilik.
  perform pg_temp.sambung(lvu, 'LVU-UJI-93', null);
  if pg_temp.nomor(lvu) <> awal_lvu or (select count(*) from public.design_register_media m where m.product_id = (milik->>'id')::integer) <> 2 then raise exception 'f. foto pemilik ikut hilang'; end if;

  -- g. Katalog kelayakan penjahit: satu baris master per desain, brand dan nama tetap milik pemilik.
  if exists (select from public.tailor_design_catalog c where c.oid is null group by c.design_key having count(*) > 1) then raise exception 'g. design_key ganda'; end if;
  if (select count(*) from public.tailor_design_catalog c where c.oid is null) <> (select count(*) from public.master_products m join public.sampling_attempts a on a.id = m.sampling_attempt_id join public.sampling_requests s on s.id = a.request_id and s.client_id = m.client_id) then raise exception 'g. baris pemilik hilang dari katalog'; end if;
  set local role authenticated;
  milik := public.tailor_design_list()->'designs';
  reset role;

  -- b. Sample yang belum Completed diselesaikan dulu di sini saja.
  insert into public.sampling_bom_revisions (request_id, attempt_id, revision, material_source, lines, confirmation)
  select a.request_id, a.id, 1, 'CLIENT', '[{"id":"uji","unit":"m","category":"FABRIC","quantity":1,"materialId":"Katun"}]', '{"note":"uji"}'
  from public.sampling_attempts a where exists (select from public.master_products m where m.sampling_attempt_id = a.id) and not exists (select from public.sampling_bom_revisions x where x.attempt_id = a.id);
  update public.sampling_attempts a set stage = 'COMPLETED' from public.master_products m where m.sampling_attempt_id = a.id and a.stage <> 'COMPLETED';
  update public.sampling_requests s set stage = 'COMPLETED' from public.master_products m join public.sampling_attempts a on a.id = m.sampling_attempt_id where s.active_attempt_id = a.id and s.stage <> 'COMPLETED';

  lume := pg_temp.uji('b. Livou Lume dari SMPL_CSC-04', 'P004/B02', 'Livou', 'SMPL_CSC-04', 'LVU-PNT-05', 'Lume Satin Pants', '91');
  noir := pg_temp.uji('b. Cassca Noir dari SMPL_LVU-01', 'P004/B03', 'Cassca', 'SMPL_LVU-01', 'CSC-PNT-02', 'Noir Pants', '91');
  bloom := pg_temp.uji('b. Livou Bloom dari SMPL_CSC-02', 'P001/B05', 'Livou', 'SMPL_CSC-02', 'LVU-SHT-03', 'Bloom Shirt', '91');
  if (select o.sampling_bom_snapshot#>>'{source,clientId}' from public.production_orders o where o.id = lume->>'id') <> csc::text then raise exception 'b. snapshot harus mencatat pemilik sample'; end if;

  -- g. Order peminjam masuk ke desain yang sama, tetapi nama dan brand yang tampil tetap milik pemilik.
  set local role authenticated;
  daftar := public.tailor_design_list()->'designs';
  reset role;
  select string_agg(j->>'product' || '/' || (j->>'brand'), ', ') into pesan from jsonb_array_elements(daftar) j where not exists (select from jsonb_array_elements(milik) x where x - 'orders' = j - 'orders');
  if pesan is not null or jsonb_array_length(daftar) <> jsonb_array_length(milik) then raise exception 'g. desain berubah karena order peminjam: %', pesan; end if;
  select string_agg(j->>'product' || '/' || (j->>'brand'), ', ' order by j->>'product') into pesan from jsonb_array_elements(daftar) j where j->'orders' ?| array[lume->>'productionCode', noir->>'productionCode', bloom->>'productionCode'];
  if pesan is distinct from 'Barrel Shirt/Cassca, Pleats Pants/Livou, Satin Pants/Cassca' then raise exception 'g. desain bersama: %', pesan; end if;
  insert into catatan (isi) values ('g. desain bersama sesudah order peminjam = ' || pesan);
  select c.design_key into strict f from public.tailor_design_catalog c where c.oid = lume->>'id';
  aid := gen_random_uuid();
  set local role authenticated;
  perform public.tailor_design_submit(jsonb_build_object('id', aid, 'tailorId', public.tailor_design_list()#>'{tailors,0,id}', 'designKey', f, 'testDate', (now() at time zone 'Asia/Jakarta')::date, 'qty', 1,
    'photos', jsonb_build_array('data:image/jpeg;base64,' || replace(encode(decode('ffd8ff' || repeat('00', 200) || 'ffd9', 'hex'), 'base64'), E'\n', ''))));
  reset role;
  select t.product || '/' || t.brand into pesan from public.tailor_design_tests t where t.id = aid;
  if pesan is distinct from 'Satin Pants/Cassca' then raise exception 'g. hasil tes penjahit: %', pesan; end if;

  -- b. Order pemilik dari sample yang sama tidak menaikkan B peminjam, dan sebaliknya.
  perform pg_temp.uji('b. Cassca Sheen dari SMPL_CSC-04', 'P005/B02', 'Cassca', 'SMPL_CSC-04', 'CSC-PNT-05', 'Sheen Pants', '91');
  perform pg_temp.uji('b. Cassca Sheen kedua', 'P005/B03', 'Cassca', 'SMPL_CSC-04', 'CSC-PNT-05', 'Sheen Pants', '92');
  perform pg_temp.uji('b. Livou Lume tidak ikut naik', 'P004/B03', 'Livou', 'SMPL_CSC-04', 'LVU-PNT-05', 'Lume Satin Pants', '92');
  gena := pg_temp.uji('b. Livou Gena dari SMPL_LVU-01', 'P003/B08', 'Livou', 'SMPL_LVU-01', 'LVU-PNT-02', 'Gena Pants', '91');
  perform pg_temp.uji('b. Cassca Mii dari SMPL_CSC-28', 'P014/B01', 'Cassca', 'SMPL_CSC-28', 'CSC-PNT-28', 'Mii Pants', '91');

  -- Buka lagi, edit, dan simpan ulang: kode tetap dan tidak ada nomor yang terbakar.
  sebelum := pg_temp.jejak();
  set local role authenticated;
  d := public.order_entry_get(lume->>'id');
  reset role;
  if d is distinct from lume then raise exception 'b. order_entry_get %', d; end if;
  d := pg_temp.simpan('Livou', 'SMPL_CSC-04', 'LVU-PNT-05', 'Lume Satin Pants', '91', lume->>'id', lume->>'productionCode', 25);
  if d->>'productionCode' <> lume->>'productionCode' or d->>'id' <> lume->>'id' or (select v.planned_quantity from public.production_order_variations v where v.production_order_id = lume->>'id') <> 25 then raise exception 'b. edit %', d; end if;
  set local role authenticated;
  d := public.order_entry_save(lume->>'id', lume->>'productionCode', lume->>'clientProductionCode', 'LVU-PNT-05', 'Lume Satin Pants', 'Livou', '[{"color":"Black","size":"M"},{"color":"White","size":"L","plannedQuantity":5}]', '[]', own::text);
  reset role;
  if d->>'productionCode' <> lume->>'productionCode' or jsonb_array_length(d->'variations') <> 2 or pg_temp.jejak() <> sebelum then raise exception 'b. simpan ulang %', d; end if;
  -- Order disimpan dulu tanpa sample, sample pasangannya dipilih belakangan.
  set local role authenticated;
  d := public.order_entry_save(null, 'x', 'PDFF_LVU-SKT-04_B-91_PRDN', 'LVU-SKT-04', 'Elaya Skirt', 'Livou', '[{"color":"Black","size":"M"}]', '[]', own::text);
  reset role;
  pesan := d->>'productionCode';
  d := pg_temp.simpan('Livou', 'SMPL_CSC-09', 'LVU-SKT-04', 'Elaya Skirt', '91', d->>'id', pesan);
  if pesan not like '%/P002/B02/%' or d->>'productionCode' <> pesan or not exists (select from public.production_orders o where o.id = d->>'id' and o.sampling_bom_snapshot->>'sampleCode' like 'SMPL\_CSC-09\_%') then
    raise exception 'b. sample menyusul % | %', pesan, d; end if;

  -- c. Ditolak tanpa jejak.
  perform pg_temp.tolak('c. belum tersambung', '22023 Produk Aluna Top (LVU-TOP-06) belum tersambung ke desain SMPL_CSC-04. Sambungkan dulu di Register Product, Nama Produksi.', 'Livou', 'SMPL_CSC-04', 'LVU-TOP-06', 'Aluna Top');
  perform pg_temp.tolak('c. nama sama tetap harus tersambung', '22023 Produk Satin Pants (LVU-TOP-06) belum tersambung ke desain SMPL_CSC-04. Sambungkan dulu di Register Product, Nama Produksi.', 'Livou', 'SMPL_CSC-04', 'LVU-TOP-06', 'Satin Pants');
  perform pg_temp.tolak('c. tersambung ke desain lain', '22023 Produk Lume Satin Pants (LVU-PNT-05) sudah tersambung ke desain SMPL_CSC-04, bukan SMPL_CSC-09', 'Livou', 'SMPL_CSC-09', 'LVU-PNT-05', 'Lume Satin Pants');
  foreach f in array array[null, '  '] loop
    perform pg_temp.tolak('c. Product ID kosong', '22023 Product ID wajib diisi untuk memakai sample SMPL_CSC-04 milik brand lain.', 'Livou', 'SMPL_CSC-04', f, 'Satin Pants');
  end loop;
  perform pg_temp.tolak('c. selection.clientId bukan pemilik', 'P0001 INELIGIBLE_SAMPLE', 'Livou', 'SMPL_CSC-04', 'LVU-PNT-05', 'Lume Satin Pants', lvu::text);
  -- Sambungan yang dipaksakan lewat tabel pun tidak membuka sample untuk client di luar pasangan.
  insert into public.design_product_links (client_id, product_id, sample_code) values (jcr, 'JCR-UJI-95', 'SMPL_CSC-04'), (lvu, 'LVU-UJI-95', 'SMPL_JCR-01');
  perform pg_temp.tolak('c. Jojocara memakai sample Cassca', 'P0001 SAMPLE_IDENTITY_MISMATCH', 'Jojocara', 'SMPL_CSC-04', 'JCR-UJI-95', 'Satin Pants');
  perform pg_temp.tolak('c. Livou memakai sample Jojocara', 'P0001 SAMPLE_IDENTITY_MISMATCH', 'Livou', 'SMPL_JCR-01', 'LVU-UJI-95', 'Lily Dress');
  perform pg_temp.tolak('c. brand tidak dikenal', 'P0001 SAMPLE_IDENTITY_MISMATCH', 'Client Tidak Ada', 'SMPL_CSC-04', 'LVU-PNT-05', 'Lume Satin Pants');
  perform public.master_product_share_sync(jcr);
  perform public.master_product_share_sync(lvu);
  if pg_temp.nomor(jcr) <> awal_jcr or pg_temp.baris(lvu, 'SMPL_JCR-01') is not null then raise exception 'c. Jojocara ikut berbagi baris'; end if;
  delete from public.design_product_links where product_id in ('JCR-UJI-95', 'LVU-UJI-95');

  -- d. Baris yang sudah punya order atau label tidak dihapus, dan nomor yang sudah terbit tidak bergeser.
  if pg_temp.sambung(lvu, 'LVU-PNT-05', null) <> 'lepas' or pg_temp.nomor(lvu) <> awal_lvu then raise exception 'd. baris yang sudah punya order hilang: %', pg_temp.nomor(lvu); end if;
  perform pg_temp.tolak('d. sesudah dilepas', '22023 Produk Lume Satin Pants (LVU-PNT-05) belum tersambung ke desain SMPL_CSC-04. Sambungkan dulu di Register Product, Nama Produksi.', 'Livou', 'SMPL_CSC-04', 'LVU-PNT-05', 'Lume Satin Pants');
  -- Naik ke Costing: produk peminjam harus tetap tersambung. Order sample sendiri tidak berubah.
  if pg_temp.naik(lume->>'id') <> 'INELIGIBLE_SAMPLE' then raise exception 'b. Costing tanpa sambungan'; end if;
  perform pg_temp.sambung(lvu, 'LVU-PNT-05', 'SMPL_CSC-04');
  if pg_temp.nomor(lvu) <> awal_lvu then raise exception 'd. disambungkan lagi: %', pg_temp.nomor(lvu); end if;
  pesan := pg_temp.naik(lume->>'id') || ' ' || pg_temp.naik(noir->>'id') || ' ' || pg_temp.naik(gena->>'id');
  if pesan <> 'COSTING COSTING COSTING' then raise exception 'b. naik ke Costing: %', pesan; end if;
  insert into catatan (isi) values ('b. naik ke Costing = ' || pesan);
  -- Sudah ada order: baris baru memakai nomor berikutnya, dan nomor yang dilepas tidak dipakai ulang.
  perform pg_temp.sambung(lvu, 'LVU-UJI-96', 'SMPL_CSC-10');
  if pg_temp.nomor(lvu) <> awal_lvu || ', P008 SMPL_CSC-10' or not (select m.kode_tertunda from public.master_products m where m.id = pg_temp.baris(lvu, 'SMPL_CSC-10')) then raise exception 'd. nomor sesudah ada order: %', pg_temp.nomor(lvu); end if;
  perform pg_temp.sambung(lvu, 'LVU-UJI-96', 'SMPL_CSC-14');
  if pg_temp.nomor(lvu) <> awal_lvu || ', P009 SMPL_CSC-14' then raise exception 'd. ganti sesudah ada order: %', pg_temp.nomor(lvu); end if;
  n := pg_temp.baris(lvu, 'SMPL_CSC-14');
  set local role authenticated;
  perform public.master_product_mark_label_issued(n);
  reset role;
  perform pg_temp.sambung(lvu, 'LVU-UJI-96', null);
  if pg_temp.nomor(lvu) <> awal_lvu || ', P009 SMPL_CSC-14' then raise exception 'd. baris berlabel hilang: %', pg_temp.nomor(lvu); end if;
  insert into catatan (isi) values ('d. Livou akhir ' || pg_temp.nomor(lvu));

  -- g. Hak akses fungsi baru, dan pemilik fungsi pemanggil bisa memanggilnya.
  fungsi := array['design_share_allowed(bigint,bigint)', 'design_share_order_client(text,bigint)', 'master_product_owner_id(integer)', 'master_product_lock(bigint)', 'master_product_add(bigint,text,uuid)', 'master_product_share_sync(bigint)'];
  select string_agg(x.role || ':' || i.f, ' ') into pesan from unnest(array['anon', 'authenticated', 'service_role']) x(role), unnest(fungsi) i(f) where has_function_privilege(x.role, 'public.' || i.f, 'execute');
  if pesan is not null then raise exception 'g. hak akses terbuka: %', pesan; end if;
  select string_agg(p.oid::regprocedure::text, ' ') into pesan from pg_proc p, unnest(fungsi) i(f)
    where p.pronamespace = 'public'::regnamespace and position(split_part(i.f, '(', 1) || '(' in p.prosrc) > 0 and not has_function_privilege(p.proowner, 'public.' || i.f, 'execute');
  if pesan is not null then raise exception 'g. pemanggil tanpa hak: %', pesan; end if;
  foreach f in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', f);
    begin perform public.master_product_share_sync(1); pesan := 'LOLOS'; exception when insufficient_privilege then pesan := 'DITOLAK'; end;
    reset role;
    if pesan <> 'DITOLAK' then raise exception 'g. % bisa menjalankan fungsi dalam', f; end if;
  end loop;
  select string_agg(p.proname || ':' || x.role, ' ' order by p.proname, x.role) into pesan from pg_proc p, unnest(array['anon', 'authenticated']) x(role)
    where p.pronamespace = 'public'::regnamespace and p.proname in ('design_product_link_ensure', 'design_product_link_set', 'design_product_links', 'design_register_list', 'design_media_list', 'design_register_save', 'design_register_create',
      'master_product_register_attempt', 'master_product_renumber', 'master_product_sync_sampling', 'tailor_design_list', 'tailor_design_submit') and has_function_privilege(x.role, p.oid, 'execute');
  if pesan <> 'design_media_list:authenticated design_product_link_set:authenticated design_product_links:authenticated design_register_create:authenticated design_register_list:authenticated design_register_save:authenticated '
    || 'master_product_sync_sampling:authenticated tailor_design_list:authenticated tailor_design_submit:authenticated' then raise exception 'g. hak akses lama berubah: %', pesan; end if;
  if has_table_privilege('authenticated', 'public.tailor_design_catalog', 'select') or (select v.reloptions from pg_class v where v.oid = 'public.tailor_design_catalog'::regclass) is distinct from array['security_invoker=true'] then raise exception 'g. view katalog lebih longgar'; end if;
  if (select string_agg(pg_get_constraintdef(c.oid), ' ') from pg_constraint c where c.conrelid = 'public.master_products'::regclass and c.contype = 'u' and pg_get_constraintdef(c.oid) like '%sampling_attempt_id%') <> 'UNIQUE (client_id, sampling_attempt_id)' then raise exception 'g. kunci unik master_products'; end if;
  if pg_temp.nomor(jcr) <> awal_jcr then raise exception 'Jojocara berubah: %', pg_temp.nomor(jcr); end if;
end $uji$;
select 'SHARED_SAMPLES_LIVOU_CASSCA_OK' as hasil, (select jsonb_agg(isi order by urut) from catatan) as catatan;
rollback;
