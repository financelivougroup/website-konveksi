-- Use Sampling PIC only until the first explicit save, including an explicit clear.
do $$
declare src text:=pg_get_functiondef('public.design_register_list()'::regprocedure);
begin
 if strpos(src,'coalesce(m.pic,r.request_details->>''picClient'')')=0 then raise exception 'unexpected design list'; end if;
 execute replace(src,'coalesce(m.pic,r.request_details->>''picClient'')','case when m.design_revision=0 then coalesce(m.pic,r.request_details->>''picClient'') else m.pic end');
end $$;
