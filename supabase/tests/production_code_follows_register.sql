-- Jalankan setelah migrasi 20261225183000 dan 20261226033000. Order disimpan lewat jalur form yang asli
-- (order_entry_save_sample_once sebagai authenticated). Semua data uji dibatalkan.
begin;

-- Sample Completed + Approved dengan BOM terkonfirmasi, seperti yang bisa dipilih di Create New Order.
-- Trigger approve yang asli memberi nomor P-nya. p_tanggal = tanggal approve yang dilaporkan client.
create function pg_temp.sample(p_client bigint, p_kode text, p_produk text, p_tanggal date default null) returns text
language plpgsql as $f$
declare rid uuid := gen_random_uuid(); aid uuid := gen_random_uuid(); own uuid := current_setting('request.jwt.claim.sub')::uuid; audit jsonb;
begin
  audit := jsonb_build_object('note', '', 'recordedBy', own, 'evidenceRef', null, 'clientReportedDate', p_tanggal,
    'recordedAt', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"'));
  insert into public.sampling_requests (id, sample_code, client_id, product, stage, active_attempt_id, created_by)
  values (rid, p_kode, p_client, p_produk, 'COMPLETED', aid, own);
  insert into public.sampling_attempts (id, request_id, sequence, stage, sample_code, created_by, decision)
  values (aid, rid, 1, 'COMPLETED', p_kode, own, jsonb_build_object('value', 'APPROVED', 'audit', audit));
  insert into public.sampling_bom_revisions (request_id, attempt_id, revision, material_source, lines, confirmation)
  values (rid, aid, 1, 'CLIENT', '[{"id":"uji","unit":"m","category":"FABRIC","quantity":1,"materialId":"Katun"}]', audit);
  return (select m.kode_produk from public.master_products m where m.sampling_attempt_id = aid and m.client_id = p_client);
end $f$;

create function pg_temp.simpan(p_sample text, p_product_id text default null, p_kode_client text default null,
  p_produk text default null, p_id text default null, p_kode text default 'pratinjau', p_qty integer default 10) returns jsonb
language plpgsql as $f$
declare muatan jsonb; d jsonb;
begin
  select jsonb_build_object('actionKey', gen_random_uuid(),
    'order', jsonb_build_object('id', p_id, 'productionCode', p_kode, 'clientProductionCode', p_kode_client, 'productId', p_product_id,
      'product', coalesce(p_produk, r.product), 'brand', c.nama_client, 'components', '[]'::jsonb,
      'variations', jsonb_build_array(jsonb_build_object('color', 'Black', 'size', 'M', 'plannedQuantity', p_qty))),
    'selection', jsonb_build_object('clientId', r.client_id::text, 'requestId', r.id, 'attemptId', r.active_attempt_id, 'bomRevision', b.revision))
  into strict muatan
  from public.sampling_requests r join public.register_client c on c.id = r.client_id
  join lateral (select revision from public.sampling_bom_revisions where attempt_id = r.active_attempt_id order by revision desc limit 1) b on true
  where r.sample_code = p_sample;
  set local role authenticated;
  d := public.order_entry_save_sample_once(muatan);
  reset role;
  return d;
end $f$;

create function pg_temp.penghitung() returns text language sql as $f$
  select md5(coalesce(string_agg(c::text, '|' order by c::text), '')) from public.production_code_counters c
$f$;

-- Pratinjau harus sama persis dengan kode yang terbit, tanpa mengubah penghitung.
create function pg_temp.uji(p_kasus text, p_harus text, p_sample text, p_product_id text default null, p_kode_client text default null, p_produk text default null) returns text
language plpgsql as $f$
declare brand text; pratinjau text; terbit text; sebelum text := pg_temp.penghitung();
begin
  select c.nama_client into strict brand from public.sampling_requests r join public.register_client c on c.id = r.client_id where r.sample_code = p_sample;
  set local role authenticated;
  pratinjau := public.production_code_preview(brand, p_product_id, p_sample);
  reset role;
  if pg_temp.penghitung() <> sebelum then raise exception '%: pratinjau mengubah penghitung', p_kasus; end if;
  terbit := pg_temp.simpan(p_sample, p_product_id, p_kode_client, p_produk)->>'productionCode';
  if terbit is distinct from p_harus then raise exception '%: terbit %, harus %', p_kasus, terbit, p_harus; end if;
  if pratinjau is distinct from terbit then raise exception '%: pratinjau %, terbit %', p_kasus, pratinjau, terbit; end if;
  return terbit;
end $f$;

do $uji$
declare
  own uuid; stf uuid; jcr bigint; lvu bigint; csc bigint; baru bigint; geser bigint; bln text := to_char(now() at time zone 'Asia/Jakarta', 'YYMM');
  g integer; n integer; b integer; kode text; pesan text; sebelum text; d jsonb; r record; oid text; f text; fungsi text[];
begin
  if current_database() <> 'konveksi_local' then raise exception 'local only'; end if;
  select id into strict own from public.profiles where role = 'owner' order by id limit 1;
  select id into strict stf from public.profiles where role = 'staff' order by id limit 1;
  select id into strict lvu from public.register_client where kode_client = '01-LVU';
  select id into strict csc from public.register_client where kode_client = '02-CSC';
  select id into strict jcr from public.register_client where kode_client = '03-JCR';
  perform set_config('request.jwt.claim.sub', own::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);

  -- a. Kasus yang dilaporkan: Slip X Dress di-approve setelah Lily Dress, dan Lily Dress sudah pernah diproduksi.
  -- Harus nomor P berikutnya dan B01. Fungsi lama menerbitkan P001/B02.
  if not exists (select from public.production_orders o where o.brand = 'Jojocara' and o.sampling_bom_snapshot->>'sampleCode' like 'SMPL_JCR-01%') then raise exception 'Lily Dress belum punya order'; end if;
  select max(substring(m.kode_produk from 2)::integer) + 1 into n from public.master_products m where m.client_id = jcr;
  select c.next_value into strict g from public.production_code_counters c where c.scope = 'G' and c.brand = 'Jojocara' and c.product_key = '';
  perform pg_temp.sample(jcr, 'SMPL_JCR-902_AT-1', 'Slip X Dress');
  kode := pg_temp.simpan('SMPL_JCR-902_AT-1')->>'productionCode';
  if kode is distinct from format('PO/03-JCR/%s/P%s/B01/G%s', bln, lpad(n::text, 3, '0'), lpad(g::text, 4, '0')) then
    raise exception 'a. produk kedua Jojocara: terbit %, harus P%/B01/G%', kode, lpad(n::text, 3, '0'), lpad(g::text, 4, '0');
  end if;
  raise notice 'a. %', kode;

  -- d, a, b. Client baru: hitungan bersih dari nol.
  select max(id) + 1 into baru from public.register_client;
  geser := baru + 1;
  insert into public.register_client (id, nama_client, kode_client, status) values (baru, 'Uji Kode', '98-UJA', 'Aktif'), (geser, 'Uji Geser', '99-UJB', 'Aktif');
  perform pg_temp.sample(baru, 'SMPL_UJA-01_AT-1', 'Gaun Satu', '2026-01-10');
  perform pg_temp.uji('d. client baru', format('PO/98-UJA/%s/P001/B01/G0001', bln), 'SMPL_UJA-01_AT-1');
  perform pg_temp.sample(baru, 'SMPL_UJA-02_AT-1', 'Gaun Dua', '2026-02-10');
  perform pg_temp.uji('a. produk kedua', format('PO/98-UJA/%s/P002/B01/G0002', bln), 'SMPL_UJA-02_AT-1');
  -- Produk yang sama tetap satu produk walau Product ID kosong, terisi, atau berganti.
  perform pg_temp.uji('b. tanpa Product ID', format('PO/98-UJA/%s/P001/B02/G0003', bln), 'SMPL_UJA-01_AT-1');
  perform pg_temp.uji('b. kode client terisi', format('PO/98-UJA/%s/P001/B03/G0004', bln), 'SMPL_UJA-01_AT-1', 'UJA-DRS-01', 'UJA-DRS-01_B-00', 'Nama Produksi');
  perform pg_temp.uji('b. Product ID lain', format('PO/98-UJA/%s/P001/B04/G0005', bln), 'SMPL_UJA-01_AT-1', 'UJA-DRS-09', 'UJA-DRS-09_B-00', 'Nama Produksi');
  perform pg_temp.uji('b. produk kedua tidak ikut naik', format('PO/98-UJA/%s/P002/B02/G0006', bln), 'SMPL_UJA-02_AT-1');
  -- Attempt berikutnya dari desain yang sama bukan produk baru.
  perform pg_temp.sample(baru, 'SMPL_UJA-01_AT-2', 'Gaun Satu', '2026-03-10');
  kode := pg_temp.uji('b. attempt berikutnya', format('PO/98-UJA/%s/P001/B05/G0007', bln), 'SMPL_UJA-01_AT-2');

  -- i. Edit dan simpan ulang tidak mengubah kode.
  d := pg_temp.simpan('SMPL_UJA-02_AT-1');
  oid := d->>'id'; kode := d->>'productionCode'; sebelum := pg_temp.penghitung();
  if kode not like '%/P002/B03/G0008' then raise exception 'i. kode awal %', kode; end if;
  if pg_temp.simpan('SMPL_UJA-02_AT-1', p_id => oid, p_kode => kode, p_qty => 25)->>'productionCode' is distinct from kode then raise exception 'i. kode berubah saat diedit'; end if;
  set local role authenticated;
  d := public.order_entry_save(oid, kode, null, null, 'Gaun Dua', 'Uji Kode', '[{"color":"Black","size":"M"},{"color":"White","size":"L"}]', '[]', own::text);
  reset role;
  if d->>'productionCode' is distinct from kode or jsonb_array_length(d->'variations') <> 2 then raise exception 'i. simpan ulang %', d; end if;
  begin update public.production_orders set product_note = kode || '9' where id = oid; pesan := 'LOLOS'; exception when others then pesan := sqlerrm; end;
  if pesan <> 'PRODUCTION_CODE_IMMUTABLE' then raise exception 'i. kode bisa diubah: %', pesan; end if;
  if pg_temp.penghitung() <> sebelum then raise exception 'i. edit membakar nomor'; end if;

  -- j. Order batal tetap dihitung, dan nomor order yang dihapus tidak dipakai lagi.
  update public.production_orders set status = 'CANCELLED' where id = oid;
  perform pg_temp.uji('j. setelah batal', format('PO/98-UJA/%s/P002/B04/G0009', bln), 'SMPL_UJA-02_AT-1');
  delete from public.sample_order_actions a using public.production_orders o where o.id = a.order_id and o.brand = 'Uji Kode' and o.product_note like '%/P002/%';
  delete from public.production_orders where brand = 'Uji Kode' and product_note like '%/P002/%';
  perform pg_temp.uji('j. setelah semua dihapus', format('PO/98-UJA/%s/P002/B05/G0010', bln), 'SMPL_UJA-02_AT-1');

  -- g. Approve bertanggal mundur boleh menggeser P selama belum ada order dari sample.
  if pg_temp.sample(geser, 'SMPL_UJB-01_AT-1', 'Rok Februari', '2026-02-10') <> 'P001' then raise exception 'g. nomor pertama'; end if;
  if pg_temp.sample(geser, 'SMPL_UJB-02_AT-1', 'Rok Januari', '2026-01-10') <> 'P001' then raise exception 'g. mundur sebelum ada order harus menggeser'; end if;
  -- Order hasil import Excel tidak mengunci.
  insert into public.production_orders (id, product_note, brand, product_id, product, created_by) values ('uji-import', 'PO/99-UJB/2501/P077/B01/G0001', 'Uji Geser', 'UJB-SKT-77', 'Rok Import', 'excel-migration:uji');
  if pg_temp.sample(geser, 'SMPL_UJB-03_AT-1', 'Rok Desember', '2025-12-10') <> 'P001' then raise exception 'g. order import tidak boleh mengunci'; end if;
  kode := pg_temp.uji('g. order pertama', format('PO/99-UJB/%s/P003/B01/G0001', bln), 'SMPL_UJB-01_AT-1');
  if pg_temp.sample(geser, 'SMPL_UJB-04_AT-1', 'Rok November', '2025-11-10') <> 'P004' then raise exception 'g. nomor bergeser setelah ada order'; end if;
  select m.* into strict r from public.master_products m where m.client_id = geser and m.kode_produk = 'P004';
  if not r.kode_tertunda or r.kode_tertunda_alasan not like 'KODE_PRODUKSI_TERBIT: % (urutan ke-1) % nomor berikutnya P004.' then raise exception 'g. alasan %', r.kode_tertunda_alasan; end if;
  -- Approve berurutan setelah itu tidak ditandai.
  if pg_temp.sample(geser, 'SMPL_UJB-05_AT-1', 'Rok Maret', '2026-03-10') <> 'P005' then raise exception 'g. nomor berikutnya'; end if;
  if (select m.kode_tertunda from public.master_products m where m.client_id = geser and m.kode_produk = 'P005') then raise exception 'g. approve berurutan ditandai tertunda'; end if;
  -- Label yang sudah terbit tetap memakai alasannya sendiri.
  perform public.master_product_mark_label_issued((select m.id from public.master_products m where m.client_id = geser and m.kode_produk = 'P003'));
  perform pg_temp.sample(geser, 'SMPL_UJB-06_AT-1', 'Rok Oktober', '2025-10-10');
  if (select m.kode_tertunda_alasan from public.master_products m where m.client_id = geser and m.kode_produk = 'P006') not like 'LABEL_QR_TERBIT:%' then raise exception 'g. alasan label'; end if;
  perform pg_temp.uji('g. P tetap', format('PO/99-UJB/%s/P003/B02/G0002', bln), 'SMPL_UJB-01_AT-1');

  -- c, f. Semua produk di Register Product, semua client: P = kode_produk, B = jumlah order produk itu + 1.
  -- Order hasil import ikut dihitung lewat Product ID yang tersambung. Sample yang belum Completed diselesaikan dulu di sini saja.
  insert into public.sampling_bom_revisions (request_id, attempt_id, revision, material_source, lines, confirmation)
  select a.request_id, a.id, 1, 'CLIENT', '[{"id":"uji","unit":"m","category":"FABRIC","quantity":1,"materialId":"Katun"}]', '{"note":"uji"}'
  from public.sampling_attempts a where exists (select from public.master_products m where m.sampling_attempt_id = a.id)
    and not exists (select from public.sampling_bom_revisions x where x.attempt_id = a.id);
  update public.sampling_attempts a set stage = 'COMPLETED' from public.master_products m where m.sampling_attempt_id = a.id and a.stage <> 'COMPLETED';
  update public.sampling_requests s set stage = 'COMPLETED' from public.master_products m join public.sampling_attempts a on a.id = m.sampling_attempt_id
    where s.active_attempt_id = a.id and s.stage <> 'COMPLETED';
  -- Rhea Top punya order import tetapi belum tersambung ke desain mana pun: order pertama menyambungkannya.
  delete from public.design_product_links where client_id = csc and (product_id = 'CSC-TOP-12' or sample_code = 'SMPL_CSC-13');
  n := 0;
  for r in
    select c.nama_client, s.sample_code, m.kode_produk, split_part(a.sample_code, '_AT-', 1) as desain, m.client_id, public.production_code_client_segment(c.kode_client, 0) as segmen,
      coalesce((select min(l.product_id) from public.design_product_links l where l.client_id = m.client_id and l.sample_code = split_part(a.sample_code, '_AT-', 1)),
        case when s.sample_code like 'SMPL_CSC-13%' then 'CSC-TOP-12' when m.client_id in (lvu, csc) then 'UJI-' || m.id end) as pid
    from public.master_products m join public.register_client c on c.id = m.client_id
    join public.sampling_attempts a on a.id = m.sampling_attempt_id join public.sampling_requests s on s.active_attempt_id = a.id
    where s.stage = 'COMPLETED' and a.stage = 'COMPLETED' and a.decision->>'value' = 'APPROVED' and m.client_id in (lvu, csc, jcr)
      and s.client_id = m.client_id order by m.id -- baris pinjaman diuji di shared_samples_livou_cassca.sql
  loop
    select count(*) + 1 into b from public.production_orders o where o.brand = r.nama_client
      and (split_part(o.sampling_bom_snapshot->>'sampleCode', '_AT-', 1) = r.desain or o.product_id = r.pid
        or o.product_id in (select l.product_id from public.design_product_links l where l.client_id = r.client_id and l.sample_code = r.desain));
    select c.next_value into strict g from public.production_code_counters c where c.scope = 'G' and c.brand = r.nama_client and c.product_key = '';
    kode := pg_temp.uji('f. ' || r.nama_client || ' ' || r.desain,
      format('PO/%s/%s/%s/B%s/G%s', r.segmen, bln, r.kode_produk, lpad(b::text, 2, '0'), lpad(g::text, 4, '0')),
      r.sample_code, r.pid, case when r.client_id in (lvu, csc) then 'PDFF_' || r.pid || '_B-90_PRDN' end);
    raise notice 'f. % % %', r.nama_client, r.desain, kode;
    if (r.pid = 'LVU-PNT-02' and b < 8) or (r.pid = 'CSC-TOP-12' and b < 9) then raise exception 'c. order import % tidak ikut dihitung', r.pid; end if;
    n := n + 1;
  end loop;
  if n < 15 then raise exception 'f. baru % produk yang teruji', n; end if;

  -- h. Produk tanpa nomor di Register Product: ditolak, tanpa jejak. Order di atas juga tidak meninggalkan sample-nya di transaksi ini.
  sebelum := pg_temp.penghitung(); select count(*) into n from public.production_orders;
  foreach f in array array['UJI-TIDAK-ADA', null] loop
    set local role authenticated;
    begin perform public.order_entry_save(null, 'x', null, f, 'Produk Karangan', 'Jojocara', '[{"color":"Black","size":"M"}]', '[]', own::text); pesan := 'LOLOS';
    exception when sqlstate '22023' then pesan := sqlerrm; end;
    reset role;
    if pesan not like 'Produk ini belum ada di Register Product.%' then raise exception 'h. Product ID %: %', f, pesan; end if;
  end loop;
  if pg_temp.penghitung() <> sebelum or (select count(*) from public.production_orders) <> n then raise exception 'h. penolakan meninggalkan jejak'; end if;
  -- Produk lama yang belum punya desain meneruskan nomor P-nya sendiri.
  insert into public.production_code_counters (scope, brand, product_key, next_value) values ('P', 'Livou', 'LVU-UJI-41', 42);
  foreach f in array array['B01', 'B02'] loop
    set local role authenticated;
    kode := public.order_entry_save(null, 'x', 'PDFF_LVU-UJI-41_' || f || '_PRDN', 'LVU-UJI-41', 'Produk Lama', 'Livou', '[{"color":"Black","size":"M"}]', '[]', own::text)->>'productionCode';
    reset role;
    if kode not like '%/P041/' || f || '/G%' then raise exception 'h. penghitung lama: %', kode; end if;
  end loop;

  -- e. Pratinjau tanpa produk tidak kosong: bundle lama belum mengirim p_sample_code dan menolak menyimpan bila kodenya kosong.
  sebelum := pg_temp.penghitung();
  set local role authenticated;
  if public.production_code_preview('Uji Kode') <> format('PO/98-UJA/%s/P%s/B%s/G0011', bln, chr(8230), chr(8230))
    or public.production_code_preview(p_brand => 'Uji Kode', p_product_id => null) is distinct from public.production_code_preview('Uji Kode', 'UJI-TIDAK-ADA', 'SMPL_UJA-77_AT-1') then
    raise exception 'e. pratinjau tanpa produk %', public.production_code_preview('Uji Kode');
  end if;
  if public.production_code_preview('Client Tidak Ada') is not null then raise exception 'e. client tidak dikenal'; end if;
  reset role;
  if pg_temp.penghitung() <> sebelum then raise exception 'e. pratinjau mengubah penghitung'; end if;
  -- Angka yang lebih panjang dari lebarnya tidak terpotong.
  update public.production_code_counters set next_value = 100 where scope = 'B' and brand = 'Uji Kode' and product_key = 'SMPL_UJA-01';
  update public.production_code_counters set next_value = 10000 where scope = 'G' and brand = 'Uji Kode';
  perform pg_temp.uji('lebar angka', format('PO/98-UJA/%s/P001/B100/G10000', bln), 'SMPL_UJA-01_AT-1');

  -- l. Satu sample dipakai dua client: SMPL_CSC-04 = Sheen Pants di Cassca dan Lume Satin Pants di Livou.
  -- P dan B mengikuti client di order, bukan pemilik sample.
  insert into public.master_products (client_id, kode_produk, product, brand, product_id, status_product, sampling_attempt_id)
  select lvu, 'P050', 'Lume Satin Pants', 'Livou', 'P050', 'Aktif', m.sampling_attempt_id
  from public.master_products m join public.sampling_attempts a on a.id = m.sampling_attempt_id where m.client_id = csc and a.sample_code like 'SMPL\_CSC-04\_AT-%'
  on conflict (client_id, sampling_attempt_id) do update set kode_produk = excluded.kode_produk;
  insert into public.design_product_links as l (client_id, product_id, sample_code) values (lvu, 'LVU-PNT-05', 'SMPL_CSC-04'), (csc, 'CSC-PNT-05', 'SMPL_CSC-04')
  on conflict (client_id, product_id) do update set sample_code = excluded.sample_code;
  select a.sample_code into strict f from public.master_products m join public.sampling_attempts a on a.id = m.sampling_attempt_id where m.client_id = csc and a.sample_code like 'SMPL\_CSC-04\_AT-%';
  select c.next_value into strict g from public.production_code_counters c where c.scope = 'G' and c.brand = 'Livou' and c.product_key = '';
  for i in 1..3 loop perform pg_temp.simpan(f, 'CSC-PNT-05', 'PDFF_CSC-PNT-05_B-8' || i || '_PRDN', 'Sheen Pants'); end loop;
  select count(*) + 1 into n from public.production_orders o where o.brand = 'Livou' and o.product_id = 'LVU-PNT-05';
  select count(*) + 1 into b from public.production_orders o where o.brand = 'Cassca' and (o.product_id = 'CSC-PNT-05' or o.sampling_bom_snapshot->>'sampleCode' like 'SMPL\_CSC-04\_AT-%');
  if b < n + 3 then raise exception 'l. fixture tidak membedakan Livou (%) dan Cassca (%)', n, b; end if;
  set local role authenticated;
  kode := public.production_code_preview('Livou', 'LVU-PNT-05', f);
  pesan := public.production_code_preview('Cassca', 'CSC-PNT-05', f);
  reset role;
  if kode is distinct from format('PO/01-LVU/%s/P050/B%s/G%s', bln, lpad(n::text, 2, '0'), lpad(g::text, 4, '0')) then raise exception 'l. Livou %', kode; end if;
  if pesan not like format('PO/02-CSC/%%/%s/B%s/G%%', (select m.kode_produk from public.master_products m join public.sampling_attempts a on a.id = m.sampling_attempt_id
    where m.client_id = csc and a.sample_code = f), lpad(b::text, 2, '0')) then raise exception 'l. Cassca %', pesan; end if;
  if public.production_code_allocate('Livou', 'LVU-PNT-05', current_date, f) is distinct from kode then raise exception 'l. kode terbit beda dari pratinjau'; end if;
  if (select string_agg(c.brand || c.next_value, ' ' order by c.brand) from public.production_code_counters c where c.scope = 'B' and c.product_key = 'SMPL_CSC-04') is distinct from format('Cassca%s Livou%s', b, n + 1) then
    raise exception 'l. penghitung B tercampur antar client';
  end if;
  raise notice 'l. % dan %', kode, pesan;

  -- Migrasi: kunci kosong hilang dan penghitung setiap desain sudah melewati jumlah order-nya.
  if exists (select from public.production_code_counters c where c.scope in ('P', 'B') and c.product_key = '') then raise exception 'kunci kosong masih ada'; end if;
  for r in select o.brand, public.design_code(o.sampling_bom_snapshot->>'sampleCode') as desain, count(*) as jumlah from public.production_orders o where o.sampling_bom_snapshot is not null group by 1, 2 loop
    if not exists (select from public.production_code_counters c where c.scope = 'B' and c.brand = r.brand and c.product_key = r.desain and c.next_value > r.jumlah) then raise exception 'penghitung % % tertinggal', r.brand, r.desain; end if;
  end loop;

  -- k. Hak akses.
  fungsi := array['public.production_code_product(text,text,text,date)', 'public.production_code_allocate(text,text,date,text)', 'public.production_code_preview(text,text,text)'];
  select string_agg(x.role || ':' || x.i, ' ' order by x.role, x.i) into pesan
  from (select rl.role, i from unnest(array['anon', 'authenticated', 'service_role']) rl(role), generate_series(1, 3) i where has_function_privilege(rl.role, fungsi[i], 'execute')) x;
  if pesan is distinct from 'authenticated:3' then raise exception 'k. hak akses: %', pesan; end if;
  if exists (select from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname = 'production_code_apply' or p.proname like 'order\_entry\_save%')
    and not has_function_privilege(p.proowner, fungsi[2], 'execute')) then raise exception 'k. pemilik jalur simpan tidak bisa menerbitkan kode'; end if;
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('production_code_allocate', 'production_code_preview')) <> 2 then raise exception 'k. tanda tangan lama masih ada'; end if;
  sebelum := pg_temp.penghitung();
  foreach f in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', f);
    begin perform public.production_code_allocate('Jojocara', null, current_date, 'SMPL_JCR-01_AT-1'); pesan := 'LOLOS'; exception when insufficient_privilege then pesan := 'DITOLAK'; end;
    if pesan <> 'DITOLAK' then raise exception 'k. % bisa membakar nomor', f; end if;
    begin perform public.production_code_product('Jojocara', null, null, null); pesan := 'LOLOS'; exception when insufficient_privilege then pesan := 'DITOLAK'; end;
    if pesan <> 'DITOLAK' then raise exception 'k. % bisa membaca nomor produk', f; end if;
    reset role;
  end loop;
  set local role anon;
  begin perform public.production_code_preview('Jojocara'); pesan := 'LOLOS'; exception when insufficient_privilege then pesan := 'DITOLAK'; end;
  reset role;
  if pesan <> 'DITOLAK' then raise exception 'k. anon bisa membaca pratinjau'; end if;
  -- Pemeriksaan Atur Akses di dalam fungsi tetap berlaku.
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform public.production_code_preview('Jojocara'); pesan := 'LOLOS'; exception when insufficient_privilege then pesan := sqlerrm; end;
  reset role;
  if pesan <> 'DASHBOARD_ACCESS_DENIED' then raise exception 'k. akun tanpa profil: %', pesan; end if;
  begin perform public.production_code_allocate('Jojocara', null, current_date, 'SMPL_JCR-01_AT-1'); pesan := 'LOLOS'; exception when insufficient_privilege then pesan := sqlerrm; end;
  if pesan <> 'DASHBOARD_ACCESS_DENIED' or pg_temp.penghitung() <> sebelum then raise exception 'k. penerbitan tanpa akses: %', pesan; end if;
end $uji$;
select 'PRODUCTION_CODE_FOLLOWS_REGISTER_OK' as hasil;
rollback;
