-- Diskusi per kartu Kanban (Production Monitoring → dialog detail kartu).
--
-- Satu thread per kode produksi konveksi (`work_orders.product_note`), karena
-- kartu kanban dikelompokkan per kode itu. Tiap pesan boleh ditandai tahap
-- (`stage`) supaya diskusi bisa disaring mengikuti tab tahap yang aktif —
-- 'general' berarti tidak terikat tahap tertentu.
--
-- Diverifikasi lewat Supabase MCP pada 2026-11-04 sebelum ditulis: belum ada
-- tabel komentar/diskusi apa pun di `public`, dan konvensi tabel lain memakai
-- primary key `text` + `timestamptz default now()`.
--
-- RLS: pesan tidak boleh diubah (immutable) — koreksi dilakukan dengan
-- menghapus lalu menulis ulang, sama seperti `audit_logs` yang read-only.

create table if not exists public.production_discussions (
  id text primary key,
  product_note text not null,
  stage text not null default 'general',
  author text not null,
  author_role text,
  body text not null check (length(btrim(body)) > 0),
  created_at timestamptz not null default now(),
  constraint production_discussions_stage_check
    check (stage in ('general', 'cutting', 'sewing', 'kancing', 'finishing'))
);

create index if not exists production_discussions_thread_idx
  on public.production_discussions (product_note, created_at);

alter table public.production_discussions enable row level security;

drop policy if exists "Allow read for all" on public.production_discussions;
create policy "Allow read for all" on public.production_discussions
  for select using (true);

drop policy if exists "Allow authenticated insert" on public.production_discussions;
create policy "Allow authenticated insert" on public.production_discussions
  for insert to authenticated with check (true);

drop policy if exists "Allow authenticated delete" on public.production_discussions;
create policy "Allow authenticated delete" on public.production_discussions
  for delete to authenticated using (true);

grant select, insert, delete on public.production_discussions to authenticated;
grant select on public.production_discussions to anon;

comment on table public.production_discussions is
  'Diskusi per kartu Kanban (product_note). Satu thread per kode produksi, tiap pesan bisa ditandai tahap.';
