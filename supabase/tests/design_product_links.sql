-- Jalankan setelah migrasi 20261224124500, di dalam transaksi yang dibatalkan.
do $uji$
declare
  own uuid; stf uuid; links jsonb; baris jsonb; muatan jsonb; d jsonb; oid text; pesan text; sample record; jumlah integer;
begin
  select id into strict own from public.profiles where role = 'owner' order by id limit 1;
  select id into strict stf from public.profiles where role = 'staff' order by id limit 1;
  perform set_config('request.jwt.claim.sub', own::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', own, 'role', 'authenticated')::text, true);

  -- 1. Nama yang sama tersambung sendiri, yang beda belum. Di dev Gena sudah disambungkan orang, jadi dilepas dulu.
  delete from public.design_product_links where client_id = 1 and product_id = 'LVU-PNT-02';
  set local role authenticated;
  links := public.design_product_links();
  reset role;
  select j into baris from jsonb_array_elements(links) j where j->>'productId' = 'LVU-PNT-08';
  if baris->>'sampleCode' is distinct from 'SMPL_LVU-14' or baris->>'sampleProduct' is distinct from 'Row Pants' then raise exception 'ROW PANTS %', baris; end if;
  select j into baris from jsonb_array_elements(links) j where j->>'productId' = 'LVU-PNT-02';
  if baris->>'product' is distinct from 'Gena Pants' or baris->>'sampleCode' is not null then raise exception 'GENA %', baris; end if;
  if (select count(*) - count(distinct (j->>'clientId') || '|' || (j->>'productId')) from jsonb_array_elements(links) j) <> 0 then raise exception 'BARIS GANDA'; end if;

  -- 2. Pasangkan, ganti, lepas; desain client di luar pasangan Livou dan Cassca ditolak.
  set local role authenticated;
  d := public.design_product_link_set('{"clientId":"1","productId":" lvu-pnt-02 ","sampleCode":"AD_LVU-01_AT-4"}');
  if d <> '{"clientId":"1","productId":"LVU-PNT-02","sampleCode":"SMPL_LVU-01"}'::jsonb then raise exception 'SET %', d; end if;
  select j into baris from jsonb_array_elements(public.design_product_links()) j where j->>'productId' = 'LVU-PNT-02';
  if baris->>'sampleProduct' is distinct from 'Pleats Pants' or (baris->>'orders')::int < 1 then raise exception 'NAMA SAMPLE %', baris; end if;
  begin perform public.design_product_link_set('{"clientId":"1","productId":"LVU-PNT-02","sampleCode":"SMPL_JCR-01"}'); pesan := 'LOLOS';
  exception when sqlstate '22023' then pesan := sqlerrm; end;
  if pesan not like 'Desain SMPL_JCR-01 tidak ditemukan%' then raise exception 'CLIENT LAIN %', pesan; end if;
  perform public.design_product_link_set('{"clientId":"1","productId":"LVU-PNT-02","sampleCode":null}');
  select j into baris from jsonb_array_elements(public.design_product_links()) j where j->>'productId' = 'LVU-PNT-02';
  if baris->>'sampleCode' is not null then raise exception 'LEPAS %', baris; end if;
  reset role;

  -- 3. Order pertama dengan nama beda menyambungkan sendiri.
  select s.id, s.client_id, s.sample_code, s.product, a.id attempt, b.revision, c.nama_client into strict sample
  from public.sampling_requests s join public.register_client c on c.id = s.client_id join public.sampling_attempts a on a.id = s.active_attempt_id
  join lateral (select * from public.sampling_bom_revisions where attempt_id = a.id order by revision desc limit 1) b on true
  where c.nama_client = 'Cassca' and s.stage = 'COMPLETED' and a.stage = 'COMPLETED' and a.decision->>'value' = 'APPROVED' and b.confirmation is not null
  order by s.id limit 1;
  muatan := jsonb_build_object('actionKey', gen_random_uuid(),
    'order', jsonb_build_object('id', null, 'productionCode', 'pratinjau', 'clientProductionCode', 'PDFF_CSC-PNT-97_B-00_PRDN', 'productId', 'CSC-PNT-97',
      'product', 'Nama Produksi', 'brand', 'Cassca', 'variations', '[{"color":"Black","size":"M","plannedQuantity":10}]'::jsonb, 'components', '[]'::jsonb),
    'selection', jsonb_build_object('clientId', sample.client_id::text, 'requestId', sample.id, 'attemptId', sample.attempt, 'bomRevision', sample.revision));
  set local role authenticated;
  d := public.order_entry_save_sample_once(muatan);
  if public.order_entry_save_sample_once(muatan) is distinct from d then raise exception 'ULANG BEDA'; end if;
  oid := d->>'id';
  if d->>'product' <> 'Nama Produksi' then raise exception 'NAMA PRODUKSI %', d; end if;
  select j into baris from jsonb_array_elements(public.design_product_links()) j where j->>'productId' = 'CSC-PNT-97';
  reset role;
  if baris->>'sampleCode' is distinct from public.design_code(sample.sample_code) or baris->>'sampleProduct' is distinct from btrim(sample.product) then raise exception 'SAMBUNG %', baris; end if;

  -- 4. Naik ke Costing tidak lagi tertahan karena nama beda.
  begin perform public.production_lifecycle_advance(jsonb_build_object('actionKey', gen_random_uuid(), 'orderId', oid, 'target', 'COSTING', 'expectedStage', 'REQUEST')); pesan := 'NAIK';
  exception when others then pesan := sqlerrm; end;
  if pesan like '%INELIGIBLE_SAMPLE%' or pesan like '%IDENTITY%' then raise exception 'COSTING TERTAHAN NAMA %', pesan; end if;
  raise notice 'ke Costing: %', pesan;

  -- 5. Produk yang sudah tersambung ke desain lain ditolak dengan pesan yang jelas, tanpa jejak.
  perform public.design_product_link_set(jsonb_build_object('clientId', sample.client_id::text, 'productId', 'CSC-PNT-97', 'sampleCode', 'SMPL_CSC-01'));
  select count(*) into jumlah from public.production_orders;
  begin
    perform public.order_entry_save_sample_once(jsonb_set(jsonb_set(muatan, '{actionKey}', to_jsonb(gen_random_uuid())), '{order,clientProductionCode}', '"PDFF_CSC-PNT-97_B-01_PRDN"'));
    pesan := 'LOLOS';
  exception when sqlstate '22023' then pesan := sqlerrm; end;
  if pesan not like 'Produk Nama Produksi (CSC-PNT-97) sudah tersambung ke desain SMPL_CSC-01%' then raise exception 'DESAIN LAIN %', pesan; end if;
  if (select count(*) from public.production_orders) <> jumlah then raise exception 'ORDER TERTINGGAL'; end if;

  -- 6. Tanpa Product ID nama tetap harus sama.
  select s.id, s.client_id, s.product, a.id attempt, b.revision into strict sample
  from public.sampling_requests s join public.register_client c on c.id = s.client_id join public.sampling_attempts a on a.id = s.active_attempt_id
  join lateral (select * from public.sampling_bom_revisions where attempt_id = a.id order by revision desc limit 1) b on true
  where c.nama_client = 'Jojocara' and s.stage = 'COMPLETED' and a.decision->>'value' = 'APPROVED' and b.confirmation is not null order by s.id limit 1;
  muatan := jsonb_build_object('actionKey', gen_random_uuid(),
    'order', jsonb_build_object('id', null, 'productionCode', 'pratinjau', 'clientProductionCode', '', 'productId', null, 'product', 'Nama Lain', 'brand', 'Jojocara',
      'variations', '[{"color":"Black","size":"M","plannedQuantity":10}]'::jsonb, 'components', '[]'::jsonb),
    'selection', jsonb_build_object('clientId', sample.client_id::text, 'requestId', sample.id, 'attemptId', sample.attempt, 'bomRevision', sample.revision));
  begin perform public.order_entry_save_sample_once(muatan); pesan := 'LOLOS'; exception when others then pesan := sqlerrm; end;
  if pesan <> 'SAMPLE_IDENTITY_MISMATCH' then raise exception 'TANPA PRODUCT ID %', pesan; end if;
  d := public.order_entry_save_sample_once(jsonb_set(muatan, '{order,product}', to_jsonb(sample.product)));
  if d->>'productId' is not null then raise exception 'SKU KARANGAN %', d; end if;

  -- 7. Hak akses.
  perform set_config('request.jwt.claim.sub', stf::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', stf, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform public.design_product_link_set('{"clientId":"1","productId":"LVU-PNT-02","sampleCode":"SMPL_LVU-01"}'); pesan := 'LOLOS'; exception when insufficient_privilege then pesan := 'DITOLAK'; end;
  reset role;
  if pesan <> 'DITOLAK' then raise exception 'STAFF BISA MENYAMBUNGKAN'; end if;
  set local role anon;
  begin perform public.design_product_links(); pesan := 'LOLOS'; exception when insufficient_privilege then pesan := 'DITOLAK'; end;
  reset role;
  if pesan <> 'DITOLAK' then raise exception 'ANON BISA MEMBACA'; end if;
  set local role authenticated;
  begin perform 1 from public.design_product_links; pesan := 'LOLOS'; exception when insufficient_privilege then pesan := 'DITOLAK'; end;
  reset role;
  if pesan <> 'DITOLAK' then raise exception 'TABEL BISA DIBACA LANGSUNG'; end if;
end $uji$;
select 'DESIGN_PRODUCT_LINKS_OK' as hasil,
  (select count(*) from public.design_product_links where created_by is null) as tersambung_otomatis;
