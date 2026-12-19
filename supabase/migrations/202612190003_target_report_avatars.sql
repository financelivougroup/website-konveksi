-- Only the illustration of issued QR labels; never expose scan tokens or issue labels.
create or replace function public.target_report_avatars()
returns table (staff_id integer, avatar_key text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.dashboard_access_require('laporan-target-jahit', false);
  return query select r.id::integer, q.avatar_key::text
  from public.register_penjahit r
  join public.qr_tailor_identities q on q.tailor_id = r.id
  where q.issued_at is not null
    and exists (select from public.profiles p where p.id = auth.uid())
    and exists (select from public.target_jahit t where t.nama = r.pic_penjahit and lower(t.posisi) = 'penjahit')
    and not exists (select from public.register_penjahit other where other.pic_penjahit = r.pic_penjahit and other.id <> r.id);
end;
$$;
revoke all on function public.target_report_avatars() from public, anon;
grant execute on function public.target_report_avatars() to authenticated;
notify pgrst, 'reload schema';