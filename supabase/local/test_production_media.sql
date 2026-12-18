-- Local rollback test. Never issue or rotate a durable warehouse link.
begin;
do $$declare k text:=gen_random_uuid()::text; o text;begin
 if current_database()<>'konveksi_local' then raise exception 'LOCAL_ONLY'; end if;
 select id into strict o from public.production_orders where product_note='PO/03-JCR/2612/P001/B01/G0001';
 update public.production_orders set lifecycle_stage='RECEIVE' where id=o;
 insert into public.receive_form_links(order_id, token_hash) values(o,encode(sha256(convert_to(k,'UTF8')),'hex')) on conflict(order_id) do update set token_hash=excluded.token_hash,revoked_at=null;
 perform set_config('qa.token',k,true);perform set_config('qa.oid',o,true);
end $$;
set local role anon;
do $$declare p text:=current_setting('qa.oid')||'/local-'||gen_random_uuid()::text||'.jpg'; k text:=current_setting('qa.token'); b text:='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';begin
 perform public.production_local_photo(p,k,b);
 if public.production_local_photo(p,k,null) is distinct from b then raise exception 'READ_FAILED';end if;
 begin perform public.production_local_photo(p,'wrong',null);raise exception 'TOKEN_FAILED';exception when others then if sqlerrm<>'FORBIDDEN' then raise;end if;end;
 begin perform public.production_local_photo('marker/'||p,k,b);raise exception 'SCOPE_FAILED';exception when others then if sqlerrm<>'FORBIDDEN' then raise;end if;end;
end $$;
select 'RECEIVE_MEDIA_OK' result;
rollback;