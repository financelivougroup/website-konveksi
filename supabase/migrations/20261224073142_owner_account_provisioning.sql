-- Keep the existing Leader role ID and initialize it once from Supervisor.
DO $leader$
DECLARE l public.dashboard_access_roles; i uuid; emp integer;
BEGIN
 PERFORM pg_advisory_xact_lock(612190001);
 SELECT * INTO STRICT l FROM public.dashboard_access_roles WHERE builtin AND NOT system_role AND name='Leader' FOR UPDATE;
 IF l.base='staff' THEN
   IF EXISTS (SELECT FROM public.dashboard_access_members WHERE role_id=l.id) OR l.rules <> '{}'::jsonb THEN RAISE EXCEPTION 'Leader already configured'; END IF;
   UPDATE public.dashboard_access_roles SET base='supervisor',rules=(SELECT rules FROM public.dashboard_access_roles WHERE base='supervisor' AND system_role),revision=revision+1,updated_at=now() WHERE id=l.id;
 ELSIF l.base<>'supervisor' THEN RAISE EXCEPTION 'Unexpected Leader base'; END IF;
 SELECT id INTO i FROM public.profiles WHERE username='iman' AND role='supervisor' FOR UPDATE;
 IF i IS NOT NULL THEN
   SELECT id INTO STRICT emp FROM public.register_penjahit WHERE lower(btrim(pic_penjahit))='iman' AND lower(posisi)='leader';
   UPDATE public.profiles SET orang_id=emp WHERE id=i AND orang_id IS DISTINCT FROM emp;
   IF EXISTS(SELECT FROM public.dashboard_access_members WHERE user_id=i AND role_id<>l.id) THEN RAISE EXCEPTION 'Unexpected existing membership'; END IF;
   INSERT INTO public.dashboard_access_members(user_id,role_id,base) VALUES(i,l.id,'supervisor') ON CONFLICT(user_id) DO NOTHING;
 END IF;
END $leader$;
-- Only the trusted Auth admin API may supply raw_app_meta_data. Never read user metadata for permissions.
CREATE OR REPLACE FUNCTION public.provision_dashboard_account() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE a jsonb:=NEW.raw_app_meta_data->'dashboard_provision'; u text:=a->>'username'; n text:=btrim(a->>'displayName'); b text:=a->>'role'; owner_id uuid:=(a->>'actor')::uuid;
BEGIN
 IF a IS NULL THEN RETURN NEW; END IF;
 IF NOT EXISTS (SELECT FROM public.profiles WHERE id=owner_id AND role='owner' FOR SHARE) OR u IS NULL OR u !~ '^[a-z][a-z0-9_]{2,39}$' OR NEW.email IS DISTINCT FROM (u||'@konveksi.local') OR n IS NULL OR length(n) NOT BETWEEN 1 AND 80 OR b IS NULL OR b NOT IN ('staff','inventory','finance','supervisor','leader') THEN RAISE EXCEPTION 'INVALID_ACCOUNT'; END IF;
 PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
 INSERT INTO public.profiles(id,username,display_name,role) VALUES(NEW.id,u,n,CASE WHEN b='leader' THEN 'supervisor' ELSE b END);
 IF b='leader' THEN
  INSERT INTO public.dashboard_access_members(user_id,role_id,base) SELECT NEW.id,id,base FROM public.dashboard_access_roles WHERE builtin AND NOT system_role AND name='Leader' AND base='supervisor';
  IF NOT FOUND THEN RAISE EXCEPTION 'MISSING_LEADER'; END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.provision_dashboard_account() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE TRIGGER provision_dashboard_account AFTER INSERT ON auth.users FOR EACH ROW WHEN (NEW.raw_app_meta_data ? 'dashboard_provision') EXECUTE FUNCTION public.provision_dashboard_account();
