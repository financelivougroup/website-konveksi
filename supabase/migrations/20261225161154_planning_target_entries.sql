-- Generate Target dijalankan dari halaman Target Jahit, jadi server yang menentukan
-- planning mana yang belum masuk target. Sebelumnya tidak ada catatannya, padahal
-- generate selalu MENAMBAH qty: planning yang sama bisa terhitung dua kali.
create table if not exists public.planning_target_entries (
  planning_id bigint primary key references public.planning_produksi(id) on delete cascade,
  -- Target dihapus: catatannya ikut hilang, jadi planning-nya bisa digenerate lagi.
  target_id integer not null references public.target_jahit(id) on delete cascade,
  qty integer not null check (qty > 0),
  updated_at timestamptz not null default now()
);
create index if not exists planning_target_entries_target on public.planning_target_entries (target_id);
alter table public.planning_target_entries enable row level security;
revoke all on public.planning_target_entries from public, anon, authenticated;

-- Planning approved yang qty-nya belum masuk target penjahit + bulan itu. Kalau qty
-- planning ditambah setelah digenerate, yang tersisa hanya selisihnya.
-- Bulan target lama tersimpan sebagai teks Inggris ('November 2026'), yang baru 'YYYY-MM'.
-- Gaji juga dicocokkan lewat staff_id: ejaan nama di Expense bisa beda dari register.
create or replace function public.planning_target_pending()
returns table (id bigint, nama_penjahit text, bulan_target text, product_note text, product text,
  warna text, size text, qty integer, target_id integer, salary boolean)
language sql stable set search_path to '' as $f$
  select p.id, p.nama_penjahit, p.bulan_target, p.product_note, p.product, p.warna, p.size,
    p.qty - coalesce(e.qty, 0), t.id,
    exists (
      select from public.expense_entries x
      left join public.register_penjahit r on r.id = x.staff_id
      where x.staff_id is not null and x.sub_category_name = 'SALARY'
        and to_char(x.entry_date, 'YYYY-MM') = p.bulan_target
        and btrim(p.nama_penjahit) in (btrim(r.pic_penjahit), btrim(x.vendor_name))
    )
  from public.planning_produksi p
  left join lateral (
    select k.id from public.target_jahit k
    where k.nama = p.nama_penjahit
      and k."bulanTahun" in (p.bulan_target, to_char(to_date(p.bulan_target, 'YYYY-MM'), 'FMMonth YYYY'))
    order by k."bulanTahun" = p.bulan_target desc
    limit 1
  ) t on true
  left join public.planning_target_entries e on e.planning_id = p.id and e.target_id = t.id
  where p.status = 'approved'
    and nullif(btrim(p.nama_penjahit), '') is not null
    and nullif(btrim(p.product), '') is not null
    and p.bulan_target ~ '^\d{4}-(0[1-9]|1[0-2])$'
    and p.qty > coalesce(e.qty, 0)
$f$;
revoke all on function public.planning_target_pending() from public, anon, authenticated;

-- Isi dialog Generate Target. Haknya sama dengan kpi_generate_targets.
create or replace function public.planning_target_list() returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
begin
  perform public.dashboard_access_require('target-jahit', true);
  perform public.dashboard_access_require('planning-produksi', true);
  if auth.uid() is null or not public.kpi_can_view_team() then
    raise exception 'KPI_FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', q.id, 'namaPenjahit', q.nama_penjahit, 'bulanTarget', q.bulan_target, 'productNote', q.product_note,
      'product', q.product, 'warna', q.warna, 'size', q.size, 'qty', q.qty, 'salary', q.salary
    ) order by q.bulan_target desc, q.id desc)
    from public.planning_target_pending() q
  ), '[]'::jsonb);
end $f$;
revoke all on function public.planning_target_list() from public, anon;
grant execute on function public.planning_target_list() to authenticated;

-- Bentuk jawabannya tidak berubah. Yang baru: hanya sisa yang belum masuk yang
-- ditambahkan, lalu dicatat di planning_target_entries dalam transaksi yang sama.
create or replace function public.kpi_generate_targets(p_ids bigint[]) returns jsonb
language plpgsql security definer set search_path to 'public', 'pg_temp' as $f$
declare
  g record; d record; t integer; matched bigint; pos text;
  created integer := 0; merged integer := 0; missing jsonb := '[]';
  skipped_incomplete integer; skipped_unapproved integer;
begin
  perform public.dashboard_access_require('target-jahit', true);
  perform public.dashboard_access_require('planning-produksi', true);
  perform public.kpi_write_gate();
  if auth.uid() is null or not public.kpi_can_view_team() then
    raise exception 'KPI_FORBIDDEN' using errcode = '42501';
  end if;
  if p_ids is null or cardinality(p_ids) > 200 or cardinality(p_ids) = 0 then
    raise exception 'Pilihan Planning tidak valid.' using errcode = '22023';
  end if;
  perform 1 from public.planning_produksi where id = any(p_ids) order by id for update;
  select count(*) filter (where status is distinct from 'approved'),
    count(*) filter (where status = 'approved' and (nullif(btrim(nama_penjahit), '') is null
      or nullif(btrim(product), '') is null or qty is null or qty <= 0
      or coalesce(bulan_target, '') !~ '^\d{4}-(0[1-9]|1[0-2])$'))
    into skipped_unapproved, skipped_incomplete
    from public.planning_produksi where id = any(p_ids);
  perform set_config('kpi.audit_reason', 'Generate target dari Planning', true);

  for g in
    select q.nama_penjahit, q.bulan_target, q.target_id, q.salary, sum(q.qty) as qty, array_agg(q.id) as ids
    from public.planning_target_pending() q
    where q.id = any(p_ids)
    group by q.nama_penjahit, q.bulan_target, q.target_id, q.salary
    order by q.bulan_target, q.nama_penjahit
  loop
    if not g.salary then
      missing := missing || jsonb_build_array(jsonb_build_object('nama', g.nama_penjahit, 'bulan', g.bulan_target));
      continue;
    end if;
    if public.bulan_is_final((g.bulan_target || '-01')::date) then
      raise exception 'KPI_MONTH_FINAL: %', g.bulan_target using errcode = '55000';
    end if;
    t := g.target_id;
    if t is null then
      select posisi into pos from public.register_penjahit where pic_penjahit = g.nama_penjahit;
      insert into public.target_jahit (nama, "bulanTahun", posisi, target_monthly)
        values (g.nama_penjahit, g.bulan_target, pos, g.qty) returning id into t;
      created := created + 1;
    else
      update public.target_jahit set target_monthly = coalesce(target_monthly, 0) + g.qty where id = t;
      merged := merged + 1;
    end if;

    for d in
      select q.product_note, q.product, q.warna, sum(q.qty)::integer as qty,
        coalesce(max(c.jahit), 0) as jahit, coalesce(max(c.obras), 0) as obras
      from public.planning_target_pending() q
      left join public.production_orders o on lower(btrim(o.product_note)) = lower(btrim(q.product_note))
      left join public.production_order_prices pr on pr.production_order_id = o.id
      left join lateral (
        select max(pc.amount_per_piece) filter (where pc.component_key = 'jahit') as jahit,
          max(pc.amount_per_piece) filter (where pc.component_key = 'obras') as obras
        from public.production_order_price_components pc where pc.order_price_id = pr.id
      ) c on true
      where q.id = any(g.ids)
      group by q.product_note, q.product, q.warna
    loop
      select id into matched from public.target_jahit_detail x
        where x.target_jahit_id = t and x.product = d.product
          and x.product_note is not distinct from d.product_note and x.warna is not distinct from d.warna
        order by id limit 1 for update;
      if matched is null then
        insert into public.target_jahit_detail (target_jahit_id, product_note, product, warna, qty_target, qty_realisasi, harga_jahit, harga_obras)
          values (t, d.product_note, d.product, d.warna, d.qty, 0, d.jahit, d.obras);
      else
        update public.target_jahit_detail set qty_target = qty_target + d.qty where id = matched;
      end if;
    end loop;

    insert into public.planning_target_entries (planning_id, target_id, qty)
      select p.id, t, p.qty from public.planning_produksi p where p.id = any(g.ids)
      on conflict (planning_id) do update set target_id = excluded.target_id, qty = excluded.qty, updated_at = now();
  end loop;

  return jsonb_build_object('created', created, 'merged', merged,
    'processedFound', (select count(*) from public.planning_produksi where id = any(p_ids)),
    'skippedNotApproved', coalesce(skipped_unapproved, 0), 'skippedIncomplete', coalesce(skipped_incomplete, 0),
    'skippedNoSalary', jsonb_array_length(missing), 'missingSalary', missing);
end $f$;

notify pgrst, 'reload schema';
