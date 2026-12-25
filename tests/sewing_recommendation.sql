-- Gladi Rekomendasi Jahit. Semuanya dibatalkan: blok ini selalu berakhir dengan
-- exception, dan `REHEARSAL_PASS` berarti lulus. Jalankan setelah migrasinya,
-- di dalam begin ... rollback.
alter table public.sewing_records disable trigger tailor_design_sewing_check;
do $gladi$
declare
  owner_id uuid := (select id from public.profiles where role = 'owner' order by username limit 1);
  staff_id uuid := (select p.id from public.profiles p where p.role = 'staff'
    and not exists (select from public.dashboard_access_members m where m.user_id = p.id) order by p.username limit 1);
  a jsonb; b jsonb; p jsonb; first_queue jsonb; w text; denied boolean;
  kini constant date := (now() at time zone 'Asia/Jakarta')::date;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  delete from public.sewing_packages;

  -- 1. Lima paket, nomor 1-5, satu varian satu paket, tidak ada yang tampil di dua daftar.
  a := public.sewing_recommendation();
  assert (select array_agg((x->>'no')::integer) from jsonb_array_elements(a->'packages') x) = array[1,2,3,4,5], 'nomor 1-5';
  assert (select count(distinct k.variation_id) from public.sewing_packages k) = 5, 'satu varian satu paket';
  assert not exists (
    select x->>'id' from (select jsonb_array_elements(a->'queue') x union all select jsonb_array_elements(a->'held')) s group by 1 having count(*) > 1
    union all
    select k.variation_id from public.sewing_packages k where k.variation_id in (
      select x->>'id' from (select jsonb_array_elements(a->'queue') x union all select jsonb_array_elements(a->'held')) s)
  ), 'satu varian satu daftar';
  assert not exists (select from jsonb_array_elements(a->'packages') x where (x->>'given')::boolean or (x->>'sewn')::integer <> 0), 'belum dibagikan';
  -- Prioritas: paket tidak pernah berstok lebih tinggi dari antrean di belakangnya.
  assert (select max((x->>'stock')::integer) from jsonb_array_elements(a->'packages') x)
    <= (select min((x->>'stock')::integer) from jsonb_array_elements(a->'queue') x), 'stok terendah lebih dulu';
  assert (select bool_and((x->>'stock')::integer >= sebelum) from (
    select x, coalesce(lag((x->>'stock')::integer) over (order by nomor), -999999) as sebelum
    from jsonb_array_elements(a->'queue') with ordinality q(x, nomor)) u(x, sebelum)), 'antrean urut stok';
  assert not exists (select from jsonb_array_elements(a->'held') x where x->>'reason' in ('FINISHING','STOCK','SEWING') and (x->>'pcs')::integer <= 0), 'alasan ditahan berisi jumlah';

  -- 2. Membuka lagi tidak menggeser apa pun.
  b := public.sewing_recommendation();
  assert a = b, 'daftar stabil';

  -- 3. Centang dan batal centang.
  p := a->'packages'->0;
  b := public.sewing_package_give((p->>'id')::bigint, true);
  assert (b->'packages'->0->>'given')::boolean and jsonb_array_length(b->'packages') = 5, 'paket 1 dibagikan';
  assert (select given_by from public.sewing_packages where id = (p->>'id')::bigint) = owner_id, 'pencentang tercatat';
  assert exists (select from public.control_events where entity = 'sewing_packages' and actor_id = owner_id and ref like 'Paket 1 · %' and at >= now()), 'masuk Activity Log';
  b := public.sewing_package_give((p->>'id')::bigint, false);
  assert not (b->'packages'->0->>'given')::boolean, 'batal dibagikan';
  b := public.sewing_package_give((p->>'id')::bigint, true);

  -- 4. Paket 2 tidak dicentang tetapi jahitannya tercatat: ditandai sendiri, nomornya tetap.
  select work_order_id into w from public.sewing_packages where no = 2;
  insert into public.sewing_records (id, work_order_id, pic_penjahit, qty_selesai, tgl_laporan) values ('gladi-1', w, 'Gladi', 4, kini);
  b := public.sewing_recommendation();
  assert (b->'packages'->1->>'given')::boolean and (b->'packages'->1->>'sewn')::integer = 4
    and b->'packages'->1->>'id' = a->'packages'->1->>'id', 'paket 2 tertandai sendiri';
  denied := false;
  begin perform public.sewing_package_give((a->'packages'->1->>'id')::bigint, false);
  exception when sqlstate '22023' then denied := sqlerrm = 'PACKAGE_STARTED'; end;
  assert denied, 'paket yang sudah dijahit tidak bisa dibatalkan';

  -- 5. Stok varian paket 3 naik: diganti kandidat berikutnya di nomor yang sama, paket lain tetap.
  first_queue := b->'queue'->0;
  update public.pancake_variations set sellable = 25 where id = (select variation_id from public.sewing_packages where no = 3);
  b := public.sewing_recommendation();
  assert jsonb_array_length(b->'packages') = 5 and b->'packages'->2->>'id' <> a->'packages'->2->>'id', 'paket 3 diganti';
  assert (select variation_id from public.sewing_packages where no = 3) = first_queue->>'id', 'diganti kandidat teratas';
  assert b->'packages'->3->>'id' = a->'packages'->3->>'id' and b->'packages'->4->>'id' = a->'packages'->4->>'id', 'paket 4 dan 5 tetap';
  denied := false;
  begin perform public.sewing_package_give((a->'packages'->2->>'id')::bigint, true);
  exception when sqlstate '22023' then denied := sqlerrm = 'PACKAGE_REPLACED'; end;
  assert denied, 'paket yang sudah diganti ditolak';

  -- 6. Sisa cutting menyusut: jumlah paket ikut, ditandai terakhir.
  update public.cutting_records c set total_cutting = 7 + (select passed_before from public.sewing_packages where no = 4)
  where c.id = (select min(id) from public.cutting_records where work_order_id = (select work_order_id from public.sewing_packages where no = 4));
  delete from public.cutting_records c where c.work_order_id = (select work_order_id from public.sewing_packages where no = 4)
    and c.id <> (select min(id) from public.cutting_records where work_order_id = c.work_order_id);
  b := public.sewing_recommendation();
  assert (b->'packages'->3->>'qty')::integer = 7 and (b->'packages'->3->>'last')::boolean, 'jumlah ikut sisa cutting';

  -- 7. Sebelum jam 08.00 daftarnya sementara; yang sudah dibagikan tetap.
  if now() >= (kini + time '08:00') at time zone 'Asia/Jakarta' then
    update public.sewing_packages set created_at = (kini + time '07:30') at time zone 'Asia/Jakarta';
    a := b; b := public.sewing_recommendation();
    assert b->'packages'->0->>'id' = a->'packages'->0->>'id' and b->'packages'->1->>'id' = a->'packages'->1->>'id', 'yang dibagikan tetap';
    assert b->'packages'->4->>'id' <> a->'packages'->4->>'id', 'sisanya disusun ulang jam 08.00';
  end if;

  -- 8. Hari berikutnya: nomor mulai dari 1 lagi, varian yang masih di penjahit tidak muncul lagi.
  update public.sewing_packages set day = sewing_packages.day - 1, created_at = created_at - interval '1 day';
  b := public.sewing_recommendation();
  assert (select count(*) from jsonb_array_elements(b->'packages') x where x->>'day' = kini::text) = 5, 'lima paket baru';
  assert (select count(*) from jsonb_array_elements(b->'packages') x where x->>'day' = (kini - 1)::text) = 2, 'riwayat hanya yang dibagikan';
  assert not exists (select from public.sewing_packages t join public.sewing_packages y on y.variation_id = t.variation_id and y.day < t.day and y.given_at is not null
    where t.day = (now() at time zone 'Asia/Jakarta')::date), 'yang masih dijahit tidak dibagikan dua kali';
  p := (select x from jsonb_array_elements(b->'held') x where x->>'id' = (select variation_id from public.sewing_packages y where y.no = 1 and y.given_at is not null));
  assert p->>'reason' = 'SEWING' and (p->>'pcs')::integer = 10, 'paket 1 kemarin: sedang dijahit';
  p := (select x from jsonb_array_elements(b->'held') x where x->>'id' = (select variation_id from public.sewing_packages y where y.no = 2 and y.given_at is not null));
  assert p->>'reason' = 'SEWING' and (p->>'pcs')::integer = 6, 'paket 2 kemarin: sisa 6 di penjahit';

  -- 9. Paket 2 tuntas: antre finishing, lalu belum masuk stok, lalu bebas lagi.
  insert into public.sewing_records (id, work_order_id, pic_penjahit, qty_selesai, tgl_laporan) values ('gladi-2', w, 'Gladi', 6, kini);
  b := public.sewing_recommendation();
  assert (select (x->>'sewn')::integer from jsonb_array_elements(b->'packages') x where x->>'day' = (kini - 1)::text and x->>'no' = '2') = 10, 'paket 2 tuntas';
  p := (select x from jsonb_array_elements(b->'held') x where x->>'id' = (select variation_id from public.sewing_packages y where y.work_order_id = w and y.day < kini limit 1));
  assert p->>'reason' = 'FINISHING' and (p->>'pcs')::integer = 10, 'antre finishing';
  insert into public.finishing_records (id, work_order_id, qty_finishing, tgl_import)
  select 'gladi-3', w, greatest(c.finished, c.stocked) - c.finished + 10, kini from public.sewing_candidates c where c.work_order_id = w;
  b := public.sewing_recommendation();
  p := (select x from jsonb_array_elements(b->'held') x where x->>'id' = (select variation_id from public.sewing_packages y where y.work_order_id = w and y.day < kini limit 1));
  assert p->>'reason' = 'STOCK' and (p->>'pcs')::integer = 10, 'belum masuk stok';
  insert into public.pancake_stock_items
  select (jsonb_populate_record(i, jsonb_build_object('id', 'gladi-4', 'quantity', 10, 'product_note', o.product_note,
    'variation_id', (select variation_id from public.sewing_packages y where y.work_order_id = w and y.day < kini limit 1)))).*
  from public.pancake_stock_items i, public.work_orders o where i.id = (select min(id) from public.pancake_stock_items) and o.id = w;
  assert (select c.status from public.sewing_candidates c where c.work_order_id = w) = 'READY', 'boleh dijahit lagi';
  assert (select c.available from public.sewing_candidates c where c.work_order_id = w) =
    (select n.cut - 10 - y.passed_before from public.sewing_packages y, public.sewing_counts(w, y.variation_id) n where y.work_order_id = w and y.day < kini limit 1), 'sisa berkurang 10';

  -- Paket 1 hanya kembali 8 dan sudah masuk stok: varian bebas lagi, 2 pcs di penjahit tidak dihitung dua kali.
  select work_order_id into w from public.sewing_packages y where y.no = 1 and y.day < kini and y.given_at is not null;
  insert into public.sewing_records (id, work_order_id, pic_penjahit, qty_selesai, tgl_laporan) values ('gladi-5', w, 'Gladi', 8, kini);
  insert into public.finishing_records (id, work_order_id, qty_finishing, tgl_import)
  select 'gladi-6', w, c.passed - c.finished, kini from public.sewing_candidates c where c.work_order_id = w;
  insert into public.pancake_stock_items
  select (jsonb_populate_record(i, jsonb_build_object('id', 'gladi-7', 'quantity', c.passed - c.stocked, 'product_note', o.product_note, 'variation_id', c.variation_id))).*
  from public.pancake_stock_items i, public.work_orders o, public.sewing_candidates c
  where i.id = (select min(id) from public.pancake_stock_items) and o.id = w and c.work_order_id = w;
  assert (select c.status = 'READY' and c.with_tailor = 2 and c.available = c.cut - c.passed - 2 from public.sewing_candidates c where c.work_order_id = w), 'paket 8/10 tidak mengunci varian';

  -- 10. Penjahit melihat, tidak bisa mencentang; tanpa sesi ditolak.
  perform set_config('request.jwt.claims', json_build_object('sub', staff_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', staff_id::text, true);
  b := public.sewing_recommendation();
  assert jsonb_array_length(b->'packages') > 0, 'staff bisa melihat';
  denied := false;
  begin perform public.sewing_package_give((b->'packages'->0->>'id')::bigint, true);
  exception when insufficient_privilege then denied := true; end;
  assert denied, 'staff tidak bisa mencentang';
  perform set_config('request.jwt.claims', '{}', true); perform set_config('request.jwt.claim.sub', '', true);
  denied := false;
  begin perform public.sewing_recommendation(); exception when insufficient_privilege then denied := true; end;
  assert denied, 'tanpa sesi ditolak';
  assert not has_function_privilege('anon', 'public.sewing_recommendation()', 'execute')
    and not has_function_privilege('anon', 'public.sewing_package_give(bigint,boolean)', 'execute')
    and not has_function_privilege('authenticated', 'public.sewing_counts(text,text)', 'execute')
    and not has_table_privilege('authenticated', 'public.sewing_packages', 'select')
    and not has_table_privilege('authenticated', 'public.sewing_candidates', 'select'), 'hak akses';

  raise exception 'REHEARSAL_PASS rekomendasi jahit';
end $gladi$;
