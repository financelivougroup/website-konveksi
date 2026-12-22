-- Apply atomically. No changes to global role, salary or profile assignments.
DO $migration$
DECLARE def text;
BEGIN
-- Old profiles.orang_id values refer to an earlier import. Pin only uniquely
-- corroborated pairs; never rebind on login or via a mutable display name.
CREATE TABLE IF NOT EXISTS public.target_staff_links (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 staff_id integer NOT NULL UNIQUE REFERENCES public.register_penjahit(id) ON DELETE CASCADE,
 registered_name text NOT NULL
);
ALTER TABLE public.target_staff_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.target_staff_links FROM public,anon,authenticated;
INSERT INTO public.target_staff_links(user_id,staff_id,registered_name)
 SELECT p.id,min(r.id),min(r.pic_penjahit) FROM public.profiles p JOIN public.register_penjahit r
 ON lower(trim(r.pic_penjahit))=lower(trim(p.display_name))
 WHERE p.role='staff' AND lower(replace(p.username,'_',' '))=lower(trim(p.display_name))
 AND NOT EXISTS (SELECT FROM public.profiles x WHERE x.id<>p.id AND lower(trim(x.display_name))=lower(trim(p.display_name)))
 GROUP BY p.id HAVING count(*)=1 ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION public.target_self_id() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
  SELECT l.staff_id FROM public.target_staff_links l JOIN public.register_penjahit r ON r.id=l.staff_id
  WHERE l.user_id=auth.uid() AND r.pic_penjahit=l.registered_name
  AND NOT EXISTS(SELECT FROM public.register_penjahit x WHERE x.id<>r.id AND lower(trim(x.pic_penjahit))=lower(trim(r.pic_penjahit)))
$fn$;
REVOKE ALL ON FUNCTION public.target_self_id() FROM public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.target_identity() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
 SELECT jsonb_build_object('team',p.role IN ('owner','finance','supervisor','leader') OR
   (p.role='staff' AND EXISTS (SELECT FROM public.dashboard_access_members m JOIN public.dashboard_access_roles a ON a.id=m.role_id AND a.base=m.base
     WHERE m.user_id=p.id AND m.base='staff' AND a.builtin AND NOT a.system_role AND lower(a.name)='leader')),
   'name',r.pic_penjahit)
 FROM public.profiles p LEFT JOIN public.register_penjahit r ON r.id=public.target_self_id()
 WHERE p.id=auth.uid() AND p.role IN ('owner','finance','supervisor','leader','staff')
 AND coalesce(public.dashboard_access_me()->'rules'->>'target-jahit','full') in ('view','edit','full')
$fn$;
REVOKE ALL ON FUNCTION public.target_identity() FROM public,anon;
GRANT EXECUTE ON FUNCTION public.target_identity() TO authenticated;
ALTER TABLE public.target_jahit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.target_jahit_detail ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS target_scope ON public.target_jahit;
CREATE POLICY target_scope ON public.target_jahit AS RESTRICTIVE FOR ALL TO authenticated
 USING ((SELECT (public.target_identity()->>'team')::boolean) OR nama=(SELECT public.target_identity()->>'name'));
DROP POLICY IF EXISTS target_detail_scope ON public.target_jahit_detail;
CREATE POLICY target_detail_scope ON public.target_jahit_detail AS RESTRICTIVE FOR ALL TO authenticated
 USING (EXISTS(SELECT FROM public.target_jahit t WHERE t.id=target_jahit_detail.target_jahit_id));
REVOKE ALL ON public.target_jahit,public.target_jahit_detail,public.staff_benefit_payments FROM public,anon;
REVOKE ALL ON public.staff_benefit_payments FROM authenticated;
REVOKE ALL ON FUNCTION public.staff_settlement_months(integer,date),public.staff_settlement_person(integer,date) FROM public,anon,authenticated;
-- Keep owner/finance settlement authority intact. Do not let old links reveal another employee.
SELECT pg_get_functiondef('public.staff_settlement_read(integer)'::regprocedure) INTO def;
IF position('public.target_self_id()' in def)=0 THEN
 IF position('SELECT p.orang_id INTO v_scope' in def)=0 THEN RAISE EXCEPTION 'Unexpected settlement reader'; END IF;
 EXECUTE replace(def,'SELECT p.orang_id INTO v_scope','SELECT public.target_self_id() INTO v_scope');
END IF;
CREATE OR REPLACE FUNCTION public.target_bonus_scope() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE identity_scope jsonb:=public.target_identity(); result jsonb;
BEGIN
 IF identity_scope IS NULL THEN RAISE EXCEPTION 'TARGET_DENIED' USING ERRCODE='42501'; END IF;
 WITH people AS MATERIALIZED (
   SELECT r.id,r.pic_penjahit FROM public.register_penjahit r
   WHERE ((identity_scope->>'team')::boolean OR r.id=public.target_self_id())
   AND lower(trim(r.posisi))='penjahit' AND trim(r.pic_penjahit)<>''
   AND NOT EXISTS (SELECT FROM public.register_penjahit x WHERE x.id<>r.id AND lower(trim(x.pic_penjahit))=lower(trim(r.pic_penjahit)))
 ), paid AS (
   SELECT p.id staff,e.id,coalesce(a.request_no,'EXP-'||e.id::text) ref,e.total_payment amount,
   coalesce((SELECT max((h->>'at')::timestamptz AT TIME ZONE 'Asia/Jakarta')::date FROM jsonb_array_elements(a.history) h WHERE h->>'from'='PAYMENT' AND h->>'to'='RECEIVE'),e.entry_date) paid_on
   FROM public.expense_entries e JOIN people p ON (p.id=e.staff_id OR (e.staff_id IS NULL AND lower(trim(e.vendor_name))=lower(trim(p.pic_penjahit))))
   LEFT JOIN public.expense_approvals a ON a.id=e.approval_id AND a.expense_id=e.id
   WHERE upper(trim(e.main_category_name))='MANPOWER' AND upper(trim(e.sub_category_name))='BONUS'
   AND e.total_payment>0 AND (e.approval_id IS NULL OR a.stage='POSTED')
 )
 SELECT identity_scope||jsonb_build_object('entries',coalesce((SELECT jsonb_agg(jsonb_build_object('staffId',id,'name',pic_penjahit) ORDER BY pic_penjahit) FROM people),'[]'),
 'payments',coalesce((SELECT jsonb_agg(jsonb_build_object('staffId',staff,'date',paid_on,'ref',ref,'amount',amount) ORDER BY paid_on DESC,id DESC) FROM paid WHERE paid_on IS NOT NULL),'[]')) INTO result;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.target_bonus_scope() FROM public,anon;
GRANT EXECUTE ON FUNCTION public.target_bonus_scope() TO authenticated;
NOTIFY pgrst,'reload schema';
END $migration$;
