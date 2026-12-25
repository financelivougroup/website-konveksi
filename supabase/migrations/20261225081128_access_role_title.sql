-- Nama peran untuk menu akun. Leader adalah peran sendiri dengan basis Supervisor,
-- jadi `role` saja menampilkan nama yang salah. Hak akses tidak berubah.
do $patch$
declare
  d text := pg_get_functiondef('public.dashboard_access_me()'::regprocedure);
  anchor constant text := '''role'',p.role,''rules''';
begin
  if position('''title''' in d) = 0 then
    if (length(d) - length(replace(d, anchor, ''))) / length(anchor) <> 1 then raise exception 'dashboard_access_me anchor'; end if;
    execute replace(d, anchor, '''role'',p.role,''title'',coalesce((select r.name from public.dashboard_access_roles r where r.id=m.role_id),initcap(p.role)),''rules''');
  end if;
end $patch$;
notify pgrst, 'reload schema';
