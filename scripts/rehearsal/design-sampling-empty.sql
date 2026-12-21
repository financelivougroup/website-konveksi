-- ROLLBACK ONLY: run as a single MCP call. Expected exception ROLLBACK_TEST_OK.
DO $rollout$ BEGIN
 IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '172.22.0.3'::inet OR to_regclass('public.dashboard_access_roles') IS NULL OR to_regclass('public.production_orders') IS NULL THEN RAISE EXCEPTION 'target mismatch'; END IF;
 PERFORM set_config('lock_timeout','2s',true);
DO $migration$
DECLARE
  body text;
  fn regprocedure;
  anchor text;
  replacement text;
BEGIN
LOCK TABLE public.sampling_requests, public.sampling_attempts, public.master_products IN ACCESS EXCLUSIVE MODE;
IF EXISTS(SELECT FROM public.sampling_requests) OR EXISTS(SELECT FROM public.sampling_attempts) OR EXISTS(SELECT FROM public.master_products) OR to_regclass('public.sampling_product_numbers') IS NOT NULL THEN RAISE EXCEPTION 'Target no longer empty'; END IF;
  CREATE FUNCTION public.sampling_product_key(p_name text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $key$
    SELECT lower(btrim(regexp_replace(p_name,'[[:space:]]+',' ','g')))
  $key$;
  REVOKE ALL ON FUNCTION public.sampling_product_key(text) FROM PUBLIC,anon,authenticated,service_role;

  -- Durable high-water marks survive deletion. Suffix ownership prevents cross-client collisions.
  CREATE TABLE public.sampling_client_numbers (
    client_id bigint PRIMARY KEY,
    suffix text NOT NULL UNIQUE CHECK (suffix ~ '^[A-Z0-9]+$'),
    last_product integer NOT NULL CHECK (last_product >= 0)
  );
  CREATE TABLE public.sampling_product_numbers (
    client_id bigint REFERENCES public.sampling_client_numbers(client_id),
    product_key text CHECK (product_key <> ''),
    product_number integer NOT NULL CHECK (product_number > 0),
    last_attempt integer NOT NULL CHECK (last_attempt > 0),
    PRIMARY KEY (client_id,product_key), UNIQUE (client_id,product_number)
  );
  ALTER TABLE public.sampling_client_numbers ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.sampling_product_numbers ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.sampling_client_numbers,public.sampling_product_numbers FROM PUBLIC,anon,authenticated,service_role;

  ALTER TABLE public.sampling_requests ADD COLUMN legacy_sample_code text UNIQUE;
  ALTER TABLE public.sampling_attempts ADD COLUMN sample_code text UNIQUE
    CHECK (sample_code ~ '^SMPL_[A-Z0-9]+-[0-9]+_AT-[1-9][0-9]*$');
  ALTER TABLE public.sampling_attempts ALTER COLUMN sample_code SET NOT NULL;
  -- Called only from the gated mutation after receipt replay and stage checks.
  CREATE FUNCTION public.sampling_allocate_code(p_client bigint,p_product text) RETURNS text
  LANGUAGE plpgsql SET search_path = pg_catalog AS $allocator$
  DECLARE
    k text := public.sampling_product_key(p_product);
    s text; locked_suffix text; pn integer; an integer;
  BEGIN
    IF nullif(k,'') IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT: product'; END IF;
    SELECT substring(upper(btrim(kode_client)) from '^(?:[A-Z0-9]+-)?([A-Z0-9]+)$') INTO s
      FROM public.register_client WHERE id=p_client FOR SHARE;
    IF s IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT: client code'; END IF;
    INSERT INTO public.sampling_client_numbers(client_id,suffix,last_product) VALUES(p_client,s,0)
      ON CONFLICT (client_id) DO NOTHING;
    SELECT suffix INTO STRICT locked_suffix FROM public.sampling_client_numbers WHERE client_id=p_client FOR UPDATE;
    IF locked_suffix <> s THEN RAISE EXCEPTION 'SAMPLING_CLIENT_SUFFIX_CHANGED'; END IF;
    UPDATE public.sampling_product_numbers SET last_attempt=last_attempt+1
      WHERE client_id=p_client AND product_key=k RETURNING product_number,last_attempt INTO pn,an;
    IF NOT FOUND THEN
      UPDATE public.sampling_client_numbers SET last_product=last_product+1 WHERE client_id=p_client
        RETURNING last_product INTO pn;
      an:=1;
      INSERT INTO public.sampling_product_numbers VALUES(p_client,k,pn,an);
    END IF;
    RETURN format('SMPL_%s-%s_AT-%s',s,CASE WHEN pn<10 THEN '0'||pn ELSE pn::text END,an);
  END $allocator$;
  REVOKE ALL ON FUNCTION public.sampling_allocate_code(bigint,text) FROM PUBLIC,anon,authenticated,service_role;

  -- Preserve all current validations, approval gates, receipt logic, function owners and ACLs.
  FOR fn,anchor,replacement IN SELECT * FROM (VALUES
    ('public.sampling_mutate(text,jsonb)'::regprocedure,
     $old$'SMP-'||nextval('public.sampling_code_seq')$old$,
     $new$public.sampling_allocate_code(cid,p_input->>'product')$new$),
    ('public.sampling_mutate(text,jsonb)'::regprocedure,
     $old$INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,created_by) VALUES(aid,rid,n,'PROGRESS',actor);$old$,
     $new$IF req.active_attempt_id IS NOT NULL THEN
   UPDATE public.sampling_requests SET sample_code=public.sampling_allocate_code(req.client_id,req.product)
     WHERE id=rid RETURNING sample_code INTO req.sample_code;
 END IF;
 INSERT INTO public.sampling_attempts(id,request_id,sequence,stage,created_by,sample_code)
 VALUES(aid,rid,n,'PROGRESS',actor,req.sample_code);$new$),
    ('public.sampling_list(jsonb)'::regprocedure,
     $old$strpos(lower(r.sample_code),term)>0$old$,
     $new$strpos(lower(r.sample_code),term)>0 OR strpos(lower(r.legacy_sample_code),term)>0
    OR EXISTS (SELECT FROM public.sampling_attempts history WHERE history.request_id=r.id AND strpos(lower(history.sample_code),term)>0)$new$),
    ('public.sampling_project(uuid)'::regprocedure,$old$'sequence',a.sequence$old$,$new$'sequence',a.sequence,'sampleCode',a.sample_code$new$),
    ('public.sampling_billing_get(jsonb)'::regprocedure,$old$'sampleCode',r.sample_code$old$,$new$'sampleCode',a.sample_code$new$),
    ('public.sampling_invoice_project(uuid)'::regprocedure,$old$'sampleCode',r.sample_code$old$,$new$'sampleCode',a.sample_code$new$)
  ) AS edits(signature,old_text,new_text) LOOP
    body:=pg_get_functiondef(fn);
    IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'SAMPLING_RPC_DRIFT: %',fn; END IF;
    EXECUTE replace(body,anchor,replacement);
  END LOOP;
  NOTIFY pgrst, 'reload schema';
END $migration$;
DO $migration$
DECLARE
  body text := pg_get_functiondef('public.sampling_project(uuid)'::regprocedure);
  anchor constant text := $key$'sampleCode',a.sample_code$key$;
  addition constant text := $key$,'designVersion',a.design_version$key$;
  fingerprint text;
BEGIN
  ALTER TABLE public.sampling_attempts ADD COLUMN design_version integer
    CONSTRAINT sampling_attempts_design_version_positive CHECK (design_version > 0);

  -- Preserve invoker rights, ACL, and every existing field of the current projector.
  IF array_length(string_to_array(body,anchor),1) <> 2 OR position('designVersion' in body)>0 THEN
    RAISE EXCEPTION 'UNEXPECTED_SAMPLING_PROJECT';
  END IF;
  EXECUTE replace(body,anchor,anchor||addition);
  NOTIFY pgrst, 'reload schema';
END $migration$;
-- Local Sampling: only a decision can carry an explicit JSON null date.
-- Leave the shared audit validator (including BOM confirmation) unchanged.
DO $migration$
DECLARE
  mutate text := pg_get_functiondef('public.sampling_mutate(text,jsonb)'::regprocedure);
  progress text := pg_get_functiondef('public.sampling_progress_write(jsonb,boolean)'::regprocedure);
  old_decision constant text := $old$aud:=public.sampling_audit(p_input->'audit',actor);
 IF p_input->>'decision'='REJECTED'$old$;
  new_decision constant text := $new$IF p_input#>'{audit,clientReportedDate}' = 'null'::jsonb THEN
  aud:=p_input->'audit';
  PERFORM public.sampling_check_keys(aud,ARRAY['clientReportedDate','note','evidenceRef']);
  IF jsonb_typeof(aud->'note') IS DISTINCT FROM 'string'
   OR jsonb_typeof(aud->'evidenceRef') NOT IN ('null','string') THEN
   RAISE EXCEPTION 'INVALID_INPUT: audit' USING ERRCODE='22023';
  END IF;
  aud:=aud||jsonb_build_object('recordedBy',actor::text,'recordedAt',clock_timestamp());
 ELSE
  aud:=public.sampling_audit(p_input->'audit',actor);
 END IF;
 IF p_input->>'decision'='REJECTED'$new$;
  old_submit constant text := $old$IF (btrim(p_input->>'note')='' OR (jsonb_array_length(p_input->'mediaRefs')=0 AND NOT waiver)) THEN
   RAISE EXCEPTION 'INVALID_INPUT: note and evidence required'$old$;
  new_submit constant text := $new$IF jsonb_array_length(p_input->'mediaRefs')=0 AND NOT waiver THEN
   RAISE EXCEPTION 'INVALID_INPUT: evidence required'$new$;
BEGIN
  IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '172.22.0.3'::inet THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  IF position(new_decision in mutate)=0 THEN
    IF cardinality(string_to_array(mutate,old_decision))<>2 THEN RAISE EXCEPTION 'Unexpected decision guard'; END IF;
    EXECUTE replace(mutate,old_decision,new_decision);
  END IF;
  -- Draft already accepts ''. Keep the string/length, evidence and completion checks.
  IF position(new_submit in progress)=0 THEN
    IF cardinality(string_to_array(progress,old_submit))<>2 THEN RAISE EXCEPTION 'Unexpected submit guard'; END IF;
    EXECUTE replace(progress,old_submit,new_submit);
  END IF;
END $migration$;
-- Only an undecided active Waiting attempt may draft before approval.
-- Patch just the BOM gate; preserve workcodes, decision audit, ACLs and receipts.
DO $migration$
DECLARE
  body text := pg_get_functiondef('public.sampling_mutate(text,jsonb)'::regprocedure);
  old_gate constant text := $old$IF att.stage<>'WAITING_CONFIRMATION' OR att.decision->>'value' IS DISTINCT FROM 'APPROVED' THEN RAISE EXCEPTION 'INVALID_STATE'; END IF;$old$;
  new_gate constant text := $new$IF req.stage IS DISTINCT FROM 'WAITING_CONFIRMATION'
    OR att.stage IS DISTINCT FROM 'WAITING_CONFIRMATION'
    OR (att.decision->>'value' IS DISTINCT FROM 'APPROVED'
        AND NOT (p_action='draft' AND att.decision IS NULL)) THEN
   RAISE EXCEPTION 'INVALID_STATE';
 END IF;$new$;
BEGIN
  IF strpos(body, new_gate) > 0 AND strpos(body, old_gate) = 0 THEN RETURN; END IF;
  IF array_length(string_to_array(body, old_gate), 1) IS DISTINCT FROM 2
     OR strpos(body, new_gate) > 0 THEN
    RAISE EXCEPTION 'Unexpected sampling_mutate BOM gate';
  END IF;
  EXECUTE replace(body, old_gate, new_gate);
END $migration$;
-- Product identity is the Sampling design, not each individual approval.
-- Keep the existing per-client numbering and issued-label protection.
do $patch$
declare original text; marker text := 'INSERT INTO public.client_product_counters';
begin
 select pg_get_functiondef('public.master_product_register_attempt(uuid)'::regprocedure) into original;
 if position(marker in original)=0 then raise exception 'Unexpected product allocator'; end if;
 if position('same design' in original)=0 then
 execute replace(original,marker,$body$
  -- same design, even after a further approved attempt
  SELECT m.* INTO v_existing FROM public.master_products m
  JOIN public.sampling_attempts a ON a.id=m.sampling_attempt_id
  WHERE m.client_id=v_client_id AND v_attempt.sample_code ~ '^SMPL_.*_AT-[0-9]+$'
    AND split_part(a.sample_code,'_AT-',1)=split_part(v_attempt.sample_code,'_AT-',1)
  ORDER BY m.id LIMIT 1;
  IF FOUND THEN RETURN public.master_product_project(v_existing); END IF;
  INSERT INTO public.client_product_counters$body$);
 end if;
end $patch$;

create table public.design_register_media (
 id uuid primary key, product_id int not null references public.master_products(id) on delete cascade,
 position int not null check(position between 1 and 8), name text not null, drawing jsonb,
 content text not null, updated_by uuid not null references public.profiles(id), updated_at timestamptz not null default now()
);
create index design_register_media_order on public.design_register_media(product_id,position);
alter table public.design_register_media enable row level security;
revoke all on public.design_register_media from public,anon,authenticated;
alter table public.master_products add column design_revision int not null default 0;

create function public.design_register_list() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.master_product_require_role(false);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'brand',m.brand,'clientId',m.client_id,'product',m.product,
 'kodeProduk',m.kode_produk,'sampleCode',split_part(a.sample_code,'_AT-',1),'pic',coalesce(m.pic,r.request_details->>'picClient'),
 'createdAt',r.created_at,'revision',m.design_revision,'mediaCount',(select count(*) from public.design_register_media f where f.product_id=m.id),
 'coverId',(select f.id from public.design_register_media f where f.product_id=m.id order by f.position limit 1)) order by r.created_at desc,m.id desc),'[]')
 from public.master_products m join public.sampling_attempts a on a.id=m.sampling_attempt_id join public.sampling_requests r on r.id=a.request_id
 where a.decision->>'value'='APPROVED');
end $$;
create function public.design_media_list(p_product_id int) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.master_product_require_role(false);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'drawing',drawing) order by position),'[]') from public.design_register_media where product_id=p_product_id);
end $$;
create function public.design_media_content(p_id uuid) returns text language plpgsql stable security definer set search_path='' as $$
begin
 perform public.master_product_require_role(false);
 return (select content from public.design_register_media where id=p_id);
end $$;
create function public.design_register_save(p_product_id int,p_revision int,p_pic text,p_media jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.master_product_require_role(true); m public.master_products; item jsonb; k uuid; ids uuid[]:='{}';
begin
 select mp.* into strict m from public.master_products mp join public.sampling_attempts a on mp.sampling_attempt_id=a.id where mp.id=p_product_id and a.decision->>'value'='APPROVED' for update of mp;
 if p_revision is distinct from m.design_revision then raise exception 'STALE_REVISION'; end if;
 if jsonb_typeof(p_media) is distinct from 'array' or jsonb_array_length(p_media)>8 or octet_length(p_media::text)>9000000 or length(p_pic)>160 then raise exception 'INVALID_INPUT'; end if;
 for item in select value from jsonb_array_elements(p_media) loop
  k:=(item->>'id')::uuid;
  if k is null or k=any(ids) or coalesce(length(trim(item->>'name')),0) not between 1 and 255 or octet_length((item->'drawing')::text)>512000 then raise exception 'INVALID_INPUT'; end if;
  ids:=array_append(ids,k);
  if item->>'dataUrl' is not null then
    perform public.register_check_file(item->>'dataUrl',768000,false);
    insert into public.design_register_media(id,product_id,position,name,drawing,content,updated_by) values(k,m.id,cardinality(ids),item->>'name',item->'drawing',item->>'dataUrl',actor);
  else
    update public.design_register_media set name=item->>'name',position=cardinality(ids),drawing=item->'drawing',updated_by=actor,updated_at=now() where id=k and product_id=m.id;
    if not found then raise exception 'INVALID_MEDIA'; end if;
  end if;
 end loop;
 delete from public.design_register_media where product_id=m.id and not(id=any(ids));
 update public.master_products set pic=nullif(trim(p_pic),''),design_revision=design_revision+1 where id=m.id;
 return true;
end $$;
revoke all on function public.design_register_list(),public.design_media_list(int),public.design_media_content(uuid),public.design_register_save(int,int,text,jsonb) from public,anon,authenticated;
grant execute on function public.design_register_list(),public.design_media_list(int),public.design_media_content(uuid),public.design_register_save(int,int,text,jsonb) to authenticated;
notify pgrst,'reload schema';
-- Use Sampling PIC only until the first explicit save, including an explicit clear.
do $$
declare src text:=pg_get_functiondef('public.design_register_list()'::regprocedure);
begin
 if strpos(src,'coalesce(m.pic,r.request_details->>''picClient'')')=0 then raise exception 'unexpected design list'; end if;
 execute replace(src,'coalesce(m.pic,r.request_details->>''picClient'')','case when m.design_revision=0 then coalesce(m.pic,r.request_details->>''picClient'') else m.pic end');
end $$;
-- A registered design is not a production master until its first approval.
create table public.design_intake(
 id int generated always as identity primary key, request_id uuid unique not null, actor uuid not null references public.profiles(id),
 client_id bigint not null references public.register_client(id), product text not null, sample_code text unique not null,
 canonical_code text unique not null, pic text, revision int not null default 0, created_at timestamptz not null default now(),
 master_id integer unique references public.master_products(id)
);
create table public.design_chunks(actor uuid not null references public.profiles(id), media_id uuid not null, idx int not null check(idx between 0 and 63), part text not null, created_at timestamptz not null default now(),primary key(actor,media_id,idx));
alter table public.design_chunks enable row level security;
alter table public.design_intake enable row level security;
revoke all on public.design_intake,public.design_chunks from public,anon,authenticated;
alter table public.design_register_media alter column product_id drop not null,
 add column intake_id int references public.design_intake(id) on delete cascade,
 add constraint one_media_parent check(num_nonnulls(product_id,intake_id)=1);
alter table public.sampling_product_numbers drop constraint sampling_product_numbers_last_attempt_check,add constraint sampling_product_numbers_last_attempt_check check(last_attempt>=0);

create function public.design_media_chunk(p_id uuid,p_index int,p_content text) returns boolean language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=public.master_product_require_role(true);
begin
 if coalesce(octet_length(p_content),0) not between 1 and 480000 then raise exception 'INVALID_FILE';end if;
 if p_index=0 then delete from public.design_chunks where created_at<now()-interval '1 day';end if;
 insert into public.design_chunks(actor,media_id,idx,part) values(actor_id,p_id,p_index,p_content) on conflict(actor,media_id,idx) do update set part=excluded.part,created_at=now();return true;
end $$;
create function public.design_check_media(url text) returns void language plpgsql immutable set search_path='' as $$
declare b bytea; mime text:=split_part(url,',',1);
begin
 if url is null or length(url)>27962100 then raise exception 'INVALID_FILE';end if;
 if mime like 'data:image/%' then perform public.register_check_file(url,20971520,false);return;end if;
 b:=decode(substr(url,length(mime)+2),'base64');
 if length(b) not between 12 and 20971520 or not ((mime in ('data:video/mp4;base64','data:video/quicktime;base64') and substring(b from 5 for 4)=decode('66747970','hex')) or (mime='data:video/webm;base64' and substring(b from 1 for 4)=decode('1a45dfa3','hex'))) then raise exception 'INVALID_FILE';end if;
end $$;
create or replace function public.design_register_save(p_product_id int,p_revision int,p_pic text,p_media jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=public.master_product_require_role(true); rev int; item jsonb; k uuid; ids uuid[]:='{}'; url text; cnt int; n int; main int; draft int;
begin
 if p_product_id<0 then
  select revision,id into rev,draft from public.design_intake where id=-p_product_id and master_id is null for update;
 else
  select mp.design_revision,mp.id into rev,main from public.master_products mp join public.sampling_attempts a on mp.sampling_attempt_id=a.id where mp.id=p_product_id and a.decision->>'value'='APPROVED' for update of mp;
 end if;
 if rev is null or rev is distinct from p_revision then raise exception 'STALE_REVISION';end if;
 if jsonb_typeof(p_media) is distinct from 'array' or jsonb_array_length(p_media)>8 or length(p_pic)>160 then raise exception 'INVALID_INPUT'; end if;
 for item in select value from jsonb_array_elements(p_media) loop
  k:=(item->>'id')::uuid;
  if k is null or k=any(ids) or coalesce(length(trim(item->>'name')),0) not between 1 and 255 or octet_length((item->'drawing')::text)>512000 then raise exception 'INVALID_INPUT'; end if;
  ids:=array_append(ids,k);url:=item->>'dataUrl';cnt:=(item->>'chunkCount')::int;
  if cnt is not null then
    if cnt not between 1 and 64 or url is not null then raise exception 'INVALID_FILE';end if;
    select count(*),string_agg(part,'' order by idx) into n,url from public.design_chunks where actor=actor_id and media_id=k and idx<cnt;
    if n<>cnt then raise exception 'INVALID_FILE';end if;
    delete from public.design_chunks where actor=actor_id and media_id=k;
  end if;
  if url is not null then
    perform public.design_check_media(url);
    insert into public.design_register_media(id,product_id,intake_id,position,name,drawing,content,updated_by) values(k,main,draft,cardinality(ids),item->>'name',item->'drawing',url,actor_id);
  else
    update public.design_register_media set name=item->>'name',position=cardinality(ids),drawing=item->'drawing',updated_by=actor_id,updated_at=now() where id=k and (product_id=main or intake_id=draft);
    if not found then raise exception 'INVALID_MEDIA'; end if;
  end if;
 end loop;
 delete from public.design_register_media where (product_id=main or intake_id=draft) and not(id=any(ids));
 if main is not null then update public.master_products set pic=nullif(trim(p_pic),''),design_revision=design_revision+1 where id=main;
 else update public.design_intake set pic=nullif(trim(p_pic),''),revision=revision+1 where id=draft;end if;
 return true;
end $$;
create function public.design_register_create(p_request_id uuid,p_product text,p_code text,p_media jsonb) returns int language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=public.master_product_require_role(true); c text:=upper(trim(p_code)); k text:=public.sampling_product_key(p_product); s text; pn int; cid bigint; draft int; entry public.design_intake; by_name public.sampling_product_numbers; canonical text;
begin
 if coalesce(length(k),0) not between 1 and 180 or length(p_product)>180 or p_request_id is null then raise exception 'INVALID_INPUT';end if;
 if c is null or c !~ '^(AD|SMPL)_[A-Z0-9]+-(0[1-9]|[1-9][0-9]{0,6})$' then raise exception 'INVALID_CODE';end if;
 s:=split_part(split_part(c,'_',2),'-',1);pn:=split_part(c,'-',2)::int;
 canonical:='SMPL_'||s||'-'||case when pn<10 then '0'||pn else pn::text end;
 select id into cid from public.register_client where upper(trim(kode_client)) ~ ('^([A-Z0-9]+-)?'||s||'$') for share;
 if cid is null then raise exception 'UNKNOWN_BRAND';end if;
 insert into public.sampling_client_numbers(client_id,suffix,last_product) values(cid,s,0) on conflict(client_id) do nothing;
 perform 1 from public.sampling_client_numbers where client_id=cid and suffix=s for update;
 if not found then raise exception 'UNKNOWN_BRAND';end if;
 select * into entry from public.design_intake where request_id=p_request_id;
 if found then
  if entry.actor=actor_id and entry.sample_code=c and entry.product=trim(p_product) then return coalesce(entry.master_id,-entry.id);end if;
  raise exception 'DUPLICATE_DESIGN';
 end if;
 select * into by_name from public.sampling_product_numbers where client_id=cid and product_key=k;
 if by_name.product_number is distinct from pn and by_name.product_key is not null then raise exception 'DUPLICATE_DESIGN';end if;
 if exists(select from public.master_products m join public.sampling_attempts a on a.id=m.sampling_attempt_id where m.client_id=cid and (split_part(a.sample_code,'_AT-',1)=canonical or public.sampling_product_key(m.product)=k)) then raise exception 'DUPLICATE_DESIGN';end if;
 if by_name.product_key is null then
  insert into public.sampling_product_numbers(client_id,product_key,product_number,last_attempt) values(cid,k,pn,0);
  update public.sampling_client_numbers set last_product=greatest(last_product,pn) where client_id=cid;
 end if;
 insert into public.design_intake(request_id,actor,client_id,product,sample_code,canonical_code) values(p_request_id,actor_id,cid,trim(p_product),c,canonical) returning id into draft;
 perform public.design_register_save(-draft,0,null,p_media);
 return -draft;
exception when unique_violation then raise exception 'DUPLICATE_DESIGN';end $$;

create function public.design_promote() returns trigger language plpgsql security definer set search_path='' as $$
declare code text; d public.design_intake;
begin
 select split_part(a.sample_code,'_AT-',1) into code from public.sampling_attempts a where a.id=new.sampling_attempt_id and a.decision->>'value'='APPROVED';
 if code is null then return new;end if;
 update public.design_intake set master_id=new.id where canonical_code=code and client_id=new.client_id and master_id is null returning * into d;
 if found then
  update public.design_register_media set product_id=new.id,intake_id=null where intake_id=d.id;
  update public.master_products set pic=d.pic,design_revision=d.revision where id=new.id;
 end if;return new;
end $$;
create trigger design_promote after insert on public.master_products for each row execute function public.design_promote();
create or replace function public.design_media_list(p_product_id int) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.master_product_require_role(false);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'drawing',drawing) order by position),'[]') from public.design_register_media where product_id=p_product_id or intake_id=-p_product_id);
end $$;
create or replace function public.design_register_list() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.master_product_require_role(false);
 return (with items as (
 select m.id,m.brand,m.client_id,m.product,m.kode_produk,coalesce(d.sample_code,split_part(a.sample_code,'_AT-',1)) code,
 case when m.design_revision=0 then coalesce(m.pic,r.request_details->>'picClient') else m.pic end pic,
 coalesce(d.created_at,r.created_at) created,m.design_revision rev
 from public.master_products m join public.sampling_attempts a on a.id=m.sampling_attempt_id join public.sampling_requests r on r.id=a.request_id left join public.design_intake d on d.master_id=m.id where a.decision->>'value'='APPROVED'
 union all select -d.id,c.nama_client,d.client_id,d.product,null,d.sample_code,d.pic,d.created_at,d.revision from public.design_intake d join public.register_client c on c.id=d.client_id where d.master_id is null)
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'brand',i.brand,'clientId',i.client_id,'product',i.product,'kodeProduk',i.kode_produk,'sampleCode',i.code,'pic',i.pic,'createdAt',i.created,'revision',i.rev,'mediaCount',(select count(*) from public.design_register_media f where f.product_id=i.id or f.intake_id=-i.id),'coverId',(select f.id from public.design_register_media f where f.product_id=i.id or f.intake_id=-i.id order by f.position limit 1)) order by i.created desc,i.id desc),'[]') from items i);
end $$;
revoke all on function public.design_promote(),public.design_check_media(text),public.design_media_chunk(uuid,int,text),public.design_register_create(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.design_media_chunk(uuid,int,text),public.design_register_create(uuid,text,text,jsonb) to authenticated;
notify pgrst,'reload schema';
-- Local only. Derive from persisted numeric AT history, never allocation state or notes.
DO $migration$
DECLARE
  body text := pg_get_functiondef('public.sampling_progress_write(jsonb,boolean)'::regprocedure);
  anchor constant text := $anchor$ SELECT * INTO req FROM public.sampling_requests WHERE id=rid FOR UPDATE;$anchor$;
  guard constant text := $guard$
 -- Exact historical receipt retries already returned above. No new waiver, even on drafts.
 IF p_input->'allowMissingEvidenceForTesting'='true'::jsonb THEN RAISE EXCEPTION 'INVALID_INPUT: testing waiver disabled' USING ERRCODE='22023'; END IF;
 IF p_submit AND EXISTS (
   SELECT FROM jsonb_array_elements(p_input->'mediaRefs') ref
   WHERE NOT EXISTS (
     SELECT FROM public.sampling_media_objects obj
     WHERE obj.path=ref->>'path' AND obj.request_id=rid AND obj.attempt_id=aid
       AND obj.content_type=ref->>'contentType' AND obj.size_bytes=(ref->>'sizeBytes')::bigint
       AND obj.verified_at IS NOT NULL AND nullif(btrim(obj.etag),'') IS NOT NULL
   )
 ) THEN RAISE EXCEPTION 'UNVERIFIED_MEDIA' USING ERRCODE='22023'; END IF;$guard$;
BEGIN
  IF current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '172.22.0.3'::inet THEN RAISE EXCEPTION 'LOCAL_ONLY'; END IF;
  LOCK TABLE public.sampling_attempts IN ACCESS EXCLUSIVE MODE;

  CREATE OR REPLACE FUNCTION public.sampling_previous_design_version(rid uuid, code text)
  RETURNS integer LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $lookup$
    SELECT coalesce((
      SELECT a.design_version FROM public.sampling_attempts a
      JOIN public.sampling_requests prior ON prior.id=a.request_id
      JOIN public.sampling_requests target ON target.id=rid AND target.client_id=prior.client_id
      WHERE a.design_version IS NOT NULL
        AND split_part(a.sample_code,'_AT-',1)=split_part(code,'_AT-',1)
        AND split_part(a.sample_code,'_AT-',2)::numeric < split_part(code,'_AT-',2)::numeric
      ORDER BY split_part(a.sample_code,'_AT-',2)::numeric DESC LIMIT 1
    ),1)
  $lookup$;
  CREATE OR REPLACE FUNCTION public.sampling_default_design_version()
  RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $trigger$
  BEGIN
    NEW.design_version:=public.sampling_previous_design_version(NEW.request_id,NEW.sample_code);
    RETURN NEW;
  END $trigger$;
  REVOKE ALL ON FUNCTION public.sampling_previous_design_version(uuid,text),
    public.sampling_default_design_version() FROM PUBLIC,anon,authenticated,service_role;
  CREATE OR REPLACE TRIGGER sampling_default_design_version BEFORE INSERT ON public.sampling_attempts
    FOR EACH ROW WHEN (NEW.design_version IS NULL) EXECUTE FUNCTION public.sampling_default_design_version();
  UPDATE public.sampling_attempts SET design_version=public.sampling_previous_design_version(request_id,sample_code)
    WHERE design_version IS NULL;

  -- Restored local tables have broad direct grants. Keep reads and definer RPCs, not forged
  -- verification stamps, progress/stage changes or fabricated idempotency receipts.
  REVOKE INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER ON public.sampling_attempts,public.sampling_requests,
    public.sampling_action_receipts,public.sampling_media_objects FROM PUBLIC,anon,authenticated;
  IF position(guard in body)=0 THEN
    IF cardinality(string_to_array(body,anchor))<>2 OR position('waiver:=waiver AND' in body)=0 THEN
      RAISE EXCEPTION 'Unexpected sampling_progress_write definition';
    END IF;
    EXECUTE replace(body,anchor,anchor||guard);
  END IF;
END $migration$;
-- Waiting: private proof and one transaction for details, draft and optional decision.
create table public.sampling_pattern_files (
 path text primary key, attempt_id uuid not null references public.sampling_attempts(id) on delete cascade,
 actor uuid not null references public.profiles(id), mime text not null, body bytea not null check(length(body) between 1 and 20971520),
 created_at timestamptz not null default now()
);
alter table public.sampling_pattern_files enable row level security;
revoke all on public.sampling_pattern_files from public,anon,authenticated;
create function public.sampling_pattern_upload(p_request uuid,p_attempt uuid,p_file uuid,p_mime text,p_count int) returns text language plpgsql security definer set search_path='' as $$
declare uid uuid:=public.sampling_require_role(true); key_path text:=p_request||'/'||p_attempt||'/pola/'||p_file; encoded text; n int; bytes bytea;
begin
 if p_mime is null or p_mime not in ('image/jpeg','image/png','image/webp') or p_count is null or p_count not between 1 and 59 then raise exception 'INVALID_FILE';end if;
 perform 1 from public.sampling_requests r join public.sampling_attempts a on a.id=r.active_attempt_id and a.request_id=r.id where r.id=p_request and a.id=p_attempt and r.stage='WAITING_CONFIRMATION' and a.stage=r.stage and a.decision is null for update of r;
 if not found then raise exception 'INVALID_STATE';end if;
 select count(*),string_agg(part,'' order by idx) into n,encoded from public.design_chunks where actor=uid and media_id=p_file and idx<p_count;
 if n<>p_count then raise exception 'INVALID_FILE';end if;
 perform public.register_check_file('data:'||p_mime||';base64,'||encoded,20971520,false);
 bytes:=decode(encoded,'base64');
 insert into public.sampling_pattern_files(path,attempt_id,actor,mime,body) values(key_path,p_attempt,uid,p_mime,bytes) on conflict do nothing;
 if not exists(select from public.sampling_pattern_files where path=key_path and actor=uid and mime=p_mime and body=bytes) then raise exception 'MEDIA_CONFLICT';end if;
 delete from public.design_chunks where actor=uid and media_id=p_file;
 return key_path;
end $$;
create function public.sampling_pattern_get(p_path text) returns text language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=public.sampling_require_role(false);
begin
 return (select 'data:'||f.mime||';base64,'||translate(encode(f.body,'base64'),E'\r\n','') from public.sampling_pattern_files f join public.sampling_attempts a on a.id=f.attempt_id where f.path=p_path and (f.actor=uid or a.proof_pola=f.path));
end $$;
create function public.sampling_waiting_bundle(p_input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=public.sampling_require_role(true); rid uuid; aid uuid; k uuid; rec public.sampling_action_receipts; req public.sampling_requests; a public.sampling_attempts; common jsonb; result jsonb; proof text; ver int;
begin
 perform public.sampling_check_keys(p_input,array['requestId','attemptId','actionKey','expectedRevision','proofPola','polaMaster','draft','verdict']);
 if octet_length(p_input::text)>262144 then raise exception 'INVALID_INPUT';end if;
 rid:=public.sampling_uuid(p_input->'requestId');aid:=public.sampling_uuid(p_input->'attemptId');k:=public.sampling_uuid(p_input->'actionKey');
 perform pg_advisory_xact_lock(hashtextextended(uid::text||k::text,0));
 if exists(select from public.sampling_deletion_receipts where actor_id=uid and action_key=k) then raise exception 'ACTION_KEY_REUSED';end if;
 select * into rec from public.sampling_action_receipts where actor_id=uid and action_key=k;
 if found then
  if rec.result->>'deleted'='true' then raise exception 'SAMPLE_DELETED';end if;
  if rec.action_type<>'waiting-bundle' or rec.input<>p_input then raise exception 'ACTION_KEY_REUSED';end if;
  return rec.result;
 end if;
 select * into req from public.sampling_requests where id=rid for update;
 if not found or req.active_attempt_id is distinct from aid or req.stage<>'WAITING_CONFIRMATION' then raise exception 'INVALID_STATE';end if;
 if req.revision is distinct from public.sampling_int(p_input->'expectedRevision') then raise exception 'STALE_REVISION';end if;
 select * into strict a from public.sampling_attempts where id=aid and request_id=rid and decision is null and stage='WAITING_CONFIRMATION';
 proof:=p_input->>'proofPola';
 if proof is not null and proof is distinct from a.proof_pola and not exists(select from public.sampling_pattern_files where attempt_id=aid and path=proof and actor=uid) then raise exception 'UNVERIFIED_MEDIA';end if;
 common:=jsonb_build_object('requestId',rid,'attemptId',aid);
 ver:=req.revision;
 perform public.sampling_waiting_details_save(common||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',ver,'proofPola',p_input->'proofPola','polaMaster',p_input->'polaMaster'));
 ver:=ver+1;
 if p_input->'draft'<>'null'::jsonb then
  perform public.sampling_check_keys(p_input->'draft',array['materialSource','lines','expectedBomRevision']);
  perform public.sampling_save_bom_draft(common||(p_input->'draft')||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',ver));
  ver:=ver+1;
 end if;
 if p_input->'verdict'<>'null'::jsonb then
  perform public.sampling_check_keys(p_input->'verdict',array['decision','audit']);
  perform public.sampling_record_decision(common||(p_input->'verdict')||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',ver));
  ver:=ver+1;
 end if;
 result:=jsonb_build_object('actionKey',k,'requestId',rid,'appliedRevision',ver,'request',public.sampling_project(rid));
 insert into public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) values(uid,k,'waiting-bundle',p_input,rid,result);
 return result;
end $$;
revoke all on function public.sampling_pattern_upload(uuid,uuid,uuid,text,int), public.sampling_pattern_get(text), public.sampling_waiting_bundle(jsonb) from public,anon,authenticated;
grant execute on function public.sampling_pattern_upload(uuid,uuid,uuid,text,int), public.sampling_pattern_get(text), public.sampling_waiting_bundle(jsonb) to authenticated;
notify pgrst,'reload schema';
CREATE OR REPLACE FUNCTION public.design_media_chunk(p_id uuid, p_index integer, p_content text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor_id uuid:=public.master_product_require_role(true);
BEGIN
  perform public.dashboard_access_require('master-product',true);
 if coalesce(octet_length(p_content),0) not between 1 and 480000 then raise exception 'INVALID_FILE';end if;
 if p_index=0 then delete from public.design_chunks where created_at<now()-interval '1 day';end if;
 insert into public.design_chunks(actor,media_id,idx,part) values(actor_id,p_id,p_index,p_content) on conflict(actor,media_id,idx) do update set part=excluded.part,created_at=now();return true;
end $function$
;
CREATE OR REPLACE FUNCTION public.design_media_content(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  perform public.dashboard_access_require('master-product',false);
 perform public.master_product_require_role(false);
 return (select content from public.design_register_media where id=p_id);
end $function$
;
CREATE OR REPLACE FUNCTION public.design_media_list(p_product_id integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  perform public.dashboard_access_require('master-product',false);
 perform public.master_product_require_role(false);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'drawing',drawing) order by position),'[]') from public.design_register_media where product_id=p_product_id or intake_id=-p_product_id);
end $function$
;
CREATE OR REPLACE FUNCTION public.design_register_create(p_request_id uuid, p_product text, p_code text, p_media jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor_id uuid:=public.master_product_require_role(true); c text:=upper(trim(p_code)); k text:=public.sampling_product_key(p_product); s text; pn int; cid bigint; draft int; entry public.design_intake; by_name public.sampling_product_numbers; canonical text;
BEGIN
  perform public.dashboard_access_require('master-product',true);
 if coalesce(length(k),0) not between 1 and 180 or length(p_product)>180 or p_request_id is null then raise exception 'INVALID_INPUT';end if;
 if c is null or c !~ '^(AD|SMPL)_[A-Z0-9]+-(0[1-9]|[1-9][0-9]{0,6})$' then raise exception 'INVALID_CODE';end if;
 s:=split_part(split_part(c,'_',2),'-',1);pn:=split_part(c,'-',2)::int;
 canonical:='SMPL_'||s||'-'||case when pn<10 then '0'||pn else pn::text end;
 select id into cid from public.register_client where upper(trim(kode_client)) ~ ('^([A-Z0-9]+-)?'||s||'$') for share;
 if cid is null then raise exception 'UNKNOWN_BRAND';end if;
 insert into public.sampling_client_numbers(client_id,suffix,last_product) values(cid,s,0) on conflict(client_id) do nothing;
 perform 1 from public.sampling_client_numbers where client_id=cid and suffix=s for update;
 if not found then raise exception 'UNKNOWN_BRAND';end if;
 select * into entry from public.design_intake where request_id=p_request_id;
 if found then
  if entry.actor=actor_id and entry.sample_code=c and entry.product=trim(p_product) then return coalesce(entry.master_id,-entry.id);end if;
  raise exception 'DUPLICATE_DESIGN';
 end if;
 select * into by_name from public.sampling_product_numbers where client_id=cid and product_key=k;
 if by_name.product_number is distinct from pn and by_name.product_key is not null then raise exception 'DUPLICATE_DESIGN';end if;
 if exists(select from public.master_products m join public.sampling_attempts a on a.id=m.sampling_attempt_id where m.client_id=cid and (split_part(a.sample_code,'_AT-',1)=canonical or public.sampling_product_key(m.product)=k)) then raise exception 'DUPLICATE_DESIGN';end if;
 if by_name.product_key is null then
  insert into public.sampling_product_numbers(client_id,product_key,product_number,last_attempt) values(cid,k,pn,0);
  update public.sampling_client_numbers set last_product=greatest(last_product,pn) where client_id=cid;
 end if;
 insert into public.design_intake(request_id,actor,client_id,product,sample_code,canonical_code) values(p_request_id,actor_id,cid,trim(p_product),c,canonical) returning id into draft;
 perform public.design_register_save(-draft,0,null,p_media);
 return -draft;
exception when unique_violation then raise exception 'DUPLICATE_DESIGN';end $function$
;
CREATE OR REPLACE FUNCTION public.design_register_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  perform public.dashboard_access_require('master-product',false);
 perform public.master_product_require_role(false);
 return (with items as (
 select m.id,m.brand,m.client_id,m.product,m.kode_produk,coalesce(d.sample_code,split_part(a.sample_code,'_AT-',1)) code,
 case when m.design_revision=0 then coalesce(m.pic,r.request_details->>'picClient') else m.pic end pic,
 coalesce(d.created_at,r.created_at) created,m.design_revision rev
 from public.master_products m join public.sampling_attempts a on a.id=m.sampling_attempt_id join public.sampling_requests r on r.id=a.request_id left join public.design_intake d on d.master_id=m.id where a.decision->>'value'='APPROVED'
 union all select -d.id,c.nama_client,d.client_id,d.product,null,d.sample_code,d.pic,d.created_at,d.revision from public.design_intake d join public.register_client c on c.id=d.client_id where d.master_id is null)
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'brand',i.brand,'clientId',i.client_id,'product',i.product,'kodeProduk',i.kode_produk,'sampleCode',i.code,'pic',i.pic,'createdAt',i.created,'revision',i.rev,'mediaCount',(select count(*) from public.design_register_media f where f.product_id=i.id or f.intake_id=-i.id),'coverId',(select f.id from public.design_register_media f where f.product_id=i.id or f.intake_id=-i.id order by f.position limit 1)) order by i.created desc,i.id desc),'[]') from items i);
end $function$
;
CREATE OR REPLACE FUNCTION public.design_register_save(p_product_id integer, p_revision integer, p_pic text, p_media jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor_id uuid:=public.master_product_require_role(true); rev int; item jsonb; k uuid; ids uuid[]:='{}'; url text; cnt int; n int; main int; draft int;
BEGIN
  perform public.dashboard_access_require('master-product',true);
 if p_product_id<0 then
  select revision,id into rev,draft from public.design_intake where id=-p_product_id and master_id is null for update;
 else
  select mp.design_revision,mp.id into rev,main from public.master_products mp join public.sampling_attempts a on mp.sampling_attempt_id=a.id where mp.id=p_product_id and a.decision->>'value'='APPROVED' for update of mp;
 end if;
 if rev is null or rev is distinct from p_revision then raise exception 'STALE_REVISION';end if;
 if jsonb_typeof(p_media) is distinct from 'array' or jsonb_array_length(p_media)>8 or length(p_pic)>160 then raise exception 'INVALID_INPUT'; end if;
 for item in select value from jsonb_array_elements(p_media) loop
  k:=(item->>'id')::uuid;
  if k is null or k=any(ids) or coalesce(length(trim(item->>'name')),0) not between 1 and 255 or octet_length((item->'drawing')::text)>512000 then raise exception 'INVALID_INPUT'; end if;
  ids:=array_append(ids,k);url:=item->>'dataUrl';cnt:=(item->>'chunkCount')::int;
  if cnt is not null then
    if cnt not between 1 and 64 or url is not null then raise exception 'INVALID_FILE';end if;
    select count(*),string_agg(part,'' order by idx) into n,url from public.design_chunks where actor=actor_id and media_id=k and idx<cnt;
    if n<>cnt then raise exception 'INVALID_FILE';end if;
    delete from public.design_chunks where actor=actor_id and media_id=k;
  end if;
  if url is not null then
    perform public.design_check_media(url);
    insert into public.design_register_media(id,product_id,intake_id,position,name,drawing,content,updated_by) values(k,main,draft,cardinality(ids),item->>'name',item->'drawing',url,actor_id);
  else
    update public.design_register_media set name=item->>'name',position=cardinality(ids),drawing=item->'drawing',updated_by=actor_id,updated_at=now() where id=k and (product_id=main or intake_id=draft);
    if not found then raise exception 'INVALID_MEDIA'; end if;
  end if;
 end loop;
 delete from public.design_register_media where (product_id=main or intake_id=draft) and not(id=any(ids));
 if main is not null then update public.master_products set pic=nullif(trim(p_pic),''),design_revision=design_revision+1 where id=main;
 else update public.design_intake set pic=nullif(trim(p_pic),''),revision=revision+1 where id=draft;end if;
 return true;
end $function$
;
CREATE OR REPLACE FUNCTION public.sampling_pattern_get(p_path text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=public.sampling_require_role(false);
BEGIN
  perform public.dashboard_access_require('sampling',false);
 return (select 'data:'||f.mime||';base64,'||translate(encode(f.body,'base64'),E'\r\n','') from public.sampling_pattern_files f join public.sampling_attempts a on a.id=f.attempt_id where f.path=p_path and (f.actor=uid or a.proof_pola=f.path));
end $function$
;
CREATE OR REPLACE FUNCTION public.sampling_pattern_upload(p_request uuid, p_attempt uuid, p_file uuid, p_mime text, p_count integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=public.sampling_require_role(true); key_path text:=p_request||'/'||p_attempt||'/pola/'||p_file; encoded text; n int; bytes bytea;
begin
  perform public.dashboard_access_require('sampling','t');
 if p_mime is null or p_mime not in ('image/jpeg','image/png','image/webp') or p_count is null or p_count not between 1 and 59 then raise exception 'INVALID_FILE';end if;
 perform 1 from public.sampling_requests r join public.sampling_attempts a on a.id=r.active_attempt_id and a.request_id=r.id where r.id=p_request and a.id=p_attempt and r.stage='WAITING_CONFIRMATION' and a.stage=r.stage and a.decision is null for update of r;
 if not found then raise exception 'INVALID_STATE';end if;
 select count(*),string_agg(part,'' order by idx) into n,encoded from public.design_chunks where actor=uid and media_id=p_file and idx<p_count;
 if n<>p_count then raise exception 'INVALID_FILE';end if;
 perform public.register_check_file('data:'||p_mime||';base64,'||encoded,20971520,false);
 bytes:=decode(encoded,'base64');
 insert into public.sampling_pattern_files(path,attempt_id,actor,mime,body) values(key_path,p_attempt,uid,p_mime,bytes) on conflict do nothing;
 if not exists(select from public.sampling_pattern_files where path=key_path and actor=uid and mime=p_mime and body=bytes) then raise exception 'MEDIA_CONFLICT';end if;
 delete from public.design_chunks where actor=uid and media_id=p_file;
 return key_path;
end $function$
;
CREATE OR REPLACE FUNCTION public.sampling_waiting_bundle(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=public.sampling_require_role(true); rid uuid; aid uuid; k uuid; rec public.sampling_action_receipts; req public.sampling_requests; a public.sampling_attempts; common jsonb; result jsonb; proof text; ver int;
begin
  perform public.dashboard_access_require('sampling','t');
 perform public.sampling_check_keys(p_input,array['requestId','attemptId','actionKey','expectedRevision','proofPola','polaMaster','draft','verdict']);
 if octet_length(p_input::text)>262144 then raise exception 'INVALID_INPUT';end if;
 rid:=public.sampling_uuid(p_input->'requestId');aid:=public.sampling_uuid(p_input->'attemptId');k:=public.sampling_uuid(p_input->'actionKey');
 perform pg_advisory_xact_lock(hashtextextended(uid::text||k::text,0));
 if exists(select from public.sampling_deletion_receipts where actor_id=uid and action_key=k) then raise exception 'ACTION_KEY_REUSED';end if;
 select * into rec from public.sampling_action_receipts where actor_id=uid and action_key=k;
 if found then
  if rec.result->>'deleted'='true' then raise exception 'SAMPLE_DELETED';end if;
  if rec.action_type<>'waiting-bundle' or rec.input<>p_input then raise exception 'ACTION_KEY_REUSED';end if;
  return rec.result;
 end if;
 select * into req from public.sampling_requests where id=rid for update;
 if not found or req.active_attempt_id is distinct from aid or req.stage<>'WAITING_CONFIRMATION' then raise exception 'INVALID_STATE';end if;
 if req.revision is distinct from public.sampling_int(p_input->'expectedRevision') then raise exception 'STALE_REVISION';end if;
 select * into strict a from public.sampling_attempts where id=aid and request_id=rid and decision is null and stage='WAITING_CONFIRMATION';
 proof:=p_input->>'proofPola';
 if proof is not null and proof is distinct from a.proof_pola and not exists(select from public.sampling_pattern_files where attempt_id=aid and path=proof and actor=uid) then raise exception 'UNVERIFIED_MEDIA';end if;
 common:=jsonb_build_object('requestId',rid,'attemptId',aid);
 ver:=req.revision;
 perform public.sampling_waiting_details_save(common||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',ver,'proofPola',p_input->'proofPola','polaMaster',p_input->'polaMaster'));
 ver:=ver+1;
 if p_input->'draft'<>'null'::jsonb then
  perform public.sampling_check_keys(p_input->'draft',array['materialSource','lines','expectedBomRevision']);
  perform public.sampling_save_bom_draft(common||(p_input->'draft')||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',ver));
  ver:=ver+1;
 end if;
 if p_input->'verdict'<>'null'::jsonb then
  perform public.sampling_check_keys(p_input->'verdict',array['decision','audit']);
  perform public.sampling_record_decision(common||(p_input->'verdict')||jsonb_build_object('actionKey',gen_random_uuid(),'expectedRevision',ver));
  ver:=ver+1;
 end if;
 result:=jsonb_build_object('actionKey',k,'requestId',rid,'appliedRevision',ver,'request',public.sampling_project(rid));
 insert into public.sampling_action_receipts(actor_id,action_key,action_type,input,request_id,result) values(uid,k,'waiting-bundle',p_input,rid,result);
 return result;
end $function$
;DECLARE u uuid; cid text; response jsonb; pid integer; k uuid:=gen_random_uuid(); img text:='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='; BEGIN SELECT id INTO STRICT u FROM public.profiles WHERE role='owner' LIMIT 1; PERFORM set_config('request.jwt.claim.sub',u::text,true); PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true); SELECT id::text INTO STRICT cid FROM public.register_client WHERE kode_client='01-LVU'; SET LOCAL ROLE authenticated;
PERFORM public.design_media_chunk(k,0,img);
 pid:=public.design_register_create(gen_random_uuid(),'QA Rehearsal','SMPL_LVU-01',jsonb_build_array(jsonb_build_object('id',k,'name','sample.png','chunkCount',1,'drawing','[]'::jsonb)));
 IF pid>=0 OR public.design_media_content(k) IS DISTINCT FROM img THEN RAISE EXCEPTION 'media readback'; END IF;
 PERFORM public.design_register_save(pid,1,'QA',jsonb_build_array(jsonb_build_object('id',k,'name','sample.png','drawing','[]'::jsonb)));
 IF NOT (public.design_register_list() @> jsonb_build_array(jsonb_build_object('id',pid,'revision',2,'pic','QA','mediaCount',1))) THEN RAISE EXCEPTION 'design readback'; END IF;
 response:=public.sampling_create_request(jsonb_build_object('actionKey',gen_random_uuid(),'clientId',cid,'product','QA Rehearsal'));
 IF response->>'requestId' IS NULL THEN RAISE EXCEPTION 'missing request'; END IF;
 RESET ROLE;
 IF NOT EXISTS (SELECT FROM public.sampling_requests WHERE id=(response->>'requestId')::uuid AND sample_code='SMPL_LVU-01_AT-1') THEN RAISE EXCEPTION 'code mismatch'; END IF;
 END;

 RAISE EXCEPTION 'ROLLBACK_TEST_OK'; END $rollout$;
