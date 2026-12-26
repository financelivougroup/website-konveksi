-- REVIEW is the initial (new) stage. Preserve the installed validation, audit,
-- posting and unrelated queue branches; fail closed if the guards have drifted.
DO $migration$
DECLARE
 src text;
 old_guard text := $old$ SELECT * INTO a FROM public.expense_approvals WHERE id=p_id AND
   (creator=actor OR EXISTS(SELECT FROM public.profiles WHERE id=actor AND role='finance')) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF a.stage IS DISTINCT FROM p_stage OR jsonb_array_length(a.history) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'STALE_STAGE'; END IF;
 IF a.stage='REVISION' AND actor=a.creator AND p_payment IS NULL AND p_post IS FALSE THEN target:='REVIEW';
 ELSIF a.stage='FINANCE' AND EXISTS(SELECT FROM public.profiles WHERE id=actor AND role='finance') THEN target:='FINANCE';
 ELSE RAISE EXCEPTION 'FORBIDDEN'; END IF;
$old$;
 new_guard text := $new$ SELECT * INTO a FROM public.expense_approvals WHERE id=p_id AND
   (creator=actor OR EXISTS(SELECT FROM public.profiles WHERE id=actor AND role IN ('owner','finance'))) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF a.stage IS DISTINCT FROM p_stage OR jsonb_array_length(a.history) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'STALE_STAGE'; END IF;
 IF a.expense_id IS NOT NULL THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF a.stage IN ('REVIEW','REVISION','PAYMENT') AND p_payment IS NULL AND p_post IS FALSE
    AND a.payment IS NULL AND a.receive_proof IS NULL AND a.receive_date IS NULL
    AND EXISTS (SELECT FROM public.profiles WHERE id=actor AND
      (role IN ('owner','finance') OR (role IN ('staff','supervisor') AND a.stage='REVISION' AND actor=a.creator))) THEN
   -- Even changes to an already approved amount must go through owner review again.
   target:='REVIEW';
 ELSIF a.stage='FINANCE' AND EXISTS(SELECT FROM public.profiles WHERE id=actor AND role='finance') THEN target:='FINANCE';
 ELSE RAISE EXCEPTION 'FORBIDDEN'; END IF;
$new$;
 old_queue text := $old$(e.stage IN ('REVIEW','PAYMENT') AND r='owner')$old$;
 new_queue text := $new$((e.stage IN ('REVIEW','PAYMENT') AND r='owner') OR
   (r IN ('owner','finance') AND e.stage IN ('REVIEW','REVISION','PAYMENT') AND e.expense_id IS NULL
    AND e.payment IS NULL AND e.receive_proof IS NULL AND e.receive_date IS NULL))$new$;
 anchor text := ' prior:=a.payload||';
 guard_period text := $period$ -- Match control_guard for both the original and revised month.
 IF NOT pg_try_advisory_xact_lock_shared(626019,6) THEN RAISE EXCEPTION 'Periode sedang diproses. Coba lagi.'; END IF;
 IF EXISTS (SELECT FROM public.bulan_status WHERE status='final' AND bulan IN
    (date_trunc('month',(a.payload->>'entry_date')::date)::date,date_trunc('month',e.entry_date)::date))
 THEN RAISE EXCEPTION 'Periode transaksi sudah ditutup.'; END IF;
 IF target='FINANCE' AND (amount IS DISTINCT FROM (a.payload->>'total_payment')::numeric
    OR p_payment_type IS DISTINCT FROM a.payment_type
    OR p_payload->>'flow_transaction' IS DISTINCT FROM a.payload->>'flow_transaction')
 THEN RAISE EXCEPTION 'Nominal dan metode pembayaran yang sudah diproses tidak dapat diubah.'; END IF;
$period$;
BEGIN
 src:=pg_get_functiondef('public.expense_approval_revise(uuid,integer,text,jsonb,text,text,jsonb,jsonb,boolean)'::regprocedure);
 IF strpos(src,new_guard)=0 THEN
   IF array_length(string_to_array(src,old_guard),1)<>2 OR array_length(string_to_array(src,anchor),1)<>2 THEN
     RAISE EXCEPTION 'Unexpected expense_approval_revise guard';
   END IF;
   EXECUTE replace(replace(src,old_guard,new_guard),anchor,guard_period||anchor);
 ELSIF strpos(src,guard_period)=0 THEN RAISE EXCEPTION 'Missing period guard'; END IF;
 src:=pg_get_functiondef('public.control_approvals()'::regprocedure);
 IF strpos(src,new_queue)=0 THEN
   IF array_length(string_to_array(src,old_queue),1)<>2 THEN RAISE EXCEPTION 'Unexpected control_approvals guard'; END IF;
   EXECUTE replace(src,old_queue,new_queue);
 END IF;
END $migration$;
