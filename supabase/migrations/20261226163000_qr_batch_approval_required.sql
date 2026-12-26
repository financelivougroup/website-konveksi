-- The 16 Dec backfill covered only batches issued at that time. Issuance is not approval.
-- Keep the existing FOR SHARE lock and both eligibility paths, including grandfathered
-- approvals without enrollment. Report a missing or stale approval only after all
-- other checks pass, so invalid pairs still receive the generic denial.
do $migration$
declare
  target regprocedure := 'public.qr_operator_target(uuid,text,uuid,uuid,integer)'::regprocedure;
  definition text := pg_get_functiondef(target);
  anchor constant text := 'RETURN v_target;';
  guard constant text := $guard$IF v_target IS NOT NULL AND (
    v_approval IS NULL OR NOT EXISTS (
      SELECT FROM public.qr_product_batches b
      WHERE b.order_id = piece.order_id AND b.issued_at = v_batch_issued_at
    )
  ) THEN
    RAISE EXCEPTION 'QR_BATCH_APPROVAL_REQUIRED' USING ERRCODE = '42501',
      HINT = 'Minta petugas berwenang memeriksa dan menyetujui batch QR ini sebelum merekam.';
  END IF;
  RETURN v_target;$guard$;
begin
  if strpos(definition,guard) > 0 then return; end if;
  if cardinality(string_to_array(definition,anchor)) <> 2
     or strpos(definition,'a.order_id = piece.order_id FOR SHARE') = 0
     or strpos(definition,'QR_BATCH_APPROVAL_REQUIRED') > 0 then
    raise exception 'QR_OPERATOR_TARGET_UNEXPECTED_DEFINITION';
  end if;
  execute replace(definition,anchor,guard);
end
$migration$;
