-- Gladi Generate Target. Semuanya dibatalkan: blok ini selalu berakhir dengan
-- exception, dan `REHEARSAL_PASS` berarti lulus. Jalankan setelah migrasinya,
-- di dalam begin ... rollback.
do $gladi$
declare
  owner_id uuid := (select id from public.profiles where role = 'owner' order by username limit 1);
  staff_id uuid := (select p.id from public.profiles p where p.role = 'staff'
    and not exists (select from public.dashboard_access_members m where m.user_id = p.id) order by p.username limit 1);
  a record; ids bigint[]; hasil jsonb; daftar jsonb; target integer; semula numeric; denied integer := 0;
begin
  -- Ejaan nama di Expense beda dari register, dan targetnya memakai bulan teks Inggris.
  select r.pic_penjahit as nama, to_char(x.entry_date, 'YYYY-MM') as bulan, to_char(x.entry_date, 'FMMonth YYYY') as teks
    into strict a
    from public.expense_entries x join public.register_penjahit r on r.id = x.staff_id
    where x.sub_category_name = 'SALARY' and btrim(x.vendor_name) <> btrim(r.pic_penjahit)
      and not public.bulan_is_final(x.entry_date)
      and exists (select from public.target_jahit t where t.nama = r.pic_penjahit and t."bulanTahun" = to_char(x.entry_date, 'FMMonth YYYY'))
    order by x.entry_date desc limit 1;
  select id, coalesce(target_monthly, 0) into strict target, semula from public.target_jahit where nama = a.nama and "bulanTahun" = a.teks;

  -- Gerbang desain penjahit bukan bagian yang diuji di sini.
  perform set_config('session_replication_role', 'replica', true);
  insert into public.planning_produksi (nama_penjahit, product_note, product, warna, size, qty, bulan_target, status) values
    (a.nama, 'UJI-PO', 'Dress Uji', 'Ivory', 'S', 40, a.bulan, 'approved'),
    (a.nama, 'UJI-PO', 'Dress Uji', 'Ivory', 'M', 60, a.bulan, 'approved'),
    (a.nama, 'UJI-PO', 'Dress Uji', 'Ivory', 'L', 70, a.bulan, 'draft'),
    (a.nama, 'UJI-PO', 'Dress Uji', 'Ivory', 'S', 5, '2031-01', 'approved');
  perform set_config('session_replication_role', 'origin', true);
  select array_agg(id order by id) into ids from public.planning_produksi where product_note = 'UJI-PO';

  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);

  -- 1. Hanya yang approved, bulan terbaru di atas, gajinya dikenali walau ejaannya beda.
  select jsonb_agg(x) into daftar from jsonb_array_elements(public.planning_target_list()) x where x->>'productNote' = 'UJI-PO';
  assert (select array_agg((x->>'id')::bigint) from jsonb_array_elements(daftar) x) = array[ids[4], ids[2], ids[1]], 'isi dan urutan daftar';
  assert (select array_agg((x->>'salary')::boolean) from jsonb_array_elements(daftar) x) = array[false, true, true], 'gaji per baris';

  -- 2. Masuk ke target yang sudah ada, bukan baris kedua untuk bulan yang sama.
  hasil := public.kpi_generate_targets(array[ids[1]]);
  assert (hasil->>'created', hasil->>'merged') = ('0', '1'), 'menambah target lama: ' || hasil::text;
  assert (select target_monthly from public.target_jahit where id = target) = semula + 40, 'qty pertama';
  assert not exists (select from public.target_jahit where nama = a.nama and "bulanTahun" = a.bulan), 'tidak ada baris kembar';

  -- 3. Planning yang sudah masuk tidak dihitung lagi; draft dan tanpa gaji dilewati.
  hasil := public.kpi_generate_targets(ids);
  assert (hasil->>'merged', hasil->>'skippedNotApproved', hasil->>'skippedNoSalary') = ('1', '1', '1'), 'campuran: ' || hasil::text;
  assert hasil->'missingSalary' = jsonb_build_array(jsonb_build_object('nama', a.nama, 'bulan', '2031-01')), 'siapa yang belum bergaji';
  assert (select target_monthly from public.target_jahit where id = target) = semula + 100, 'hanya sisanya yang ditambah';
  assert (select sum(qty_target) from public.target_jahit_detail where target_jahit_id = target and product_note = 'UJI-PO') = 100, 'rincian';
  hasil := public.kpi_generate_targets(ids[1:2]);
  assert (hasil->>'created', hasil->>'merged') = ('0', '0'), 'diulang: ' || hasil::text;
  assert (select target_monthly from public.target_jahit where id = target) = semula + 100, 'diulang tidak menambah';

  -- 4. Qty planning ditambah setelah digenerate: yang tersisa hanya selisihnya.
  perform set_config('session_replication_role', 'replica', true);
  update public.planning_produksi set qty = 75 where id = ids[2];
  perform set_config('session_replication_role', 'origin', true);
  assert (select (x->>'qty')::integer from jsonb_array_elements(public.planning_target_list()) x where (x->>'id')::bigint = ids[2]) = 15, 'selisih';
  perform public.kpi_generate_targets(array[ids[2]]);
  assert (select target_monthly from public.target_jahit where id = target) = semula + 115, 'selisih masuk';

  -- 5. Target dihapus: planning-nya kembali bisa digenerate, dan menjadi target baru.
  delete from public.target_jahit where id = target;
  assert (select sum((x->>'qty')::integer) from jsonb_array_elements(public.planning_target_list()) x where (x->>'id')::bigint = any(ids[1:2])) = 115, 'kembali utuh';
  hasil := public.kpi_generate_targets(ids[1:2]);
  assert (hasil->>'created', hasil->>'merged') = ('1', '0'), 'target baru: ' || hasil::text;
  assert (select target_monthly from public.target_jahit where nama = a.nama and "bulanTahun" = a.bulan) = 115, 'qty target baru';

  -- 6. Staff tidak bisa melihat daftarnya, menggenerate, atau membaca tabelnya.
  perform set_config('request.jwt.claims', json_build_object('sub', staff_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', staff_id::text, true);
  begin perform public.planning_target_list(); exception when insufficient_privilege then denied := denied + 1; end;
  begin perform public.kpi_generate_targets(array[ids[4]]); exception when insufficient_privilege then denied := denied + 1; end;
  perform set_config('role', 'authenticated', true);
  begin perform 1 from public.planning_target_entries; exception when insufficient_privilege then denied := denied + 1; end;
  perform set_config('role', 'none', true);
  assert denied = 3, 'penolakan staff: ' || denied;

  raise exception 'REHEARSAL_PASS';
end $gladi$;
