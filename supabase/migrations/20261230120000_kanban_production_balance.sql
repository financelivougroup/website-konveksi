-- Read-only projection. No changes to stored stages, invoicing or delivery eligibility.
CREATE OR REPLACE FUNCTION public.production_lifecycle_states()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  PERFORM public.dashboard_access_require('production-monitoring',false);
  PERFORM public.sampling_require_role(false);
  RETURN (
    WITH production AS (
      SELECT po,
        -- Zero-cut legacy rows have no outstanding pcs. An entirely uncut PO
        -- cannot qualify for Delivery, nor can surplus on another WO help.
        bool_or(c > 0) AND bool_and(s >= c AND f >= c) AS finished
      FROM public.delivery_balance
      WHERE eligible AND NOT closed
      GROUP BY po
      HAVING bool_or(c > 0 OR s > 0 OR f > 0 OR reserved > 0 OR sent > 0)
    )
    SELECT coalesce(jsonb_object_agg(o.id, CASE
      WHEN cl.order_id IS NOT NULL OR o.lifecycle_stage = 'COMPLETED' THEN 'COMPLETED'
      WHEN p.finished THEN 'DELIVERY'
      WHEN p.po IS NOT NULL THEN 'PROGRESS'
      ELSE o.lifecycle_stage END), '{}'::jsonb)
    FROM public.production_orders o
    LEFT JOIN production p ON p.po = o.id
    LEFT JOIN public.delivery_closures cl ON cl.order_id = o.id
    WHERE o.lifecycle_stage IS NOT NULL OR p.po IS NOT NULL OR cl.order_id IS NOT NULL
  );
END $function$;
