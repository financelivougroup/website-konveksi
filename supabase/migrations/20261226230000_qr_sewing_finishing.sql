-- Alternative to 20261223024256 on installations WITH historical evidence.
-- Requires 20261226163000_qr_batch_approval_required. Run once as an authorized
-- migration owner of all affected objects, including the projection writer.
-- Do not change owners, grant membership, or replay the destructive retirement.
-- Reuse its two predecessor edits and capacity logic, retaining the historical
-- non-QR contamination checks, immutable events, grants, logs and enrollment flags.
do $transition$
declare
  item record;
  f oid;
  d text;
  src text;
  archived boolean := to_regclass('public.kancing_records') is not null;
  finishing_stage text;
begin
  set local lock_timeout = '5s';
  if not exists (select from pg_proc where oid='public.qr_operator_target(uuid,text,uuid,uuid,integer)'::regprocedure
     and strpos(prosrc,'QR_BATCH_APPROVAL_REQUIRED') > 0 and strpos(prosrc,'tailor_design_permitted') > 0) then
    raise exception 'Require QR batch approval and Sewing eligibility migrations first';
  end if;
  if not archived then
    if exists (select from pg_proc where pronamespace='public'::regnamespace
       and (proname like 'qr_operator_%' or proname='production_quantity_guard') and prosrc ilike '%kancing%') then
      raise exception 'Partial QR retirement';
    end if;
    return; -- already retired, e.g. DEV
  end if;
  lock table public.kancing_records, public.finishing_records, public.qr_operator_station_grants,
    public.qr_operator_enrolled_orders, public.qr_operator_video_reservations, public.qr_piece_stage_events
    in access exclusive mode;
  -- Body fingerprints detect drift before and after the edits; CREATE OR REPLACE
  -- retains ACLs, SECURITY DEFINER, owner, search_path and argument types.
  for item in select * from (values
    ('production_quantity_guard', 'cacc2f0510ed77502d7a20929b8824b2', '126b69d07d07aa2c8948d910c6fb4afe'),
    ('qr_operator_enroll_batch', '683a62afe85ce84a155db9616031041b', '3b46b1e96dd07487cedd9666c08bc37a'),
    ('qr_operator_finalize', 'd61fbeaa48d21d3cdb1bb98e80d0a0f1', 'e11621801d3ceecc67b5f2ab1fb350ff'),
    ('qr_operator_guard_legacy', '04540c18674e2c3e011c59b79e43679a', '326dd205df1cb110d18b8be5e64a1beb'),
    ('qr_operator_target', '2132c1c6a576b66ee8247ce6f74f5626', 'd34cfe0a0b93064f6e319dcda8ce6017'),
    ('qr_operator_write_projection', '752167ef34edd2373a4e28c739a9039b', 'e5bf89b3a1eaa0d4077574b0f483e1af'),
    ('qr_operator_grant_profile_stations', '22525975e8f310c74d2348002c0d55ea', '07426ecbbe198a9b45703a7adc6e0c08')
  ) reviewed(fn,prior,expected) loop
    select oid,prosrc into strict f,src from pg_proc where pronamespace='public'::regnamespace and proname=item.fn;
    if md5(src)=item.expected then continue; end if;
    if md5(src)<>item.prior then raise exception 'Review drift: %',item.fn; end if;
    d := pg_get_functiondef(f);
    case item.fn
    when 'production_quantity_guard' then
      d := replace(d, $old$  parent_order text; no_button boolean;
$old$, $new$  parent_order text;
$new$);
      d := replace(d, $old$  SELECT EXISTS(SELECT FROM public.qr_operator_enrolled_orders WHERE order_id=parent_order AND requires_kancing IS FALSE) INTO no_button;
$old$, $new$$new$);
      d := replace(d, $old$    (SELECT coalesce(sum(qty_kancing),0) FROM public.kancing_records WHERE work_order_id=w),
$old$, $new$$new$);
      d := replace(d, $old$    IF qty[stage]+delta>qty[CASE WHEN stage=4 AND no_button THEN 2 ELSE stage-1 END] THEN
$old$, $new$    IF qty[stage]+delta>qty[stage-1] THEN
$new$);
      d := replace(d, $old$  IF (stage<4 AND qty[stage]<qty[stage+1] AND NOT(stage=3 AND no_button))
     OR (stage=2 AND no_button AND qty[4]>qty[2]) THEN
$old$, $new$  IF stage<3 AND qty[stage]<qty[stage+1] THEN
$new$);
    when 'qr_operator_enroll_batch' then
      d := replace(d, $old$                  OR (coalesce((SELECT q.requires_kancing FROM public.qr_operator_enrolled_orders q WHERE q.order_id = p.order_id),true)
                      AND EXISTS (SELECT FROM public.kancing_records k WHERE k.work_order_id = p.work_order_id AND left(k.id,3) <> 'QR-'))))
$old$, $new$                  OR EXISTS (SELECT FROM public.kancing_records k WHERE k.work_order_id = p.work_order_id AND left(k.id,3) <> 'QR-')))
$new$);
      d := replace(d, $old$VALUES (NEW.order_id,true)$old$, $new$VALUES (NEW.order_id,false)$new$);
    when 'qr_operator_finalize' then
      d := replace(d, $old$      WHEN 'kancing' THEN lower(btrim(worker.posisi)) IN ('penjahit','finishing')
$old$, $new$$new$);
      d := replace(d, $old$BEGIN
  IF actor IS NULL THEN$old$, $new$BEGIN
  perform public.dashboard_access_require('qr-operator','t');
  IF actor IS NULL THEN$new$);
    when 'qr_operator_guard_legacy' then
      d := replace(d, $old$                 AND (TG_TABLE_NAME <> 'kancing_records' OR q.requires_kancing))
$old$, $new$    )
$new$);
    when 'qr_operator_target' then
      d := replace(d, $old$  v_requires_kancing boolean := false;
$old$, $new$$new$);
      d := replace(d, $old$  IF p_actor_id IS NULL OR p_station IS NULL OR p_station NOT IN ('sewing','kancing','finishing')
$old$, $new$  IF p_actor_id IS NULL OR p_station IS NULL OR p_station NOT IN ('sewing','finishing')
$new$);
      d := replace(d, $old$     OR (p_station IN ('kancing','finishing') AND (p_finishing_pic_id IS NULL OR p_finishing_pic_id <= 0))
$old$, $new$     OR (p_station IN ('finishing') AND (p_finishing_pic_id IS NULL OR p_finishing_pic_id <= 0))
$new$);
      d := replace(d, $old$  SELECT coalesce(q.requires_kancing,false) INTO v_requires_kancing
    FROM public.qr_operator_enrolled_orders q WHERE q.order_id = piece.order_id;
  v_requires_kancing := coalesce(v_requires_kancing,false);
$old$, $new$$new$);
      d := replace(d, $old$    -- Existing labels always follow Sewing -> Kancing -> Finishing: an
    -- enrolled_orders flag does not exist for these orders, and inventing
    -- one is out of scope. Finishing therefore requires the finalized
    -- kancing predecessor for this piece (checked below), never sewing alone.
    v_requires_kancing := true;
$old$, $new$$new$);
      d := replace(d, $old$          AND (lower(btrim(f.posisi)) = 'finishing' OR (p_station = 'kancing' AND lower(btrim(f.posisi)) = 'penjahit'))
          AND (p_station <> 'kancing' OR nullif(btrim(f.pic_penjahit),'') IS NOT NULL))))
$old$, $new$      AND lower(btrim(f.posisi)) = 'finishing')))
$new$);
      d := replace(d, $old$      AND (p_station <> 'kancing' OR v_requires_kancing)
      -- Exact finalized predecessor for this piece and scanned tailor, same
      -- reservation join as the live guard. For finishing on existing orders
      -- this resolves to the kancing event because v_requires_kancing is true.
$old$, $new$    -- Require finalized sewing for this piece and tailor.
$new$);
      d := replace(d, $old$          AND e.stage = CASE WHEN p_station = 'finishing' AND v_requires_kancing THEN 'kancing' ELSE 'sewing' END
$old$, $new$        AND e.stage = 'sewing'
$new$);
      d := replace(d, $old$      -- lifecycle, WO status/invoice, legacy sewing/finishing/kancing records
$old$, $new$      -- lifecycle, WO status/invoice, legacy sewing/finishing records
$new$);
      d := replace(d, $old$      AND (p_station <> 'kancing' OR v_requires_kancing)
$old$, $new$$new$);
      d := replace(d, $old$      AND (NOT v_requires_kancing OR NOT EXISTS (
        SELECT FROM public.kancing_records k WHERE k.work_order_id = w.id AND left(k.id,3) <> 'QR-'))
$old$, $new$      AND NOT EXISTS (SELECT FROM public.kancing_records k WHERE k.work_order_id = w.id AND left(k.id,3) <> 'QR-')
$new$);
    when 'qr_operator_write_projection' then
      d := replace(d, $old$  ELSIF r.station = 'kancing' THEN
    INSERT INTO public.kancing_records (id,work_order_id,work_code,pic_kancing,qty_kancing,tgl_laporan,input_by,input_at)
    VALUES (projection_id,r.work_order_id,p_work_code,p_pic,1,business_date,r.actor_id::text,p_recorded_at);
$old$, $new$$new$);
    when 'qr_operator_grant_profile_stations' then
      d := replace(d, $old$(NEW.id, 'kancing'), $old$, $new$$new$);
    end case;
    execute d;
    if (select md5(prosrc) from pg_proc where oid=f) is distinct from item.expected then
      raise exception 'Unexpected result: %',item.fn;
    end if;
  end loop;

  -- Preserve the two existing triggers (including deferred reduction checks)
  -- unless both still have the original four-stage numbering.
  select string_agg(encode(tgargs,'escape'),',' order by tgname) into finishing_stage
  from pg_trigger where tgrelid='public.finishing_records'::regclass and tgenabled='O'
    and tgfoid='public.production_quantity_guard()'::regprocedure
    and ((tgname='production_quantity_limit' and tgtype=31)
      or (tgname='production_quantity_reduction' and tgtype=25 and tgdeferrable and tginitdeferred));
  if finishing_stage = $args$4\000qty_finishing\000,4\000qty_finishing\000$args$ then
    drop trigger production_quantity_limit on public.finishing_records;
    drop trigger production_quantity_reduction on public.finishing_records;
    create trigger production_quantity_limit before insert or delete or update on public.finishing_records
      for each row execute function public.production_quantity_guard('3','qty_finishing');
    create constraint trigger production_quantity_reduction after delete or update on public.finishing_records
      deferrable initially deferred for each row execute function public.production_quantity_guard('3','qty_finishing');
  elsif finishing_stage is distinct from $args$3\000qty_finishing\000,3\000qty_finishing\000$args$ then
    raise exception 'Unexpected Finishing quantity triggers';
  end if;

  -- NOT VALID keeps historical rows readable while enforcing all new writes.
  -- Keep existing CHECKs, FKs and enrollment/legacy guards in place.
  alter table public.qr_operator_enrolled_orders alter column requires_kancing set default false;
  for item in select * from (values
    ('qr_operator_station_grants','station'), ('qr_operator_video_reservations','station'),
    ('qr_piece_stage_events','stage')
  ) restrictions(tbl,col) loop
    execute format('alter table public.%I drop constraint if exists qr_two_stages,
      add constraint qr_two_stages check (%I in (''sewing'',''finishing'')) not valid',item.tbl,item.col);
  end loop;
  create or replace trigger archive_kancing_records before insert or update or delete or truncate
    on public.kancing_records for each statement execute function public.qr_operator_immutable_event();
end
$transition$;
