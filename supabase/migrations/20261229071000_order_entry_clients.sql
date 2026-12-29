-- Order forms need client identities, not Contact access or personal information.
create or replace function public.order_entry_clients() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.dashboard_access_require('production-monitoring', false);
  perform public.dashboard_access_require('sampling', false);
  perform public.sampling_require_role(false);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'namaClient', c.nama_client) order by c.id), '[]'::jsonb)
          from public.register_client c where nullif(btrim(c.nama_client),'') is not null);
end;
$$;
revoke all on function public.order_entry_clients() from public, anon, service_role;
grant execute on function public.order_entry_clients() to authenticated;
notify pgrst, 'reload schema';
